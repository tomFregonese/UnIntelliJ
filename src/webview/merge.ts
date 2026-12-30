/** Merge tool (runs in the webview), after IntelliJ's: yours, the result, theirs, and the blocks that link them. */
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { bracketMatching, indentUnit } from '@codemirror/language';
import { Compartment, EditorState, type Extension, RangeSetBuilder, StateEffect, StateField, Text } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, keymap, lineNumbers } from '@codemirror/view';
import { setLanguage, t, type Language } from '../i18n/i18n';
import { applyNonConflicting, applySide, besideLine, blockKind, type BlockState, buildMerge, ignoreSide, initialStates, isOpen, isResolved, linesOf, type Merge, otherSide, type Range, remaining, SIDES } from '../vcs/mergeLogic';
import type { FromMergePage, MergeContent, Resolution, ToMergePage } from '../vcs/mergeProtocol';
import type { Side } from '../vcs/operationLogic';
import { changedWords } from '../vcs/wordDiffLogic';
import type { PageMessage } from '../window/pageMessage';
import { colorsOf, languageOf } from './merge/languages';
import { blockStates, setStates, transactionOf, undoBlocks } from './merge/result';
import { h } from './results/dom';

const nonce = (document.currentScript as HTMLScriptElement | null)?.nonce ?? '';

setLanguage((document.body.dataset.lang as Language | undefined) ?? 'en');

declare function acquireVsCodeApi(): { postMessage(message: FromMergePage | PageMessage): void };
const vscode = acquireVsCodeApi();

const isMac = navigator.platform.startsWith('Mac');
/** Of the space between two columns: the buttons, then the curves (as in `media/merge.css`). */
const [BUTTONS, LINKS] = [40, 64];
/** Above it, the words that changed are not looked for. */
const MAX_LINES_COMPARED = 40;

type Pane = Side | 'result';
const PANES: readonly Pane[] = ['yours', 'result', 'theirs'];

let content: MergeContent;
let merge: Merge;
let views: Record<Pane, EditorView>;
const colors = new Compartment();
/** Of the block that the last command went to: several can start on the same line. */
let current = -1;
/** Waiting for the file to be written. */
let busy = false;

const states = (): BlockState[] => views.result.state.field(blockStates);
/** Something was done, and not undone: closing asks first. */
const isChanged = (): boolean => !states().every((s) => s.yours === 'open' && s.theirs === 'open') || !views.result.state.doc.eq(Text.of(merge.base));

// --- Around the columns ----------------------------------------------------------------------------

const shortcuts = isMac ? { yours: '⌃⌥R', theirs: '⌃⌥A', ignore: '⌃⇧⌫', apply: '⌘⏎' } : { yours: 'Ctrl+Alt+R', theirs: 'Ctrl+Alt+A', ignore: 'Alt+Shift+Backspace', apply: 'Ctrl+Enter' };

function iconButton(icon: string, title: string, onClick: () => void): HTMLButtonElement {
  return h('button', { className: `tool icon icon-${icon}`, title, 'aria-label': title, onClick });
}

