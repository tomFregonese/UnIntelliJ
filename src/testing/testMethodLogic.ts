/**
 * IntelliJ's Generate › Test Method: where the new test goes and what is written. Text based: no
 * language server needed. Pure: no `vscode` import. Lines and columns are 0-based.
 */
import { Token, tokenize } from '../indexing/lexer';

export interface Place {
  line: number;
  col: number;
}

export interface TestMethod {
  /** Replaced by the snippet: the blank lines after the member the caret is in or after. */
  start: Place;
  end: Place;
  snippet: string;
  /** The import missing from the file (Java), and the line it goes before. */
  import?: { line: number; text: string };
}

interface Bracket {
  open: number;
  close: number;
  parent?: Bracket;
}

const after = (token: Token, place: Place): boolean => token.line > place.line || (token.line === place.line && token.col >= place.col);
const is = (token: Token | undefined, text: string): boolean => token?.k === 'p' && token.t === text;

/** The brackets of the text; one left open closes at the end. */
function brackets(tokens: readonly Token[]): Bracket[] {
  const all: Bracket[] = [];
  let current: Bracket | undefined;
  tokens.forEach((token, i) => {
    if (token.k !== 'p') {
      return;
    }
    if ('({['.includes(token.t)) {
      current = { open: i, close: tokens.length, parent: current };
      all.push(current);
    } else if (')}]'.includes(token.t) && current) {
      current.close = i;
      current = current.parent;
    }
  });
  return all;
}

/** `class`, `record`… before the `{`, not the `Foo.class` of an annotation. */
function isTypeBody(tokens: readonly Token[], open: number): boolean {
  for (let i = open - 1; i >= 0 && !['{', '}', ';'].some((t) => is(tokens[i], t)); i--) {
    if (tokens[i].k === 'id' && ['class', 'record', 'interface', 'enum'].includes(tokens[i].t) && !is(tokens[i - 1], '.')) {
      return true;
    }
  }
  return false;
}

/** The callback of `describe('…', () => {`, `describe.each(…)('…', () => {`. */
function isDescribeBody(tokens: readonly Token[], body: Bracket, all: readonly Bracket[]): boolean {
  if (!body.parent || !is(tokens[body.parent.open], '(')) {
    return false;
  }
  let i = body.parent.open - 1;
  while (is(tokens[i], ')') || tokens[i]?.k === 's') {
    i = is(tokens[i], ')') ? all.find((b) => b.close === i)!.open - 1 : i - 1;
  }
  while (is(tokens[i - 1], '.')) {
    i -= 2;
  }
  return tokens[i]?.k === 'id' && /^[fx]?(describe|context|suite)$/.test(tokens[i].t);
}

/** First and last token of each member or statement between two tokens (excluded). */
function members(tokens: readonly Token[], from: number, to: number, java: boolean): [number, number][] {
  const found: [number, number][] = [];
  let depth = 0;
  let start = -1;
  for (let i = from + 1; i < to; i++) {
    const token = tokens[i];
    if (!java && start >= 0 && depth === 0 && token.nl && token.k === 'id' && (tokens[i - 1].k !== 'p' || ')}]'.includes(tokens[i - 1].t))) {
      found.push([start, i - 1]);
      start = -1;
    }
    start = start < 0 ? i : start;
    if (token.k !== 'p') {
      continue;
    }
    if ('({['.includes(token.t)) {
      depth++;
    } else if (')}]'.includes(token.t)) {
      depth--;
    }
    if (depth === 0 && (token.t === ';' || (java && token.t === '}' && !is(tokens[i + 1], ';') && !is(tokens[i + 1], ',')))) {
      found.push([start, i]);
      start = -1;
    }
  }
  return start >= 0 ? [...found, [start, to - 1]] : found;
}

const indentOf = (line: string): string => /^[ \t]*/.exec(line)![0];

