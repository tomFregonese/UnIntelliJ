import type { Segment } from '../navigation/codeColorsLogic';
import type { Span } from './wordDiffLogic';

/**
 * The popup of a changed block, drawn over the text of the editor. Pure.
 *
 * Each part is the `::before` of a position in the document, placed from the line of that position: 100% is the height
 * of a line, `1ch` the width of a character.
 */
export interface Layer {
  line: number;
  character: number;
  css: string;
}

export interface Position {
  line: number;
  character: number;
}

export interface Button {
  /** Name and character of the icon in VS Code's icon font. */
  icon: readonly [name: string, code: string];
  enabled: boolean;
}

/** A line of the last commit: its text without tabs, the segments that make it, the words that changed. */
export interface CodeLine {
  segments: readonly Segment[];
  marks: readonly (Span & { color: string })[];
}

const BUTTON = 22;
const GAP = 4;
const PADDING = { x: 6, y: 3 };
/** Border included. */
const TOOLBAR_HEIGHT = BUTTON + 2 * PADDING.y + 1;
const CODE_PADDING = 2;
/** Lines of the editor that the buttons and borders hide, at most. */
const FRAME_LINES = 2;
const BORDER = 'var(--vscode-editorWidget-border)';

/** Empty lines left between the block and the popup, at most. */
const MAX_GAP = 3;

/**
 * The line under which the popup of the lines `first` to `last` goes, with `rows` lines of code, when `from` to `to`
 * are on screen: under the block, else over it. A click on an empty line does not tell what is drawn there, so the
 * buttons go on the next one that is not `empty`.
 */
export function place(first: number, last: number, rows: number, from: number, to: number, empty: (line: number) => boolean): number {
  const height = rows + FRAME_LINES;
  const usable = (step: 1 | -1, start: number): number => {
    const found = Array.from({ length: MAX_GAP + 1 }, (_, i) => start + i * step).find((line) => !empty(line + 1));
    return found !== undefined && found + height <= to && found >= from - 1 ? found : start;
  };
  if (last + height <= to) {
    return usable(1, last);
  }
  if (first - height - 1 >= from - 1) {
    return usable(-1, first - height - 1);
  }
  return Math.min(last, Math.max(first, from, to - height));
}

/** Lines of code shown at most when `visible` lines are on screen: the popup leaves some of the text around it. */
export const maxRows = (visible: number): number => Math.max(3, Math.floor(visible / 2) - FRAME_LINES);

/**
 * A click on a part of the popup puts the caret at the position that carries it: each button needs one of its own, and
 * not that of the caret, which would not move. They are taken in the closest lines: `length` gives that of a line,
 * undefined where it is not on screen.
 */
export function anchors(count: number, around: number, caret: Position, length: (line: number) => number | undefined): Position[] {
  const found: Position[] = [];
  for (let distance = 0, missing = 0; found.length < count && missing < 2; distance++) {
    missing = 0;
    for (const line of distance === 0 ? [around] : [around - distance, around + distance]) {
      const characters = length(line);
      if (characters === undefined) {
        missing++;
        continue;
      }
      for (let character = 0; character < characters && found.length < count; character++) {
        if (line !== caret.line || character !== caret.character) {
          found.push({ line, character });
        }
      }
    }
  }
  return found;
}

/** Text of a style sheet: only letters, digits and spaces are kept as they are. */
export const cssText = (text: string): string => `"${text.replace(/[^A-Za-z0-9 ]/gu, (c) => `\\${c.codePointAt(0)!.toString(16)} `)}"`;

/** Width of the buttons, in pixels: the lines under them must be as wide, or a click there is one after their end. */
export const toolbarWidth = (buttons: number): number => 2 * PADDING.x + buttons * BUTTON + (buttons - 1) * GAP + 2;