const applyButtons: [readonly Side[], HTMLButtonElement][] = [
  [['yours'], h('button', { className: 'tool', title: t('Apply non-conflicting changes from the left side') }, '» ', t('Left'))],
  [SIDES, h('button', { className: 'tool', title: t('Apply all non-conflicting changes') }, t('All'))],
  [['theirs'], h('button', { className: 'tool', title: t('Apply non-conflicting changes from the right side') }, t('Right'), ' «')],
];
applyButtons.forEach(([sides, button]) =>
  button.addEventListener('click', () => {
    const { state } = views.result;
    views.result.dispatch(transactionOf(state.doc, applyNonConflicting(merge, states(), sides, (range) => resultLines(range))));
    views.result.focus();
  }),
);
const counter = h('span', { className: 'counter', role: 'status' });
const failure = h('div', { className: 'failure', role: 'alert' });
const toolbar = h(
  'div',
  { className: 'toolbar' },
  iconButton('arrow-up', `${t('Previous Change')} (${isMac ? '⇧F7' : 'Shift+F7'})`, () => goTo(-1)),
  iconButton('arrow-down', `${t('Next Change')} (F7)`, () => goTo(1)),
  h('span', { className: 'separator' }),
  h('span', { className: 'dim' }, t('Apply non-conflicting changes:')),
  ...applyButtons.map(([, button]) => button),
  counter,
);
const titles: Record<Pane, HTMLElement> = { yours: h('div', { className: 'title' }), result: h('div', { className: 'title' }), theirs: h('div', { className: 'title' }) };
const columns: Record<Pane, HTMLElement> = { yours: h('div', { className: 'pane' }), result: h('div', { className: 'pane' }), theirs: h('div', { className: 'pane' }) };
const svg = () => document.createElementNS('http://www.w3.org/2000/svg', 'svg');
const links: Record<Side, { element: HTMLElement; shapes: SVGSVGElement; buttons: Map<string, HTMLElement> }> = {
  yours: { element: h('div', { className: 'links yours' }), shapes: svg(), buttons: new Map() },
  theirs: { element: h('div', { className: 'links theirs' }), shapes: svg(), buttons: new Map() },
};
SIDES.forEach((side) => links[side].element.append(links[side].shapes));
const bottomButtons = {
  yours: h('button', { className: 'secondary', onClick: () => void accept('yours') }, t('Accept Left')),
  theirs: h('button', { className: 'secondary', onClick: () => void accept('theirs') }, t('Accept Right')),
  cancel: h('button', { className: 'secondary', onClick: () => void cancel() }, t('Cancel')),
  apply: h('button', { className: 'primary', title: shortcuts.apply, onClick: () => void apply() }, t('Apply')),
};
const question = h('dialog', { className: 'question' });
document.getElementById('app')!.append(
  toolbar,
  h('div', { className: 'columns titles' }, titles.yours, h('div'), titles.result, h('div'), titles.theirs),
  h('div', { className: 'columns panes' }, columns.yours, links.yours.element, columns.result, links.theirs.element, columns.theirs),
  failure,
  h('div', { className: 'buttons' }, bottomButtons.yours, bottomButtons.theirs, h('span', { className: 'space' }), bottomButtons.cancel, bottomButtons.apply),
  question,
);

/** Over the page, which keeps the merge: a window of VS Code would take its place. True when the action was chosen. */
function ask(text: string, detail: string, action: string, otherwise: string): Promise<boolean> {
  const stay = h('button', { className: 'secondary', onClick: () => question.close() }, otherwise);
  question.replaceChildren(
    h('div', { className: 'text' }, text),
    h('div', { className: 'detail' }, detail),
    h('div', { className: 'answers' }, stay, h('button', { className: 'primary', onClick: () => question.close('yes') }, action)),
  );
  question.returnValue = '';
  question.showModal();
  stay.focus();
  return new Promise((resolve) => question.addEventListener('close', () => resolve(question.returnValue === 'yes'), { once: true }));
}

// --- Decisions -------------------------------------------------------------------------------------

function resultLines(range: Range): string[] {
  const { doc } = views.result.state;
  return Array.from({ length: Math.min(range.end, doc.lines) - range.start }, (_, i) => doc.line(range.start + i + 1).text);
}

function take(index: number, side: Side): void {
  if (isOpen(merge.blocks[index], states()[index], side)) {
    current = index;
    views.result.dispatch(transactionOf(views.result.state.doc, applySide(merge, states(), index, side)));
  }
}

function ignore(index: number, sides: readonly Side[]): void {
  current = index;
  views.result.dispatch({ effects: setStates.of(sides.reduce((all, side) => ignoreSide(merge, all, index, side), states())) });
}

const cursorLine = (): number => views.result.state.doc.lineAt(views.result.state.selection.main.head).number - 1;

/** The block where the cursor is. */
function blockHere(): number {
  const line = cursorLine();
  const all = states();
  const isHere = ({ start, end }: Range) => (start === end ? line === start || (line === start - 1 && start === views.result.state.doc.lines) : line >= start && line < end);
  return current >= 0 && isHere(all[current]) ? current : all.findIndex(isHere);
}

