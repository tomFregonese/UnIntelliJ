import { tokenize, Token } from '../indexing/lexer';
import type { JavaScope } from './javaScope';
import { elementName, elementType, indexName, isArray, isCollection, isIterable } from './javaTemplates';

/**
 * IntelliJ's postfix completion: `expression.name` becomes a statement or an expression built around
 * it. Pure: the expression is read from the text before the dot.
 */
export interface PostfixTarget {
  /** Start of the operand right before the dot: `b.c()` in `a + b.c()`. */
  operand: number;
  /** Start of the whole expression when it is alone in its statement: `a` in `a + b.c()`. */
  statement: number | undefined;
}

export type PostfixLanguage = 'java' | 'ts';

const OPENING: Record<string, string> = { ')': '(', ']': '[', '>': '<' };
/** Followed by parentheses that are not an expression. */
const HEADS = new Set(['if', 'for', 'while', 'switch', 'catch', 'synchronized', 'try', 'function']);
const KEYWORDS = new Set([...HEADS, 'return', 'throw', 'else', 'do', 'case', 'new', 'const', 'let', 'var', 'class', 'interface', 'enum', 'import', 'export', 'package', 'instanceof', 'typeof', 'in', 'of', 'await', 'delete', 'void', 'yield', 'default', 'break', 'continue', 'static', 'final', 'public', 'private', 'protected']);
/** Words that can stand inside an expression, between or before operands. */
const OPERATORS = new Set(['new', 'instanceof', 'typeof', 'in', 'await', 'as', 'void', 'delete']);

/** `before` ends right before the dot. */
export function postfixTarget(before: string, language: PostfixLanguage): PostfixTarget | undefined {
  const tokens = tokenize(`${before}.`, language);
  const dot = tokens.pop();
  const lines = lineStarts(before);
  const offset = (t: Token) => lines[t.line] + t.col;
  if (dot?.t !== '.' || dot.k !== 'p' || offset(dot) !== before.length || tokens.length === 0) {
    return undefined; // In a comment, a string or a number.
  }
  const operand = operandStart(tokens);
  if (operand === undefined) {
    return undefined;
  }
  const statement = statementStart(tokens, operand, language);
  return { operand: offset(tokens[operand]), statement: statement === undefined ? undefined : offset(tokens[statement]) };
}

function lineStarts(text: string): number[] {
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) {
    starts.push(i + 1);
  }
  return starts;
}

function opening(tokens: readonly Token[], close: number): number {
  const shut = tokens[close].t;
  let depth = 0;
  for (let i = close; i >= 0; i--) {
    if (tokens[i].k === 'p' && tokens[i].t === shut) {
      depth++;
    } else if (tokens[i].k === 'p' && tokens[i].t === OPENING[shut] && --depth === 0) {
      return i;
    }
  }
  return -1;
}

/** First token of the operand that ends the list: names, calls and indexes joined by dots. */
function operandStart(tokens: readonly Token[]): number | undefined {
  let i = tokens.length - 1;
  for (;;) {
    while (tokens[i]?.t === '!' && tokens[i].k === 'p') {
      i--; // TypeScript's `value!`.
    }
    const token = tokens[i];
    if (!token) {
      return undefined;
    }
    if (token.k === 'p') {
      if (token.t !== ')' && token.t !== ']') {
        return undefined;
      }
      i = opening(tokens, i);
      let previous = tokens[i - 1];
      if (i < 0) {
        return undefined;
      }
      if (previous?.t === '>') {
        const generics = opening(tokens, i - 1);
        if (generics > 0) {
          i = generics;
          previous = tokens[i - 1];
        }
      }
      if (previous && (previous.t === ')' || previous.t === ']' || (previous.k === 'id' && !KEYWORDS.has(previous.t)))) {
        i--;
        continue;
      }
      if (previous?.k === 'id' && HEADS.has(previous.t)) {
        return undefined;
      }
    } else if (token.k === 'id' && KEYWORDS.has(token.t)) {
      return undefined;
    }
    const joint = tokens[i - 1];
    if (joint?.k === 'p' && ['.', '?.', '::'].includes(joint.t)) {
      i -= 2;
      continue;
    }
    return joint?.t === 'new' ? i - 1 : i;
  }
}

