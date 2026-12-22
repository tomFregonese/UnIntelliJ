import { t } from '../i18n/i18n';
import { Lexer, tokenize, Token } from '../indexing/lexer';

/**
 * IntelliJ's Unwrap/Remove: takes an `if`, a loop, a `try` or a tag away and keeps what it holds,
 * or removes an `else` or a `catch`. Pure: works on a text whose lines end with `\n`.
 */
export interface UnwrapOption {
  label: string;
  /** What the action is about, to show it before it is chosen. */
  target: Span;
  /** Replaced by `text`. */
  range: Span;
  text: string;
  /** Where the caret goes. */
  caret: Place;
}

export interface Place {
  line: number;
  col: number;
}

export interface Span {
  start: Place;
  end: Place;
}

/** Part of a statement: `if (…) { … }`, `else { … }`, `catch (…) { … }`. */
interface Clause {
  /** As written in the menu: `else if`. */
  name: string;
  start: number;
  end: number;
  /** What is kept: between the braces, or the statement when there are none. */
  body: [number, number];
}

const WITH_CONDITION = new Set(['if', 'for', 'foreach', 'while', 'synchronized', 'using', 'lock']);
const OPEN: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
/** Before the `{` of a class or an object: what is inside is no list of statements. */
const NOT_CODE = new Set(['class', 'interface', 'enum', 'record', 'struct', 'namespace', 'new', '=']);