export function testMethodAt(text: string, language: 'java' | 'script', caret: Place, unit: string): TestMethod | undefined {
  const java = language === 'java';
  const lines = text.split(/\r?\n/);
  const tokens = tokenize(text, java ? 'java' : 'ts');
  const all = brackets(tokens);
  // The innermost one is the last opened before the caret.
  const container = all
    .filter((b) => is(tokens[b.open], '{') && !after(tokens[b.open], caret) && (b.close >= tokens.length || after(tokens[b.close], caret)))
    .filter((b) => (java ? isTypeBody(tokens, b.open) : isDescribeBody(tokens, b, all)))
    .at(-1);
  if (java && !container) {
    return undefined;
  }
  const from = container?.open ?? -1;
  const to = container?.close ?? tokens.length;
  const inside = members(tokens, from, to, java);
  const previous = inside.filter(([first]) => !after(tokens[first], caret)).at(-1);

  const anchor = tokens[previous?.[1] ?? from] as Token | undefined;
  const closing = tokens[to] as Token | undefined;
  const indent = inside.length ? indentOf(lines[tokens[inside[0][0]].line]) : container ? indentOf(lines[tokens[from].line]) + unit : '';
  const body = (java ? javaTest(text) : scriptTest(tokens, text)).map((line) => (line ? indent + line.replace(/\t/g, unit) : line)).join('\n');
  const blank = previous ? '\n\n' : anchor ? '\n' : '';

  // `{}` on one line.
  if (anchor && closing && closing.line === anchor.line) {
    return { start: { line: anchor.line, col: anchor.col + 1 }, end: { line: closing.line, col: closing.col }, snippet: `${blank}${body}\n${indentOf(lines[closing.line])}`, ...missingImport(text, lines, java) };
  }
  const line = anchor?.line ?? -1;
  let next = line + 1;
  while (next < lines.length && !lines[next].trim()) {
    next++;
  }
  const last = next >= lines.length;
  return {
    start: anchor ? { line, col: lines[line].length } : { line: 0, col: 0 },
    end: last ? { line: lines.length - 1, col: lines.at(-1)!.length } : { line: next, col: 0 },
    snippet: `${blank}${body}${last || next === closing?.line ? '\n' : '\n\n'}`,
    ...missingImport(text, lines, java),
  };
}

const testClass = (text: string): string => (/\borg\.testng\./.test(text) ? 'org.testng.annotations.Test' : /\borg\.junit\.(?!jupiter)/.test(text) && !/\borg\.junit\.jupiter\./.test(text) ? 'org.junit.Test' : 'org.junit.jupiter.api.Test');

/** JUnit 5 methods need no `public`. */
const javaTest = (text: string): string[] => ['@Test', `${testClass(text).includes('jupiter') ? '' : 'public '}void \${1:testName}() {`, '\t$0', '}'];

function scriptTest(tokens: readonly Token[], text: string): string[] {
  const calls = new Set(tokens.filter((token, i) => token.k === 'id' && !is(tokens[i - 1], '.') && (is(tokens[i + 1], '(') || is(tokens[i + 1], '.'))).map((token) => token.t));
  const quote = text.split('"').length > text.split("'").length ? '"' : "'";
  const end = tokens.length === 0 || tokens.some((token) => is(token, ';')) ? ';' : '';
  return [`${calls.has('test') && !calls.has('it') ? 'test' : 'it'}(${quote}\${1:should }${quote}, () => {`, '\t$0', `})${end}`];
}

function missingImport(text: string, lines: readonly string[], java: boolean): Pick<TestMethod, 'import'> {
  if (!java) {
    return {};
  }
  const name = testClass(text);
  const imported = new RegExp(`^\\s*import\\s+${name.replace(/Test$/, '(Test|\\*)').replace(/\./g, '\\.')}\\s*;`, 'm').test(text);
  if (imported) {
    return {};
  }
  const lastOf = (pattern: RegExp): number => lines.reduce((last, line, i) => (pattern.test(line) ? i : last), -1);
  const [imports, pkg] = [lastOf(/^\s*import\s+(?!static\b)[\w.*]+\s*;/), lastOf(/^\s*package\s+[\w.]+\s*;/)];
  return { import: { line: Math.max(imports, pkg) + 1, text: `${imports < 0 && pkg >= 0 ? '\n' : ''}import ${name};\n${imports < 0 && pkg < 0 ? '\n' : ''}` } };
}
