import * as vscode from 'vscode';
import { anchorLine, Block, blockAt, changedBlocks } from './lineDiffLogic';
import { VcsService } from './vcsService';
import { changedWords, Span } from './wordDiffLogic';
import { t } from '../i18n/i18n';
import { CodeColors } from '../navigation/codeColors';
import { anchors, CodeLine, expandTabs, Layer, maxRows, place, popupLayers, toolbarWidth } from './changePopupLogic';

const COMMANDS = ['previous', 'next', 'rollback', 'showDiff', 'copyOriginal'] as const;
type Action = (typeof COMMANDS)[number];

const ICONS: Record<Action, [name: string, code: string]> = {
  previous: ['arrow-up', 'eaa1'],
  next: ['arrow-down', 'ea9a'],
  rollback: ['discard', 'eae2'],
  showDiff: ['diff', 'eae1'],
  copyOriginal: ['copy', 'ebcc'],
};

const CONTEXT = 'unintellij.changePopup';
/** IntelliJ's diff colors: words that changed, words only in the new lines, words only in the old ones. */
const COLORS = {
  light: { modified: '#C2D8F2', added: '#BEE6BE', removed: '#D6D6D6' },
  dark: { modified: '#385570', added: '#294436', removed: '#484A4A' },
};
/** IntelliJ's shade of the lines around the words: the same color, at 40%. */
const LINE_OPACITY = '66';
/** How long the popup waits for the colors of the code: it opens without them past that, and takes them when they come. */
const COLORS_MS = 60;
/** Opening VS Code's own diff scrolls the text, just before or after we see it. */
const SCROLL_MS = 100;
/** Putting the text back in place scrolls it too: not the user. */
const SETTLE_MS = 400;

/** How long a click lasts. */
const CLICK_MS = 250;

interface Shown {
  editor: vscode.TextEditor;
  position: vscode.Position;
  /** Line of the block, for the actions. */
  line: number;
  at: number;
  parts: vscode.TextEditorDecorationType[];
  widened: vscode.TextEditorDecorationType;
  /** What carries each part that can be clicked; no action for the popup itself. */
  targets: { position: vscode.Position; action?: Action }[];
}

/** A file under Git compared with the last commit. */
interface Comparison {
  editor: vscode.TextEditor;
  before: vscode.TextDocument;
  blocks: Block[];
}

const lines = (document: vscode.TextDocument, start = 0, end = document.lineCount) => Array.from({ length: end - start }, (_, i) => document.lineAt(start + i).text);

/**
 * IntelliJ's popup on a changed block: Previous, Next, Rollback, Show Diff and Copy, then what the last commit has
 * there, under the current lines. The words that differ are marked on both sides. It is drawn with decorations of the
 * editor: a hover waits for those of the other extensions, and looks like one.
 *
 * VS Code does not tell extensions about clicks on a change bar: it opens its own inline diff. That diff
 * shows up among the visible editors, where it is closed and replaced.
 */