/** The next block to decide about, and from the last one, the first again. */
function goTo(direction: 1 | -1): void {
  const all = states();
  const open = all.map((_, i) => i).filter((i) => !isResolved(merge.blocks[i], all[i]));
  if (open.length > 0) {
    const [line, here] = [cursorLine(), blockHere()];
    const isAfter = (i: number) => (here >= 0 ? i > here : all[i].start > line);
    const isBefore = (i: number) => (here >= 0 ? i < here : all[i].start < line);
    show((direction === 1 ? open.find(isAfter) : open.filter(isBefore).at(-1)) ?? open.at(direction === 1 ? 0 : -1)!);
  }
}

function show(index: number): void {
  const view = views.result;
  current = index;
  const { start } = states()[index];
  const anchor = view.state.doc.line(Math.min(start + 1, view.state.doc.lines)).from;
  view.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: 'start', yMargin: view.scrollDOM.clientHeight / 3 }) });
  view.focus();
}

// --- End -------------------------------------------------------------------------------------------

let last: Resolution;

function send(resolution: Resolution, overwrite = false): void {
  last = resolution;
  setBusy(true);
  failure.textContent = '';
  vscode.postMessage({ type: 'resolve', resolution, overwrite });
}

function setBusy(value: boolean): void {
  busy = value;
  Object.values(bottomButtons).forEach((button) => (button.disabled = value));
}

const whatIsLeft = (): string => {
  const { changes, conflicts } = remaining(merge, states());
  return [changes === 1 ? t('1 change') : t('{0} changes', changes), conflicts === 1 ? t('1 conflict') : t('{0} conflicts', conflicts)].join(', ');
};

async function apply(): Promise<void> {
  const { changes, conflicts } = remaining(merge, states());
  if (busy || question.open || (changes + conflicts > 0 && !(await ask(t('Some blocks are not processed yet'), `${whatIsLeft()}. ${t('For each of them, the result keeps what the middle column shows.')}`, t('Apply Anyway'), t('Continue Merging'))))) {
    return;
  }
  send({ text: views.result.state.doc.toString() });
}

const discards = (): Promise<boolean> => ask(t('Discard the changes made in this merge?'), '', t('Discard'), t('Continue Merging'));

async function accept(side: Side): Promise<void> {
  if (!busy && !question.open && (!isChanged() || (await discards()))) {
    send({ side });
  }
}

async function cancel(): Promise<void> {
  if (!busy && !question.open && (!isChanged() || (await discards()))) {
    vscode.postMessage({ type: 'cancel' });
  }
}

let draftTimer: ReturnType<typeof setTimeout> | undefined;
/** VS Code can close the window at any time: the extension has what was done. */
function keepDraft(): void {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => vscode.postMessage({ type: 'draft', draft: isChanged() ? { text: views.result.state.doc.toString(), states: states() } : undefined }), 100);
}

// --- Colors of the blocks --------------------------------------------------------------------------

const setMarks = StateEffect.define<DecorationSet>();
const marks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update: (set, { effects, changes }) => effects.find((effect) => effect.is(setMarks))?.value ?? set.map(changes),
  provide: (field) => EditorView.decorations.from(field),
});

/** Whether a column shows the block, and as something to decide about or already decided. */
function look(index: number, pane: Pane): 'open' | 'done' | undefined {
  const [block, state] = [merge.blocks[index], states()[index]];
  if (pane === 'result') {
    return isResolved(block, state) ? 'done' : 'open';
  }
  return block.changed[pane] ? (isOpen(block, state, pane) ? 'open' : 'done') : undefined;
}

const changedWordsOf = new Map<string, Range[][]>();
/** The characters of each line of a side that the base does not have. */
function wordsOf(index: number, side: Side): Range[][] {
  const key = `${side} ${index}`;
  let words = changedWordsOf.get(key);
  if (!words) {
    const block = merge.blocks[index];
    const [before, after] = [linesOf(merge.base, block.base), linesOf(merge[side], block[side])];
    words = before.length > 0 && Math.max(before.length, after.length) <= MAX_LINES_COMPARED ? changedWords(before, after).added : [];
    changedWordsOf.set(key, words);
  }
  return words;
}

