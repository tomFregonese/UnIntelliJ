import { Lexer, Token, tokenize } from '../indexing/lexer';

/**
 * IntelliJ's Complete Current Statement: closes the parentheses, then adds the semicolon, or the
 * braces of an `if`, a loop, a method… Pure: works on the text and the line of the cursor.
 */
export interface Completion {
  /** Where the text goes: on the line, before a comment at its end. */
  column: number;
  text: string;
  /** Where the cursor goes: in the added text. */
  caret: number;
}

const CLOSE: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
/** Blocks after a condition, and blocks without. */
const WITH_PARENS = new Set(['if', 'for', 'while', 'switch', 'catch', 'synchronized', 'foreach', 'using', 'lock']);
const WITHOUT_PARENS = new Set(['else', 'try', 'finally', 'do']);
const TYPES = new Set(['class', 'interface', 'enum', 'record', 'struct', 'namespace']);
/** A line ending with one of these goes on: nothing to close yet. */
const UNFINISHED = new Set([',', ':', '{', '.', '=', '+', '-', '*', '/', '%', '&', '|', '<', '?', '!', '=>', '->', '@']);
/** A next line starting with one of these goes on with this one. */
const CONTINUES = new Set(['.', '?', ':', '+', '*', '/', '&', '|', '=', ')', ']', ',']);

/** What to add to a line, or undefined when it is complete: the cursor then only needs a new line. */
export function completeStatement(text: string, line: number, lexer: Lexer, unit: string): Completion | undefined {
  const lines = text.split('\n');
  const tokens = tokenize(text, lexer);
  const from = tokens.findIndex((token) => token.line === line);
  if (from < 0) {
    return undefined;
  }
  let to = from;
  while (tokens[to + 1]?.line === line) {
    to++;
  }
  const context = enclosing(tokens.slice(0, from), lexer);
  const open = unclosed(tokens, from, to);
  if (context === 'none' || !open) {
    return undefined;
  }
  const next = tokens[to + 1];
  const last = tokens[to];
  const closers = open.map((t) => CLOSE[t]).reverse().join('');
  const add = (addition: string, caret = addition.length): Completion => ({ column: endOf(last, lines[line]), text: closers + addition, caret: closers.length + caret });
  const block = (before = ''): Completion | undefined => {
    // The body is already there, in braces or as a single deeper line.
    if (!closers && next && (next.t === '{' || indentOf(lines[next.line]).length > indentOf(lines[line]).length)) {
      return undefined;
    }
    const indent = indentOf(lines[line]);
    const inside = `${before} {\n${indent}${unit}`;
    return add(`${inside}\n${indent}}`, before ? before.length - 1 : inside.length);
  };

  const words = withoutAnnotations(tokens.slice(from, to + 1));
  const closesBlock = words[0]?.t === '}' && words.length > 1;
  const statement = closesBlock ? words.slice(1) : words;
  if (statement.length === 0 || (statement.length === 1 && statement[0].t === '}')) {
    return undefined;
  }
  const keywordAt = statement[0].t === 'else' && statement[1]?.t === 'if' ? 1 : 0;
  const keyword = statement[keywordAt].t;
  if (WITHOUT_PARENS.has(keyword) && statement.length === keywordAt + 1) {
    return block();
  }
  if (WITH_PARENS.has(keyword) && statement.length === keywordAt + 1) {
    return block(' ()');
  }
  const endOfHead = headEnd(statement);
  if ((WITH_PARENS.has(keyword) || keyword === 'try') && statement[keywordAt + 1]?.t === '(' && !(closesBlock && keyword === 'while')) {
    if (endOfHead === undefined || endOfHead === statement.length - 1) {
      return block();
    }
  } else {
    const kind = declaration(statement, context, lexer);
    if (kind === 'block') {
      return statement.some((t) => t.t === '{') ? undefined : block();
    }
  }

  if (last.t === ';') {
    return closers ? { ...add('', 0), column: last.col, caret: closers.length + 1 } : undefined;
  }
  if (UNFINISHED.has(last.t) || (!closers && next && CONTINUES.has(next.t))) {
    return undefined;
  }
  if (last.t === '}' && !statement.some((t) => ['=', 'return', '('].includes(t.t))) {
    return undefined; // A block written on one line.
  }
  const end = lexer === 'ts' && !usesSemicolons(lines) ? '' : ';';
  return closers || end ? add(end) : undefined;
}

type Context = 'code' | 'class' | 'interface' | 'none';

