import { Lexer, PlacedToken, tokenize } from '../indexing/lexer';

/**
 * IntelliJ's Move Element Left / Right: the argument, parameter, item or attribute at the caret
 * changes places with its neighbour. Pure: works on offsets.
 */
export interface MoveElementResult {
  /** Replaced by `text`. */
  start: number;
  end: number;
  text: string;
  /** How far the element went, for the caret to follow. */
  shift: number;
}

type Range = [start: number, end: number];
interface Element {
  start: number;
  end: number;
}

const OPEN: Record<string, string> = { '(': ')', '[': ']', '{': '}', '<': '>' };
const CLOSE = new Set([')', ']', '}', '>']);

export function moveElement(text: string, selection: Range, direction: 'left' | 'right', lexer: Lexer): MoveElementResult | undefined {
  const lineStarts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) {
    lineStarts.push(i + 1);
  }
  const startOf = (token: PlacedToken): number => lineStarts[token.line] + token.col;
  const tokens = tokenize(text, lexer);
  const pairs = matchBrackets(tokens);
  if (!pairs) {
    return undefined;
  }
  // The brackets around the selection, the closest first.
  const around = [...pairs].filter(([open, close]) => tokens[open].end <= selection[0] && startOf(tokens[close]) >= selection[1]).sort((a, b) => b[0] - a[0]);
  for (const [open, close] of around) {
    const elements: Element[] = [];
    let first = open + 1;
    let statements = tokens[open].t === '{' && ['=>', '->'].includes(tokens[open - 1]?.t);
    for (let i = open + 1; i <= close; i = (pairs.get(i) ?? i) + 1) {
      const isEnd = i === close || (tokens[i].k === 'p' && tokens[i].t === ',');
      if (isEnd && i > first) {
        elements.push({ start: startOf(tokens[first]), end: tokens[i - 1].end });
      }
      if (isEnd) {
        first = i + 1;
      }
      statements ||= tokens[i].k === 'p' && tokens[i].t === ';';
    }
    if (statements) {
      return undefined; // The body of a function: what is around it is another matter.
    }
    if (elements.length > 1) {
      return swap(text, elements, selection, direction);
    }
    if (tokens[open].t === '{' && tokens[open - 1]?.t === ')') {
      return undefined;
    }
  }
  return undefined;
}

/** The attributes of the tag at the caret. */
export function moveAttribute(text: string, selection: Range, direction: 'left' | 'right'): MoveElementResult | undefined {
  const tag = /<!--[\s\S]*?-->|<([A-Za-z_][\w:.-]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/g;
  for (let match = tag.exec(text); match && match.index < selection[0]; match = tag.exec(text)) {
    if (match[1] && tag.lastIndex > selection[1]) {
      const base = match.index + 1 + match[1].length;
      const attributes = [...match[2].matchAll(/[^\s=/"'][^\s="']*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"']+))?/g)].map((a) => ({ start: base + a.index, end: base + a.index + a[0].length }));
      return selection[0] < base ? undefined : swap(text, attributes, selection, direction);
    }
  }
  return undefined;
}

/** Exchanges the elements the selection touches with the next or previous one; what is between them stays. */
function swap(text: string, elements: readonly Element[], [from, to]: Range, direction: 'left' | 'right'): MoveElementResult | undefined {
  const first = elements.findIndex((e) => e.end >= from);
  const last = Math.max(first, elements.map((e) => e.start < to).lastIndexOf(true));
  const other = elements[direction === 'left' ? first - 1 : last + 1];
  if (first < 0 || !other) {
    return undefined;
  }
  const moved = { start: elements[first].start, end: elements[last].end };
  const [a, b] = direction === 'left' ? [other, moved] : [moved, other];
  const gap = text.slice(a.end, b.start);
  const shift = direction === 'left' ? a.start - b.start : b.end - a.end;
  return { start: a.start, end: b.end, text: text.slice(b.start, b.end) + gap + text.slice(a.start, a.end), shift };
}

/** The bracket that closes each open one, `<…>` of types included; undefined when they do not match. */
function matchBrackets(tokens: readonly PlacedToken[]): Map<number, number> | undefined {
  const pairs = new Map<number, number>();
  const stack: number[] = [];
  const types = new Set<number>();
  for (let i = 0; i < tokens.length; i++) {
    const { k, t } = tokens[i];
    if (k !== 'p') {
      continue;
    }
    if (t === '<') {
      const end = typeArgumentsEnd(tokens, i);
      if (end !== undefined) {
        stack.push(i);
        types.add(end);
      }
    } else if (t in OPEN) {
      stack.push(i);
    } else if (CLOSE.has(t) && (t !== '>' || types.has(i))) {
      const open = stack.pop();
      if (open === undefined || OPEN[tokens[open].t] !== t) {
        return undefined;
      }
      pairs.set(open, i);
    }
  }
  return stack.length === 0 ? pairs : undefined;
}

/** `Map<String, List<A>>`, not `a < b, c > d`: a type name starts with a capital letter. */
function typeArgumentsEnd(tokens: readonly PlacedToken[], open: number): number | undefined {
  const before = tokens[open - 1];
  if (before?.t !== '.' && !(before?.k === 'id' && /^\p{Lu}/u.test(before.t))) {
    return undefined;
  }
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    const { k, t } = tokens[i];
    if (k === 'p' && t === '<') {
      depth++;
    } else if (k === 'p' && t === '>') {
      depth--;
      if (depth === 0) {
        return i;
      }
    } else if (k === 'p' && ![',', '.', '?', '[', ']', '&', '|', '@'].includes(t)) {
      return undefined;
    }
  }
  return undefined;
}