function marksOf(pane: Pane): DecorationSet {
  const { doc } = views[pane].state;
  const builder = new RangeSetBuilder<Decoration>();
  merge.blocks.forEach((block, i) => {
    const seen = look(i, pane);
    const { start, end } = pane === 'result' ? states()[i] : block[pane];
    if (!seen) {
      return;
    }
    const kind = `${blockKind(block)} ${seen}`;
    if (start === end) {
      // Nothing here: a line between two lines.
      const below = start < doc.lines;
      const at = doc.line(below ? start + 1 : doc.lines).from;
      builder.add(at, at, Decoration.line({ class: `gap ${below ? 'above' : 'below'} ${kind}` }));
    }
    for (let line = start; line < Math.min(end, doc.lines); line++) {
      const { from } = doc.line(line + 1);
      builder.add(from, from, Decoration.line({ class: `block ${kind}${line === start ? ' first' : ''}${line === end - 1 ? ' last' : ''}` }));
      for (const word of (pane !== 'result' && seen === 'open' && wordsOf(i, pane)[line - start]) || []) {
        builder.add(from + word.start, from + word.end, Decoration.mark({ class: `word ${blockKind(block)}` }));
      }
    }
  });
  return builder.finish();
}

/** After each change of the result. */
function update(): void {
  PANES.forEach((pane) => views[pane].dispatch({ effects: setMarks.of(marksOf(pane)) }));
  const { changes, conflicts } = remaining(merge, states());
  counter.textContent = changes + conflicts === 0 ? t('All changes have been processed') : whatIsLeft();
  counter.classList.toggle('conflicts', conflicts > 0);
  applyButtons.forEach(([sides, button]) => (button.disabled = !merge.blocks.some((block, i) => !block.conflict && sides.some((side) => isOpen(block, states()[i], side)))));
  drawLinks();
}

// --- Links between the columns ---------------------------------------------------------------------

const rangesOf = (pane: Pane): readonly Range[] => (pane === 'result' ? states() : merge.blocks.map((block) => block[pane]));
/** All the lines have the same height. */
const lineHeight = (): number => views.result.defaultLineHeight;
/** Of the top of a line, in the visible part of its column. */
const topOf = (pane: Pane, line: number): number => views[pane].documentPadding.top + line * lineHeight() - views[pane].scrollDOM.scrollTop;

function sideButton(index: number, side: Side, action: 'apply' | 'below' | 'ignore'): HTMLElement {
  const { buttons, element } = links[side];
  const key = `${index} ${action}`;
  let button = buttons.get(key);
  if (!button) {
    const [text, title, run] = {
      apply: [side === 'yours' ? '»' : '«', `${t('Accept')} (${shortcuts[side]})`, () => take(index, side)] as const,
      below: [side === 'yours' ? '↘' : '↙', `${t('Add below the other version')} (${shortcuts[side]})`, () => take(index, side)] as const,
      ignore: ['×', `${t('Ignore')} (${shortcuts.ignore})`, () => ignore(index, [side])] as const,
    }[action];
    // Not in the order of Tab, where there could be hundreds: the keyboard has shortcuts.
    button = h('button', { className: action, title, 'aria-label': title, tabindex: -1, onClick: run }, text);
    button.addEventListener('mousedown', (event) => event.preventDefault()); // the cursor stays in the result
    buttons.set(key, button);
    element.append(button);
  }
  return button;
}