/** The actions possible at the caret, the closest first. */
export function unwrapCode(text: string, caret: Place, lexer: Lexer): UnwrapOption[] {
  const source = new Source(text, caret);
  const tokens = tokenize(text, lexer);
  const at = tokens.map((t) => source.offset(t));
  const pairs = matchBrackets(tokens);
  if (!pairs) {
    return []; // Unbalanced code: any guess could break it.
  }
  // Lines inside a string whose spaces count.
  tokens.forEach((token, i) => {
    if (token.k === 's' && /^(?:`|[$@]*@[$@]*")/.test(text.slice(at[i], at[i] + 3))) {
      const next = tokens[i + 1];
      for (let line = token.line + 1; next && line < next.line + (next.nl ? 0 : 1); line++) {
        source.fixedLines.add(line);
      }
    }
  });

  const clause = (name: string, first: number, from: number): (Clause & { next: number }) | undefined => {
    let i = from;
    while (tokens[i]?.t === '(' || tokens[i]?.t === 'when') {
      i = tokens[i].t === '(' ? pairs.get(i)! + 1 : i + 1;
    }
    if (tokens[i]?.t === '{') {
      const close = pairs.get(i)!;
      return { name, start: at[first], end: at[close] + 1, body: [at[i] + 1, at[close]], next: close + 1 };
    }
    // One statement without braces, when its end is certain.
    for (let j = i; j < tokens.length; j = (pairs.get(j) ?? j) + 1) {
      const { t: word, nl } = tokens[j];
      if (word === ';' && j > i) {
        return { name, start: at[first], end: at[j] + 1, body: [at[i], at[j] + 1], next: j + 1 };
      }
      if (word === '}' || word === ';' || (j === i && (WITH_CONDITION.has(word) || word === 'do' || word === 'try')) || (j > i && nl && lexer === 'ts')) {
        return undefined;
      }
    }
    return undefined;
  };

  /** The clauses of the statement that starts at a token; undefined when it is not one we know. */
  const statement = (first: number): { clauses: Clause[]; end: number } | undefined => {
    const word = tokens[first].t;
    const after = tokens[first + 1]?.t === 'await' ? first + 2 : first + 1;
    if (WITH_CONDITION.has(word) ? tokens[after]?.t !== '(' : tokens[after]?.t !== '{' && !(word === 'try' && tokens[after]?.t === '(')) {
      return undefined;
    }
    let part = clause(word, first, after);
    const clauses: Clause[] = [];
    while (part) {
      clauses.push(part);
      const i = part.next;
      const next = tokens[i]?.t;
      if (word === 'if' && next === 'else') {
        part = tokens[i + 1]?.t === 'if' ? clause('else if', i, i + 2) : clause('else', i, i + 1);
      } else if (word === 'try' && (next === 'catch' || next === 'finally')) {
        part = clause(next, i, i + 1);
      } else if (word === 'do') {
        const close = next === 'while' ? pairs.get(i + 1) : undefined;
        if (close === undefined) {
          return undefined;
        }
        skipped.add(i);
        return { clauses, end: at[close + (tokens[close + 1]?.t === ';' ? 1 : 0)] + 1 };
      } else {
        return { clauses, end: part.end };
      }
    }
    return undefined;
  };

  const found: { start: number; options: UnwrapOption[] }[] = [];
  const skipped = new Set<number>();
  tokens.forEach((token, i) => {
    const previous = tokens[i - 1]?.t;
    if (token.k === 'id' && (WITH_CONDITION.has(token.t) || token.t === 'do' || token.t === 'try')) {
      const whole = previous === '.' || previous === 'else' || skipped.has(i) ? undefined : statement(i);
      if (!whole || !source.holdsCaret(at[i], whole.end)) {
        return;
      }
      const { clauses, end } = whole;
      const start = at[i];
      clauses.slice(1).forEach((part, index) => {
        if (!source.holdsCaret(part.start, part.end)) {
          return;
        }
        const options: UnwrapOption[] = [];
        if (part.name.startsWith('else')) {
          options.push(source.unwrap(t("Unwrap '{0}…'", part.name), [start, end], [part.body], [part.start, part.end]));
        }
        // A `try` alone does not compile.
        if (part.name.startsWith('else') || (part.name === 'catch' && (clauses.length > 2 || tokens[i + 1].t === '('))) {
          options.push(source.remove(t("Remove '{0}…'", part.name), [clauses[index].end, part.end], [part.start, part.end]));
        }
        found.push({ start: part.start, options });
      });
      const kept = [clauses[0], ...clauses.filter((c) => c.name === 'finally')].map((c) => c.body);
      found.push({ start, options: [source.unwrap(t("Unwrap '{0}…'", token.t), [start, end], kept)] });
    } else if (token.t === '{' && token.k === 'p' && token.nl && previous !== undefined && [';', '{', '}'].includes(previous)) {
      const end = at[pairs.get(i)!] + 1;
      if (source.holdsCaret(at[i], end) && inCode(tokens, pairs, i, lexer)) {
        found.push({ start: at[i], options: [source.unwrap(t('Unwrap braces'), [at[i], end], [[at[i] + 1, end - 1]])] });
      }
    }
  });
  return found.sort((a, b) => b.start - a.start).flatMap((f) => f.options);
}

/** The bracket that closes each open one; undefined when they do not match. */
function matchBrackets(tokens: readonly Token[]): Map<number, number> | undefined {
  const pairs = new Map<number, number>();
  const stack: number[] = [];
  for (const [i, { k, t }] of tokens.entries()) {
    if (k !== 'p') {
      continue;
    }
    if (t in OPEN) {
      stack.push(i);
    } else if (t === ')' || t === ']' || t === '}') {
      const open = stack.pop();
      if (open === undefined || OPEN[tokens[open].t] !== t) {
        return undefined;
      }
      pairs.set(open, i);
    }
  }
  return stack.length === 0 ? pairs : undefined;
}

/** Whether the block at a token is among statements: not an initializer of a class, nor an object. */
function inCode(tokens: readonly Token[], pairs: ReadonlyMap<number, number>, block: number, lexer: Lexer): boolean {
  let parent = block - 1;
  while (parent >= 0 && !(pairs.get(parent)! > block)) {
    parent--;
  }
  if (parent < 0) {
    return lexer === 'ts';
  }
  if (tokens[parent].t !== '{') {
    return false;
  }
  if (['=>', '->'].includes(tokens[parent - 1]?.t)) {
    return true;
  }
  for (let i = parent - 1; i >= 0 && ![';', '{', '}'].includes(tokens[i].t); i--) {
    if (NOT_CODE.has(tokens[i].t)) {
      return false;
    }
  }
  return true;
}

const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

/** The tags around the caret, the closest first. */
export function unwrapTags(text: string, caret: Place, language: 'html' | 'xml'): UnwrapOption[] {
  const source = new Source(text, caret, true);
  const tag = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_][\w:.-]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/g;
  const open: { name: string; start: number; inner: number }[] = [];
  const options: UnwrapOption[] = [];
  for (let match = tag.exec(text); match; match = tag.exec(text)) {
    const [whole, slash, name, attributes] = match;
    if (!name) {
      continue;
    }
    if (slash) {
      const index = open.map((o) => o.name).lastIndexOf(name);
      if (index >= 0) {
        const { start, inner } = open[index];
        open.length = index; // Those left open inside (`<li>`) end here too.
        const end = match.index + whole.length;
        if (source.holdsCaret(start, end)) {
          options.push(source.unwrap(t('Unwrap <{0}>', name), [start, end], [[inner, match.index]]));
        }
      }
    } else if (!attributes.endsWith('/') && !(language === 'html' && VOID_TAGS.has(name.toLowerCase()))) {
      open.push({ name, start: match.index, inner: tag.lastIndex });
      if (language === 'html' && /^(?:script|style)$/i.test(name)) {
        const close = text.indexOf(`</${name}`, tag.lastIndex);
        tag.lastIndex = close < 0 ? text.length : close;
      }
    }
  }
  return options;
}

const indentOf = (line: string): string => /^[ \t]*/.exec(line)![0];

class Source {
  /** Lines whose indentation belongs to a string. */
  readonly fixedLines = new Set<number>();
  private readonly lines: string[];
  private readonly starts: number[] = [];
  private readonly caretOffset: number;

  constructor(
    private readonly text: string,
    private readonly caret: Place,
    /** Spaces count between a tag and its neighbours on the same line. */
    private readonly inline = false,
  ) {
    this.lines = text.split('\n');
    let start = 0;
    for (const line of this.lines) {
      this.starts.push(start);
      start += line.length + 1;
    }
    this.caretOffset = this.offset(caret);
  }

  offset({ line, col }: Place): number {
    return this.starts[line] + col;
  }

  holdsCaret(start: number, end: number): boolean {
    return this.caretOffset >= start && this.caretOffset <= end;
  }

  /** Keeps only `bodies` of the statement or tag, at its indentation. */
  unwrap(label: string, [start, end]: [number, number], bodies: readonly [number, number][], target: [number, number] = [start, end]): UnwrapOption {
    const from = this.place(start);
    const to = this.place(end);
    const indent = indentOf(this.lines[from.line]);
    const before = this.lines[from.line].slice(0, from.col);
    const ownLines = before.trim() === '' && this.lines[to.line].slice(to.col).trim() === '';
    const kept = bodies.flatMap((body) => this.bodyLines(body, indent, ownLines));
    if (kept.length === 0 && ownLines) {
      return this.option(label, target, this.wholeLines(from.line, to.line), '', { line: from.line, col: 0 });
    }
    const line = kept.findIndex((k) => k.line === this.caret.line);
    const col = line < 0 ? 0 : Math.min(Math.max(0, this.caret.col - kept[line].shift), kept[line].text.length);
    const caret = line <= 0 ? { line: from.line, col: from.col + col } : { line: from.line + line, col: indent.length + col };
    return this.option(label, target, { start: from, end: to }, kept.map((k, i) => (i === 0 || k.text === '' || k.fixed ? k.text : indent + k.text)).join('\n'), caret);
  }

  /** Takes `[start, end]` away. */
  remove(label: string, [start, end]: [number, number], target: [number, number]): UnwrapOption {
    const from = this.place(start);
    return this.option(label, target, { start: from, end: this.place(end) }, '', from);
  }

  /** The lines of a body without their indentation; `shift` is how many characters went before the text. */
  private bodyLines([start, end]: [number, number], indent: string, ownLines: boolean): { text: string; line: number; shift: number; fixed?: boolean }[] {
    const first = this.place(start);
    const parts = this.text.slice(start, end).split('\n');
    if (parts.length === 1) {
      const text = ownLines || !this.inline ? parts[0].trim() : parts[0];
      return text === '' ? [] : [{ text, line: first.line, shift: first.col + parts[0].indexOf(text) }];
    }
    const model = parts.findIndex((p, i) => i > 0 && p.trim() !== '' && !this.fixedLines.has(first.line + i));
    const inner = model < 0 ? indent : indentOf(parts[model]);
    const result = parts.map((part, i) => {
      const line = first.line + i;
      if (this.fixedLines.has(line)) {
        return { text: part, line, shift: 0, fixed: true };
      }
      const space = i === 0 ? indentOf(part) : part.startsWith(inner) ? inner : indentOf(part);
      return { text: part.slice(space.length).trimEnd(), line, shift: space.length + (i === 0 ? first.col : 0) };
    });
    while (result[0]?.text === '') {
      result.shift();
    }
    while (result.at(-1)?.text === '') {
      result.pop();
    }
    return result;
  }

  private wholeLines(first: number, last: number): Span {
    return last + 1 < this.lines.length ? { start: { line: first, col: 0 }, end: { line: last + 1, col: 0 } } : { start: { line: first, col: 0 }, end: { line: last, col: this.lines[last].length } };
  }

  private option(label: string, target: [number, number], range: Span, text: string, caret: Place): UnwrapOption {
    return { label, target: { start: this.place(target[0]), end: this.place(target[1]) }, range, text, caret };
  }

  private place(offset: number): Place {
    let low = 0;
    let high = this.starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.starts[middle] <= offset) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    return { line: low, col: offset - this.starts[low] };
  }
}