export class ChangePopup implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[];
  private readonly colors: CodeColors;
  private readonly marks = {
    line: background('modified', { isWholeLine: true }, LINE_OPACITY),
    modified: background('modified'),
    added: background('added'),
  };
  private shown: Shown | undefined;
  /** Lines on screen in each editor: since when, and before that. */
  private readonly scrolls = new WeakMap<vscode.TextEditor, { at: number; range: vscode.Range; before: vscode.Range }>();

  constructor(
    private readonly vcs: VcsService,
    extensionUri: vscode.Uri,
  ) {
    this.colors = new CodeColors(extensionUri);
    this.disposables = [
      this.colors,
      ...Object.values(this.marks),
      vscode.window.onDidChangeTextEditorSelection((e) => this.onSelection(e)),
      vscode.window.onDidChangeTextEditorVisibleRanges((e) => this.onScroll(e)),
      vscode.window.onDidChangeActiveTextEditor(() => this.clear()),
      vscode.workspace.onDidChangeTextDocument((e) => this.shown?.editor.document === e.document && e.contentChanges.length > 0 && this.clear()),
      vscode.commands.registerCommand('unintellij.change.close', () => this.clear()),
      vscode.window.onDidChangeVisibleTextEditors((editors) => {
        this.seen(editors);
        void this.replaceNativeDiff(editors);
      }),
      ...COMMANDS.map((action) => vscode.commands.registerCommand(`unintellij.change.${action}`, (line?: number) => this.run(action, line))),
    ];
    this.seen(vscode.window.visibleTextEditors);
  }

  /** A click on a button puts the caret at the position that carries it; anywhere else, it closes the popup. */
  private onSelection({ textEditor, selections, kind }: vscode.TextEditorSelectionChangeEvent): void {
    const shown = this.shown;
    const caret = selections[0];
    if (!shown || (textEditor === shown.editor && caret.isEmpty && caret.active.isEqual(shown.position))) {
      return;
    }
    if (textEditor === shown.editor && Date.now() - shown.at < CLICK_MS) {
      // The click that opened this popup goes on, or VS Code only tells now where we had put the caret before.
      if (kind === vscode.TextEditorSelectionChangeKind.Mouse) {
        textEditor.selection = new vscode.Selection(shown.position, shown.position);
      }
      return;
    }
    const target = textEditor === shown.editor && kind === vscode.TextEditorSelectionChangeKind.Mouse && caret.isEmpty && shown.targets.find((x) => x.position.isEqual(caret.active));
    if (!target) {
      this.clear();
      return;
    }
    textEditor.selection = new vscode.Selection(shown.position, shown.position);
    if (target.action) {
      void this.run(target.action, shown.line);
    }
  }

  /** Remembers what an editor shows before it scrolls for the first time. */
  private seen(editors: readonly vscode.TextEditor[]): void {
    for (const editor of editors) {
      const [range] = editor.visibleRanges;
      if (range && !this.scrolls.has(editor)) {
        this.scrolls.set(editor, { at: 0, range, before: range });
      }
    }
  }

  private onScroll({ textEditor: editor, visibleRanges: [range] }: vscode.TextEditorVisibleRangesChangeEvent): void {
    if (range) {
      const last = this.scrolls.get(editor);
      const now = Date.now();
      // Several steps in a row are one scroll.
      this.scrolls.set(editor, last && now - last.at < SCROLL_MS ? { ...last, range } : { at: now, range, before: last?.range ?? range });
    }
    if (this.shown?.editor === editor && Date.now() - this.shown.at > SETTLE_MS) {
      this.clear();
    }
  }

  /** VS Code's inline diff is an editor on the committed version, in no column, over an editor on the file. */
  private async replaceNativeDiff(editors: readonly vscode.TextEditor[]): Promise<void> {
    const inline = editors.find((e) => e.viewColumn === undefined && e.document.uri.scheme === 'git');
    const editor = inline && editors.find((e) => e.viewColumn !== undefined && e.document.uri.scheme === 'file' && committedPath(inline.document.uri) === e.document.uri.path);
    if (editor) {
      const scroll = this.scrolls.get(editor);
      const range = scroll && Date.now() - scroll.at < SCROLL_MS ? scroll.before : editor.visibleRanges[0];
      await vscode.commands.executeCommand('closeQuickDiff');
      if (range && !editor.visibleRanges[0]?.start.isEqual(range.start)) {
        editor.revealRange(new vscode.Range(range.start, range.start), vscode.TextEditorRevealType.AtTop);
      }
      // VS Code puts the caret on the block, but tells it after it showed its diff: not known before this point.
      await this.run('open', editor.selection.active.line, range);
    }
  }

  private async compare(): Promise<Comparison | undefined> {
    const editor = vscode.window.activeTextEditor;
    const api = this.vcs.gitApi;
    if (!editor || !api || editor.document.uri.scheme !== 'file' || !api.getRepository(editor.document.uri)) {
      return undefined;
    }
    try {
      const before = await vscode.workspace.openTextDocument(api.toGitUri(editor.document.uri, 'HEAD'));
      return { editor, before, blocks: changedBlocks(lines(before), lines(editor.document)) };
    } catch {
      return undefined; // not in the last commit
    }
  }

  /** Runs an action on the block at `line` (at the caret without one). */
  private async run(action: Action | 'open', line?: number, onScreen?: vscode.Range): Promise<void> {
    const found = await this.compare();
    const from = line ?? found?.editor.selection.active.line ?? 0;
    const index = found && blockAt(found.blocks, from);
    if (!found || index === undefined) {
      return;
    }
    const { editor, before, blocks } = found;
    const block = blocks[index];
    switch (action) {
      case 'open':
        return this.show(found, index, onScreen);
      case 'next':
        return this.show(found, line === undefined ? blocks.findIndex((b) => anchorLine(b) > from) : index + 1);
      case 'previous':
        return this.show(found, line === undefined ? blocks.filter((b) => anchorLine(b) < from).length - 1 : index - 1);
      case 'rollback':
        this.clear();
        await editor.edit((edit) => replaceBlock(edit, editor.document, block, lines(before, block.oldStart, block.oldEnd)));
        return;
      case 'copyOriginal':
        await vscode.env.clipboard.writeText(lines(before, block.oldStart, block.oldEnd).join('\n'));
        void vscode.window.setStatusBarMessage(t('Original content copied'), 2000);
        return;
      case 'showDiff': {
        this.clear();
        const uri = editor.document.uri;
        const commit = this.vcs.gitApi?.getRepository(uri)?.state.HEAD?.commit;
        const at = new vscode.Position(anchorLine(block), 0);
        await vscode.commands.executeCommand('vscode.diff', before.uri, uri, `${uri.path.split('/').pop()} (${commit ? `HEAD ${commit.slice(0, 8)}` : 'HEAD'} ↔ ${t('Your version')})`, {
          selection: new vscode.Range(at, at),
        } satisfies vscode.TextDocumentShowOptions);
      }
    }
  }

  /** `onScreen`: the lines that are, when VS Code does not know it yet. */
  private async show({ editor, before, blocks }: Comparison, index: number, onScreen?: vscode.Range): Promise<void> {
    const block = blocks[index];
    if (!block) {
      return; // no change after the last one, nor before the first
    }
    const position = new vscode.Position(anchorLine(block), 0);
    const modified = block.oldEnd > block.oldStart && block.newEnd > block.newStart;
    // Like IntelliJ, no marks where everything was added or removed.
    const words = modified ? changedWords(lines(before, block.oldStart, block.oldEnd), lines(editor.document, block.newStart, block.newEnd)) : { removed: [], added: [] };
    // Where the block is once revealed: VS Code tells it later.
    const [first, last] = [anchorLine(block), Math.max(anchorLine(block), block.newEnd - 1)];
    let [from, to] = onScreen ? [onScreen.start.line, onScreen.end.line] : screen(editor, first);
    if (last < from || first > to) {
      const half = Math.floor((to - from) / 2);
      [from, to] = [Math.max(0, first - half), first + half];
      editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
    }
    const rows = Math.min(block.oldEnd - block.oldStart, maxRows(to - from));
    const { document } = editor;
    const under = place(first, last, rows, from, to, (line) => line >= 0 && line < document.lineCount && document.lineAt(line).text === '');
    const enabled: Record<Action, boolean> = { previous: index > 0, next: index < blocks.length - 1, rollback: true, showDiff: true, copyOriginal: block.oldEnd > block.oldStart };
    const actions = COMMANDS.filter((action) => enabled[action]);
    const carriers = anchors(actions.length + 1, Math.max(under, from), position, (line) => (line >= from && line <= to && line < document.lineCount ? document.lineAt(line).text.length : undefined));
    const buttons = COMMANDS.map((action) => ({ icon: ICONS[action], enabled: enabled[action] }));
    const draw = (code: CodeLine[]) => (carriers.length > 0 ? popupLayers(under, buttons, code, carriers) : []).map((layer) => drawn(editor, layer));
    const widened = vscode.window.createTextEditorDecorationType({ after: { contentText: ' ', textDecoration: `none;display:inline-block;width:${toolbarWidth(buttons.length)}px` } });
    editor.setDecorations(widened, [under + 1, under + 2].filter((line) => line < document.lineCount).map((line) => document.lineAt(line).range));

    const wanted = Array.from({ length: rows }, (_, i) => block.oldStart + i);
    const more = block.oldEnd - block.oldStart - rows;
    const code = (colored?: Colored) => this.code(before, wanted, more, words.removed, Number(editor.options.tabSize) || 4, colored);
    const colors = rows > 0 ? this.colors.colorize(new Map([[before.uri.toString(), { uri: before.uri, lines: new Set(wanted) }]])) : undefined;
    const quick = await Promise.race([colors, new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), COLORS_MS))]);
    if (vscode.window.activeTextEditor !== editor) {
      widened.dispose();
      return;
    }
    this.clear();
    const shown: Shown = {
      editor,
      position,
      line: first,
      at: Date.now(),
      parts: draw(code(quick)),
      widened,
      targets: carriers.map((c, i) => ({ position: new vscode.Position(c.line, c.character), action: actions[i - 1] })),
    };
    this.shown = shown;
    editor.selection = new vscode.Selection(position, position);
    void vscode.commands.executeCommand('setContext', CONTEXT, true);
    const spans = words.added.flatMap((all, i) => all.map((s) => ({ replaced: s.replaced, range: new vscode.Range(block.newStart + i, s.start, block.newStart + i, s.end) })));
    editor.setDecorations(this.marks.line, modified ? [new vscode.Range(block.newStart, 0, block.newEnd - 1, 0)] : []);
    editor.setDecorations(this.marks.modified, spans.filter((s) => s.replaced).map((s) => s.range));
    editor.setDecorations(this.marks.added, spans.filter((s) => !s.replaced).map((s) => s.range));
    if (colors && !quick) {
      const late = await colors;
      if (this.shown === shown) {
        const plain = shown.parts;
        shown.parts = draw(code(late));
        plain.forEach((part) => part.dispose());
      }
    }
  }

  private clear(): void {
    if (this.shown) {
      for (const mark of Object.values(this.marks)) {
        this.shown.editor.setDecorations(mark, []);
      }
      this.shown.parts.forEach((part) => part.dispose());
      this.shown.widened.dispose();
      this.shown = undefined;
      void vscode.commands.executeCommand('setContext', CONTEXT, false);
    }
  }

  /** Lines of the last commit in the editor's colors, `removed` marked, then how many `more` there are. */
  private code(before: vscode.TextDocument, numbers: readonly number[], more: number, removed: readonly Span[][], tabSize: number, colored?: Colored): CodeLine[] {
    const colors = isLight() ? COLORS.light : COLORS.dark;
    const code = numbers.map((line, i): CodeLine => {
      const { text } = before.lineAt(line);
      const known = colored?.get(`${before.uri.toString()}#${line}`);
      const { text: expanded, columns } = expandTabs(text, tabSize);
      let at = known?.indent ?? 0;
      const segments = (known?.segments ?? [{ text }]).map((segment) => {
        const start = at;
        at += segment.text.length;
        return { ...segment, text: expanded.slice(columns[start], columns[at]) };
      });
      return {
        segments: known ? [{ text: ' '.repeat(columns[known.indent]) }, ...segments] : segments,
        marks: (removed[i] ?? []).map((m) => ({ ...m, start: columns[m.start], end: columns[m.end], color: m.replaced ? colors.modified : colors.removed })),
      };
    });
    return more > 0 ? [...code, { segments: [{ text: `… ${t('{0} more lines', more)}`, color: 'var(--vscode-descriptionForeground)' }], marks: [] }] : code;
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

/** The path in the working tree of a `git:` document: its own may end with an extra `.git`. */
const committedPath = (uri: vscode.Uri) => uri.path.replace(/\.git$/, '');

type Colored = Awaited<ReturnType<CodeColors['colorize']>>;

/** First and last lines on screen around `line`: folded ones, and those beyond, are not. */
function screen(editor: vscode.TextEditor, line: number): [number, number] {
  const range = editor.visibleRanges.find((r) => r.start.line <= line && line <= r.end.line) ?? editor.visibleRanges[0];
  return range ? [range.start.line, range.end.line] : [line, line];
}

function drawn(editor: vscode.TextEditor, { line, character, css }: Layer): vscode.TextEditorDecorationType {
  // VS Code writes this property as it is, after the text: the only way to place it elsewhere than in the line.
  const textDecoration = `none;position:absolute;box-sizing:border-box;white-space:pre;pointer-events:auto;font-style:normal;font-weight:normal;${css}`;
  const part = vscode.window.createTextEditorDecorationType({ before: { contentText: ' ', textDecoration } });
  editor.setDecorations(part, [new vscode.Range(line, character, line, character)]);
  return part;
}

const isLight = () => [vscode.ColorThemeKind.Light, vscode.ColorThemeKind.HighContrastLight].includes(vscode.window.activeColorTheme.kind);

function background(color: 'modified' | 'added', options: vscode.DecorationRenderOptions = {}, opacity = ''): vscode.TextEditorDecorationType {
  return vscode.window.createTextEditorDecorationType({ ...options, light: { backgroundColor: COLORS.light[color] + opacity }, dark: { backgroundColor: COLORS.dark[color] + opacity } });
}

/** Puts the original lines back in place of a block, line breaks included. */
function replaceBlock(edit: vscode.TextEditorEdit, document: vscode.TextDocument, block: Block, original: readonly string[]): void {
  const eol = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
  const text = original.join(eol);
  if (block.newStart === block.newEnd) {
    // Lines were removed here.
    if (block.newStart < document.lineCount) {
      edit.insert(new vscode.Position(block.newStart, 0), text + eol);
    } else {
      edit.insert(document.lineAt(document.lineCount - 1).range.end, eol + text);
    }
  } else if (original.length > 0) {
    edit.replace(new vscode.Range(new vscode.Position(block.newStart, 0), document.lineAt(block.newEnd - 1).range.end), text);
  } else if (block.newEnd < document.lineCount) {
    edit.delete(new vscode.Range(block.newStart, 0, block.newEnd, 0));
  } else {
    const start = block.newStart > 0 ? document.lineAt(block.newStart - 1).range.end : new vscode.Position(0, 0);
    edit.delete(new vscode.Range(start, document.lineAt(document.lineCount - 1).range.end));
  }
}