/** What the line is in: statements, members of a type, or something else (arguments, an object, an enum). */
function enclosing(before: readonly Token[], lexer: Lexer): Context {
  const stack: number[] = [];
  before.forEach((token, i) => {
    if (token.k === 'p' && token.t in CLOSE) {
      stack.push(i);
    } else if (token.k === 'p' && [')', ']', '}'].includes(token.t)) {
      stack.pop();
    }
  });
  const at = stack.at(-1);
  if (at === undefined) {
    return lexer === 'ts' ? 'code' : 'class';
  }
  if (before[at].t !== '{' || ['=', ':', ',', '(', '[', '?', 'return'].includes(before[at - 1]?.t)) {
    return 'none';
  }
  const header: string[] = [];
  for (let i = at - 1; i >= 0 && ![';', '{', '}'].includes(before[i].t); i--) {
    header.unshift(before[i].t);
  }
  const type = header.findIndex((t, i) => TYPES.has(t) && header[i + 1] !== undefined && header[i - 1] !== '.');
  if (type < 0 || header.includes('=>') || header.includes('->')) {
    return 'code';
  }
  return header[type] === 'enum' ? 'none' : header[type] === 'interface' ? 'interface' : 'class';
}

/** The brackets of the line that nothing closes, or undefined when it holds the start of something longer. */
function unclosed(tokens: readonly Token[], from: number, to: number): string[] | undefined {
  const stack: string[] = [];
  for (let i = from; i <= to; i++) {
    const { k, t } = tokens[i];
    if (k === 'p' && t in CLOSE) {
      stack.push(t);
    } else if (k === 'p' && t === CLOSE[stack.at(-1) ?? '']) {
      stack.pop();
    }
  }
  if (stack.includes('{')) {
    return undefined;
  }
  // Closed on a later line? A `;` or the end of the block comes first when it is not.
  const later = [...stack];
  for (let i = to + 1; i < tokens.length && later.length > 0; i++) {
    const { k, t } = tokens[i];
    if (k !== 'p') {
      continue;
    }
    if (t in CLOSE) {
      later.push(t);
    } else if (t === CLOSE[later.at(-1)!]) {
      later.pop();
      if (later.length < stack.length) {
        return undefined;
      }
    } else if ((t === ';' && !later.includes('{')) || [')', ']', '}'].includes(t)) {
      break;
    }
  }
  return stack;
}

/** Index of the parenthesis closing the first one, or undefined. */
function headEnd(statement: readonly Token[]): number | undefined {
  let depth = 0;
  for (let i = 0; i < statement.length; i++) {
    if (statement[i].t === '(') {
      depth++;
    } else if (statement[i].t === ')' && --depth === 0) {
      return i;
    }
  }
  return undefined;
}

/** Whether the line declares a type or a method, with a body or without. */
function declaration(statement: readonly Token[], context: Context, lexer: Lexer): 'block' | undefined {
  const texts = statement.map((t) => t.t);
  const type = texts.findIndex((t, i) => TYPES.has(t) && statement[i + 1]?.k === 'id');
  if (type >= 0 && statement.slice(0, type).every((t) => t.k === 'id')) {
    return 'block';
  }
  const paren = texts.indexOf('(');
  if (paren < 0 || texts.slice(0, paren).includes('=')) {
    return undefined;
  }
  const before = texts.slice(0, paren);
  if (lexer === 'ts' && before.includes('function')) {
    return 'block';
  }
  if (context === 'code' || before.some((t) => t === 'abstract' || t === 'native' || t === 'declare')) {
    return undefined;
  }
  return context === 'class' || before.some((t) => ['default', 'static', 'private'].includes(t)) ? 'block' : undefined;
}

/** Leaves out the annotations in front: `@Test void a()`. */
function withoutAnnotations(tokens: readonly Token[]): Token[] {
  let i = 0;
  while (tokens[i]?.t === '@') {
    i += 2;
    while (tokens[i]?.t === '.') {
      i += 2;
    }
    if (tokens[i]?.t === '(') {
      const end = headEnd(tokens.slice(i));
      i = end === undefined ? tokens.length : i + end + 1;
    }
  }
  return tokens.slice(i);
}

/** Column after the last token of a line, before the comment that may follow. */
function endOf(last: Token, text: string): number {
  const start = last.k === 's' ? last.col : last.col + last.t.length;
  const rest = text.slice(start).replace(/^(["'`])(?:\\.|(?!\1).)*\1?/, (literal) => 'x'.repeat(literal.length));
  const comment = /\s*\/[/*]/.exec(rest);
  return start + (last.k === 's' ? (comment ? comment.index : text.trimEnd().length - start) : 0);
}

const indentOf = (line: string): string => /^[ \t]*/.exec(line)![0];

/** JavaScript projects without semicolons: no line of the file ends with one. */
function usesSemicolons(lines: readonly string[]): boolean {
  return lines.some((l) => /;\s*(\/\/.*)?$/.test(l)) || lines.filter((l) => /[\w)\]'"`]\s*$/.test(l)).length < 3;
}