function drawLinks(): void {
  const height = links.yours.element.clientHeight;
  for (const side of SIDES) {
    const { shapes, buttons } = links[side];
    const paths: SVGPathElement[] = [];
    const used = new Set<HTMLElement>();
    merge.blocks.forEach((block, i) => {
      const seen = look(i, side);
      const [state, ofSide] = [states()[i], block[side]];
      const [top, bottom, resultTop, resultBottom] = [topOf(side, ofSide.start), topOf(side, ofSide.end), topOf('result', state.start), topOf('result', state.end)];
      if (!seen || (Math.max(bottom, resultBottom) < 0 && Math.min(top, resultTop) < 0) || Math.min(top, resultTop) > height) {
        return;
      }
      // Drawn from the side to the result; mirrored on the right.
      const x = (value: number) => (side === 'yours' ? value : LINKS - value);
      const middle = x((BUTTONS + LINKS) / 2);
      const [low, resultLow] = [Math.max(bottom, top + 1), Math.max(resultBottom, resultTop + 1)];
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('class', `${blockKind(block)} ${seen}`);
const upper = `M${x(0)},${top} H${x(BUTTONS)} C${middle},${top} ${middle},${resultTop} ${x(LINKS)},${resultTop}`;
      const lower = `${x(LINKS)},${resultLow} C${middle},${resultLow} ${middle},${low} ${x(BUTTONS)},${low} H${x(0)}`;
      path.setAttribute('d', seen === 'open' ? `${upper} L${lower} Z` : `${upper} M${lower}`);
      paths.push(path);
      if (seen === 'open') {
        const y = Math.max(top, Math.min(0, bottom - lineHeight()));
        const isBelow = block.conflict && state[otherSide(side)] === 'applied';
        for (const action of [isBelow ? 'below' : 'apply', 'ignore'] as const) {
          const button = sideButton(i, side, action);
          button.style.top = `${y}px`;
          used.add(button);
        }
      }
    });
    shapes.replaceChildren(...paths);
    buttons.forEach((button, key) => {
      if (!used.has(button)) {
        button.remove();
        buttons.delete(key);
      }
    });
  }
}

/** Where each column was last put: its own scroll event then tells nothing new. */
const scrolled = new Map<Pane, { top: number; left: number }>();

function scrollWith(pane: Pane): void {
  const { scrollTop, scrollLeft, scrollHeight, clientHeight } = views[pane].scrollDOM;
  const before = scrolled.get(pane) ?? { top: 0, left: 0 };
  const [down, across] = [Math.abs(scrollTop - before.top) >= 1, Math.abs(scrollLeft - before.left) >= 1];
  scrolled.set(pane, { top: scrollTop, left: scrollLeft });
  if (down || across) {
    // The lines at a third of the height are side by side; near the ends of the file, those at the top or at the bottom.
    const third = Math.max(Math.min(scrollTop, clientHeight / 3), clientHeight - (scrollHeight - clientHeight - scrollTop));
    const line = (scrollTop + third - views[pane].documentPadding.top) / lineHeight();
    for (const other of PANES.filter((p) => p !== pane)) {
      const { scrollDOM, documentPadding } = views[other];
      if (down) {
        scrollDOM.scrollTop = besideLine(line, rangesOf(pane), rangesOf(other)) * lineHeight() + documentPadding.top - third;
      }
      if (across) {
        scrollDOM.scrollLeft = scrollLeft;
      }
      scrolled.set(other, { top: scrollDOM.scrollTop, left: scrollDOM.scrollLeft });
    }
  }
  drawLinks();
}

// --- Start -----------------------------------------------------------------------------------------

function editor(pane: Pane, lines: string[], extensions: Extension): EditorView {
  const { versions, tabSize, insertSpaces, languageId } = content;
  const view = new EditorView({
    parent: columns[pane],
    state: EditorState.create({
      doc: Text.of(lines),
      extensions: [
        EditorView.cspNonce.of(nonce),
        versions.mixed ? EditorState.lineSeparator.of('\n') : [],
        EditorState.tabSize.of(tabSize),
        indentUnit.of(insertSpaces ? ' '.repeat(tabSize) : '\t'),
        EditorView.contentAttributes.of({ 'aria-label': titles[pane].textContent }),
        lineNumbers(),
        languageOf(languageId),
        colors.of([]),
        marks,
        extensions,
      ],
    }),
  });
  view.scrollDOM.addEventListener('scroll', () => scrollWith(pane));
  return view;
}