/** The parts of the popup under the line `under`. `carriers`: one position for the popup itself, then one for each enabled button. */
export function popupLayers(under: number, buttons: readonly Button[], code: readonly CodeLine[], carriers: readonly Position[]): Layer[] {
  const layers: Layer[] = [];
  const [own, ...forButtons] = carriers;
  const toolbarHeight = TOOLBAR_HEIGHT + (code.length > 0 ? 0 : 1);
  /** `y` pixels under the top of the popup, for what `carrier` carries. */
  const top = (carrier: Position, y: number): string => `top:calc(${(under + 1 - carrier.line) * 100}% + ${y}px);`;
  const add = (carrier: Position, y: number, css: string): void => {
    layers.push({ ...carrier, css: `${top(carrier, y)}${css}` });
  };
  // A click on the text that carries a button is not a click on the button.
  for (const line of new Set(forButtons.map((c) => c.line))) {
    const width = Math.max(...forButtons.filter((c) => c.line === line).map((c) => c.character)) + 1;
    layers.push({ ...own, css: `content:"";left:0;top:${(line - own.line) * 100}%;width:${width}ch;height:100%;cursor:text;z-index:29;` });
  }
  add(own, 0, `content:"";left:0;width:${toolbarWidth(buttons.length)}px;height:${toolbarHeight}px;background:var(--vscode-sideBar-background);border:1px solid ${BORDER};${code.length > 0 ? 'border-bottom:0;' : ''}z-index:30;cursor:default;`);
  let next = 0;
  buttons.forEach(({ icon: [name, char], enabled }, i) => {
    const carrier = enabled ? forButtons[next++] : own;
    if (carrier) {
      const left = 1 + PADDING.x + i * (BUTTON + GAP);
      const color = enabled ? 'var(--vscode-icon-foreground);cursor:pointer' : 'var(--vscode-disabledForeground);cursor:default';
      add(carrier, 1 + PADDING.y, `content:var(--vscode-icon-${name}-content,"\\${char}");font-family:var(--vscode-icon-${name}-font-family,codicon);font-size:16px;line-height:${BUTTON}px;width:${BUTTON}px;height:${BUTTON}px;text-align:center;left:${left}px;color:${color};z-index:31;`);
    }
  });
  if (code.length > 0) {
    const columns = Math.max(...code.map((l) => l.segments.reduce((n, s) => n + s.text.length, 0)), 1);
    const marks = code.flatMap((l, row) => l.marks.map((m) => `linear-gradient(${m.color},${m.color}) ${m.start}ch ${code.length > 1 ? (row / (code.length - 1)) * 100 : 0}% / ${m.end - m.start}ch ${100 / code.length}% no-repeat content-box`));
    const background = [...marks, 'linear-gradient(var(--vscode-editor-lineHighlightBackground,transparent) 0 0) border-box var(--vscode-editor-background)'].join(',');
    add(own, toolbarHeight, `content:"";left:0;width:calc(${columns}ch + 12px);height:calc(${code.length * 100}% + ${2 * CODE_PADDING + 2}px);padding:${CODE_PADDING}px 0;border:1px solid ${BORDER};background:${background};z-index:30;cursor:default;`);
    for (const { style, text } of codeStyles(code)) {
      add(own, toolbarHeight + 1 + CODE_PADDING, `content:${cssText(text)};left:0;${style}z-index:31;cursor:default;`);
    }
  }
  return layers;
}

/** The code once per style, with spaces in place of what has another one. */
export function codeStyles(code: readonly CodeLine[]): { style: string; text: string }[] {
  const styleOf = (s: Segment) => `color:${s.color ?? 'var(--vscode-editor-foreground)'};${s.bold ? 'font-weight:bold;' : ''}${s.italic ? 'font-style:italic;' : ''}`;
  const styles = new Set(code.flatMap((l) => l.segments.filter((s) => s.text.trim()).map(styleOf)));
  return [...styles].map((style) => ({
    style,
    text: code.map((l) => l.segments.map((s) => (styleOf(s) === style ? s.text : ' '.repeat(s.text.length))).join('').trimEnd()).join('\n'),
  }));
}

/** `text` with tabs as spaces, and the column where each of its characters is then. */
export function expandTabs(text: string, size: number): { text: string; columns: number[] } {
  let expanded = '';
  const columns: number[] = [];
  for (const c of text) {
    for (let i = 0; i < c.length; i++) {
      columns.push(expanded.length);
    }
    expanded += c === '\t' ? ' '.repeat(size - (expanded.length % size)) : c;
  }
  return { text: expanded, columns: [...columns, expanded.length] };
}