/** First token of the statement, when it holds nothing else than an expression. */
function statementStart(tokens: readonly Token[], operand: number, language: PostfixLanguage): number | undefined {
  for (let i = operand; ; ) {
    const previous = tokens[i - 1];
    if (!previous || (previous.k === 'p' && ['{', '}', ';'].includes(previous.t)) || previous.t === 'else') {
      return i;
    }
    const operator = previous.k === 'p' ? !['(', '[', ',', '=', '->', '=>', ':', '@', '?', ')', ']'].includes(previous.t) : OPERATORS.has(previous.t);
    if (operator) {
      i--;
      continue;
    }
    // The lexer gives the two characters of `>=` apart.
    if (previous.t === '=' && tokens[i - 2]?.t === '>' && tokens[i - 2].col === previous.col - 1) {
      i -= 2;
      continue;
    }
    const isOperand = previous.k !== 'p' || previous.t === ')' || previous.t === ']';
    if (!isOperand) {
      return undefined;
    }
    const current = tokens[i];
    const binary = current.k === 'p' ? !['(', '[', '!', '~', '{'].includes(current.t) : ['instanceof', 'in', 'as'].includes(current.t);
    if (!binary) {
      // Two operands side by side: a new statement in JavaScript when a line starts here.
      const head = previous.t === ')' && HEADS.has(tokens[opening(tokens, i - 1) - 1]?.t);
      return head || (language === 'ts' && current.nl) ? i : undefined;
    }
    const start = operandStart(tokens.slice(0, i));
    if (start === undefined) {
      return undefined;
    }
    i = start;
  }
}

export interface PostfixContext {
  language: PostfixLanguage;
  /** The expression, ready to be put in a snippet. */
  text: string;
  /** Has operators outside parentheses. */
  compound: boolean;
  /** An operand after a `!`. */
  negated: boolean;
  scope: JavaScope;
}

export interface PostfixTemplate {
  name: string;
  languages: readonly PostfixLanguage[];
  /** What it writes, shown next to the name like in IntelliJ. */
  example: string;
  /** `statement`: takes the whole expression and needs it alone in its statement. */
  on: 'statement' | 'operand';
  /** Only for these types, when the type of the expression is known. */
  type?: (type: string) => boolean;
  imports?: readonly string[];
  body: (c: PostfixContext) => string;
}

const BOTH = ['java', 'ts'] as const;
const JAVA = ['java'] as const;
const TS = ['ts'] as const;
const EMPTY: JavaScope = { place: 'none', afterIf: false, argument: false, parameters: [], variables: [] };

const PRIMITIVE = /^(int|long|short|byte|char|boolean|float|double)$/;
const isBoolean = (type: string) => /^(boolean|Boolean|var)$/.test(type);
const isReference = (type: string) => !PRIMITIVE.test(type);
const asVariable = (type: string) => ({ name: '', type });
const whole = /^(int|long|short|byte|Integer|Long)$/;

const block = (header: string, inside = '$0') => `${header} {\n\t${inside}\n}`;
const wrap = (c: PostfixContext) => (c.compound ? `(${c.text})` : c.text);
const not = (c: PostfixContext) => (c.negated ? c.text.slice(1) : `!${wrap(c)}`);