function start(message: MergeContent): void {
  content = message;
  merge = buildMerge(message.versions);
  document.documentElement.style.setProperty('--line-height', `${message.lineHeight}px`);
  const { labels, draft } = message;
  const title = (name: string, label?: string) => [name, label !== 'HEAD' && label].filter(Boolean).join(' · ');
  titles.yours.textContent = title(t('Yours'), labels.yours);
  titles.result.textContent = t('Result');
  titles.theirs.textContent = title(t('Theirs'), labels.theirs);
  Object.values(titles).forEach((element) => (element.title = element.textContent));
  const readOnly = [EditorState.readOnly.of(true), EditorView.editable.of(false)];
  views = {
    yours: editor('yours', merge.yours, readOnly),
    theirs: editor('theirs', merge.theirs, readOnly),
    result: editor('result', draft ? draft.text.split('\n') : merge.base, [
      blockStates.init(() => draft?.states ?? initialStates(merge)),
      history(),
      undoBlocks,
      bracketMatching(),
      keymap.of([...historyKeymap, ...defaultKeymap, indentWithTab]),
      EditorView.updateListener.of(({ docChanged, startState, state }) => {
        if (docChanged || startState.field(blockStates) !== state.field(blockStates)) {
          update();
          keepDraft();
        }
      }),
    ]),
  };
  update();
  new ResizeObserver(drawLinks).observe(links.yours.element);
  const first = states().findIndex((state, i) => !isResolved(merge.blocks[i], state));
  if (first >= 0) {
    show(first);
  } else {
    views.result.focus();
  }
}

window.addEventListener('message', ({ data }: MessageEvent<ToMergePage>) => {
  switch (data.type) {
    case 'merge':
      start(data);
      break;
    case 'colors':
      PANES.forEach((pane) => views[pane].dispatch({ effects: colors.reconfigure(colorsOf(content.languageId, data.styles)) }));
      break;
    case 'changed':
      setBusy(false);
      void ask(t('The file has changed since the merge started'), t('Something else wrote it, or it has unsaved changes in an editor.'), t('Overwrite'), t('Continue Merging')).then((overwrite) => overwrite && send(last, true));
      break;
    case 'failed':
      setBusy(false);
      failure.textContent = data.message;
      break;
  }
});

/** Before the editor, whose own keys select by words. */
document.addEventListener(
  'keydown',
  (event) => {
    if (event.isComposing || question.open || !views) {
      return;
    }
    const { key, shiftKey, ctrlKey, metaKey, altKey } = event;
    // By the letter of the key on any keyboard: with Option, `key` is what it types. AltGr is Ctrl and Alt on Windows, and types a character.
    const letter = ctrlKey && altKey && !shiftKey && !metaKey && !event.getModifierState('AltGraph') ? String.fromCharCode(event.keyCode) : undefined;
    const ofBlock = shiftKey && !metaKey && (isMac ? ctrlKey && !altKey : altKey && !ctrlKey);
    const plain = !ctrlKey && !metaKey && !altKey;
    const here = blockHere();
    const onBlock = (action: () => void) => () => here >= 0 && action();
    const action =
      key === 'F7' && plain
        ? () => goTo(shiftKey ? -1 : 1)
        : key === 'Escape' && plain
          ? () => void cancel()
          : key === 'Enter' && (isMac ? metaKey : ctrlKey)
            ? () => void apply()
            : letter === 'R' || letter === 'A'
              ? onBlock(() => take(here, letter === 'R' ? 'yours' : 'theirs'))
              : ofBlock && key === 'Backspace'
                ? onBlock(() => ignore(here, SIDES))
                : undefined;
    if (action) {
      action();
      event.preventDefault();
      event.stopPropagation();
    }
  },
  true,
);
// What the editor did is not for VS Code, which would undo a second time; nor is what is for the question: Escape would close the window.
document.addEventListener('keydown', (event) => (event.defaultPrevented || question.open) && event.stopPropagation());

vscode.postMessage({ type: 'ready', theme: document.body.dataset.vscodeThemeId });