/** Type of the expression: known for a variable of the file and for `new Type(…)`. */
export function expressionType(text: string, scope: JavaScope): string | undefined {
  const created = /^new\s+([\w.]+(?:<[^()]*>)?)\s*\(/.exec(text);
  if (created && !created[1].endsWith('<>')) {
    return created[1];
  }
  if (/^\d+$/.test(text)) {
    return 'int';
  }
  const type = scope.variables.find((v) => v.name === text || `this.${v.name}` === text)?.type;
  return type === 'var' ? undefined : type;
}

/** `user.getName()` gives `name`, `new OrderLine()` gives `orderLine`. */
export function variableName(text: string, scope: JavaScope): string {
  const flat = text.replace(/\([^()]*\)|\[[^[\]]*\]|<[^<>]*>/g, '');
  const last = /([\p{L}_$][\p{L}\p{N}_$]*)[^\p{L}]*$/u.exec(flat)?.[1] ?? '';
  const bare = last.replace(/^(?:get|is|has|find|create|fetch|load|to|read|parse)(?=\p{Lu})/u, '');
  const name = bare && bare[0].toLowerCase() + bare.slice(1);
  if (name === flat) {
    return 'value'; // `const load = load()` would hide the function it calls.
  }
  return name && !KEYWORDS.has(name) && !['this', 'super', 'null', 'true', 'false'].includes(name) && !scope.variables.some((v) => v.name === name) ? name : 'value';
}

function indexLoop(c: PostfixContext, backwards: boolean): string {
  const type = expressionType(c.text, c.scope);
  const counted = type && whole.test(type);
  const size = counted ? c.text : c.language === 'ts' ? `${wrap(c)}.length` : type ? `${wrap(c)}${isArray(asVariable(type)) ? '.length' : '.size()'}` : `${wrap(c)}\${2|.size(),.length|}`;
  const i = `\${1:${indexName(c.scope)}}`;
  const word = c.language === 'ts' ? 'let' : 'int';
  if (backwards) {
    return block(counted ? `for (${word} ${i} = ${size}; $1 > 0; $1--)` : `for (${word} ${i} = ${size} - 1; $1 >= 0; $1--)`);
  }
  return block(`for (${word} ${i} = 0; $1 < ${size}; $1++)`);
}

function each(c: PostfixContext): string {
  const type = expressionType(c.text, c.scope);
  const element = type && elementType(asVariable(type));
  const name = elementName(/([\w$]+)$/.exec(c.text)?.[1], element, c.scope);
  return block(c.language === 'ts' ? `for (const \${1:${name}} of ${c.text})` : `for (${element ?? '${2:var}'} \${1:${name}} : ${c.text})`);
}

const declare = (word: string) => (c: PostfixContext) => `${word} \${1:${variableName(c.text, c.scope)}} = ${c.text};$0`;
const compare = (operator: string, value: string) => (c: PostfixContext) => block(`if (${wrap(c)} ${operator} ${value})`);
const countable = (type: string) => whole.test(type) || isArray(asVariable(type)) || isCollection(asVariable(type));

const statement = (name: string, languages: readonly PostfixLanguage[], example: string, body: PostfixTemplate['body'], type?: PostfixTemplate['type']): PostfixTemplate => ({ name, languages, example, on: 'statement', body, ...(type && { type }) });
const expression = (name: string, languages: readonly PostfixLanguage[], example: string, body: PostfixTemplate['body'], extra: Partial<PostfixTemplate> = {}): PostfixTemplate => ({ name, languages, example, on: 'operand', body, ...extra });

const equal = (language: PostfixLanguage) => (language === 'ts' ? ['===', '!=='] : ['==', '!=']);
const isNull = (c: PostfixContext) => compare(equal(c.language)[0], 'null')(c);
const isNotNull = (c: PostfixContext) => compare(equal(c.language)[1], 'null')(c);

export const POSTFIX_TEMPLATES: readonly PostfixTemplate[] = [
  statement('if', BOTH, 'if (expr)', (c) => block(`if (${c.text})`), isBoolean),
  statement('else', BOTH, 'if (!expr)', (c) => block(`if (${not(c)})`), isBoolean),
  statement('while', BOTH, 'while (expr) {}', (c) => block(`while (${c.text})`), isBoolean),
  statement('null', BOTH, 'if (expr == null)', isNull, isReference),
  statement('notnull', BOTH, 'if (expr != null)', isNotNull, isReference),
  statement('nn', JAVA, 'if (expr != null)', isNotNull, isReference),
  statement('undefined', TS, 'if (expr === undefined)', compare('===', 'undefined')),
  statement('for', BOTH, 'for (item : expr)', each, (type) => isIterable(asVariable(type))),
  statement('iter', JAVA, 'for (T item : expr)', each, (type) => isIterable(asVariable(type))),
  statement('forof', TS, 'for (const item of expr)', each),
  statement('forin', TS, 'for (const key in expr)', (c) => block(`for (const \${1:key} in ${c.text})`)),
  statement('fori', BOTH, 'for (int i = 0; i < expr.length; i++)', (c) => indexLoop(c, false), countable),
  statement('forr', BOTH, 'for (int i = expr.length - 1; i >= 0; i--)', (c) => indexLoop(c, true), countable),
  statement('var', JAVA, 'T name = expr', (c) => declare(expressionType(c.text, c.scope) ?? 'var')(c)),
  statement('const', TS, 'const name = expr', declare('const')),
  statement('let', TS, 'let name = expr', declare('let')),
  statement('return', BOTH, 'return expr', (c) => `return ${c.text};$0`),
  statement('throw', BOTH, 'throw expr', (c) => `throw ${c.text};$0`, isReference),
  statement('switch', BOTH, 'switch (expr)', (c) => `switch (${c.text}) {\n\tcase $1:\n\t\t$0\n}`),
  statement('assert', JAVA, 'assert expr', (c) => `assert ${c.text};$0`, isBoolean),
  statement('synchronized', JAVA, 'synchronized (expr)', (c) => block(`synchronized (${c.text})`), isReference),
  statement('sout', JAVA, 'System.out.println(expr)', (c) => `System.out.println(${c.text});$0`),
  statement('serr', JAVA, 'System.err.println(expr)', (c) => `System.err.println(${c.text});$0`),
  statement('souf', JAVA, 'System.out.printf("", expr)', (c) => `System.out.printf("$1", ${c.text});$0`),
  statement('soutv', JAVA, 'System.out.println("expr = " + expr)', (c) => `System.out.println("${c.text.replace(/["\\]/g, '\\\\$&')} = " + ${wrap(c)});$0`),
  statement('log', TS, 'console.log(expr)', (c) => `console.log(${c.text});$0`),
  statement('try', JAVA, 'try { expr } catch (Exception e)', (c) => `try {\n\t${c.text.replace(/\n/g, '\n\t')};\n} catch (\${1:Exception} e) {\n\t\${0:throw new RuntimeException(e);}\n}`),
  statement('twr', JAVA, 'try (T name = expr)', (c) => block(`try (${expressionType(c.text, c.scope) ?? 'var'} \${1:${variableName(c.text, c.scope)}} = ${c.text})`), isReference),
  expression('await', TS, 'await expr', (c) => `await ${c.text}$0`),
  expression('not', BOTH, '!expr', (c) => `${not(c)}$0`, { type: isBoolean }),
  expression('par', BOTH, '(expr)', (c) => `(${c.text})$0`),
  expression('arg', BOTH, 'functionCall(expr)', (c) => `\${1:functionCall}(${c.text}$2)$0`),
  expression('new', BOTH, 'new T()', (c) => `new ${c.text}($1)$0`, { type: () => false }),
  expression('cast', JAVA, '((T) expr)', (c) => `((\${1:Object}) ${c.text})$0`),
  expression('cast', TS, '(expr as T)', (c) => `(${c.text} as \${1:unknown})$0`),
  expression('instanceof', BOTH, 'expr instanceof T', (c) => `${c.text} instanceof \${1:Object}$0`, { type: isReference }),
  expression('typeof', TS, 'typeof expr', (c) => `typeof ${c.text}$0`),
  expression('lambda', JAVA, '() -> expr', (c) => `() -> ${c.text}$0`),
  expression('format', JAVA, 'String.format(expr)', (c) => `String.format(${c.text}, $1)$0`, { type: (type) => type === 'String' }),
  expression('opt', JAVA, 'Optional.ofNullable(expr)', (c) => `Optional.ofNullable(${c.text})$0`, { imports: ['java.util.Optional'], type: isReference }),
  expression('reqnonnull', JAVA, 'Objects.requireNonNull(expr)', (c) => `Objects.requireNonNull(${c.text})$0`, { imports: ['java.util.Objects'], type: isReference }),
  expression('stream', JAVA, 'Arrays.stream(expr)', (c) => `Arrays.stream(${c.text})$0`, { imports: ['java.util.Arrays'], type: (type) => type.endsWith('[]') }),
];

export interface AppliedPostfix {
  template: PostfixTemplate;
  /** The expression to replace starts here. */
  start: number;
  body: string;
}

/** The templates for the expression that ends at the end of `before`. `scope` is read at a given offset. */
export function postfixTemplates(before: string, language: PostfixLanguage, scopeAt?: (offset: number) => JavaScope): AppliedPostfix[] {
  const target = postfixTarget(before, language);
  if (!target) {
    return [];
  }
  const start = target.statement ?? target.operand;
  const scope = scopeAt?.(start) ?? EMPTY;
  const inCode = !scopeAt || scope.place === 'statement';
  const lineStart = before.lastIndexOf('\n', start - 1) + 1;
  const indentation = /^[ \t]*/.exec(before.slice(lineStart))![0];
  const contexts = (from: number): PostfixContext => ({
    language,
    // VS Code indents the lines of a snippet like the first one: theirs is removed.
    text: before.slice(from).replaceAll(`\n${indentation}`, '\n').replace(/[\\$}]/g, '\\$&'),
    compound: from !== target.operand,
    negated: before[from] === '!' && from + 1 === target.operand,
    scope,
  });
  return POSTFIX_TEMPLATES.flatMap((template) => {
    if (!template.languages.includes(language)) {
      return [];
    }
    if (template.on === 'statement' && (target.statement === undefined || !inCode)) {
      return [];
    }
    const from = template.on === 'statement' ? target.statement! : target.operand;
    const text = before.slice(from);
    const type = expressionType(text, scope);
    const isTypeName = /^\p{Lu}[\w$]*(<.*>)?$/u.test(text) && !type;
    if (template.name === 'new' ? !isTypeName : isTypeName || (type && template.type && !template.type(type))) {
      return [];
    }
    if (template.name === 'stream' && !type) {
      return [];
    }
    return [{ template, start: from, body: template.body(contexts(from)) }];
  });
}
