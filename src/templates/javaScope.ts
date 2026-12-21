import { tokenize, Token } from '../indexing/lexer';

/** What can be written at the caret, as IntelliJ's live template contexts. */
export type JavaPlace = 'declaration' | 'statement' | 'expression' | 'none';

export interface JavaVariable {
  name: string;
  /** Type as written: `List<User>`, `int[]`, `var`. */
  type: string;
}

export interface JavaScope {
  place: JavaPlace;
  /** Right after the closing brace of an `if` or `else if`. */
  afterIf: boolean;
  /** Where a method reference such as `System.out::println` fits: an argument. */
  argument: boolean;
  className?: string;
  methodName?: string;
  /** Parameters of the method around the caret. */
  parameters: JavaVariable[];
  /** Variables visible at the caret, the closest one first. */
  variables: JavaVariable[];
}

interface Block {
  kind: 'class' | 'code' | 'data' | 'paren';
  name?: string;
  method?: { name: string; parameters: JavaVariable[] };
  /** Opened by `if (…)`. */
  isIf?: boolean;
  /** Index of the token that opens it. */
  open: number;
  variables: JavaVariable[];
}

const CARET = 'zCaretz';
const TYPE_KEYWORDS = new Set(['class', 'interface', 'enum', 'record']);
/** Words that come before a name without being its type. */
const NOT_TYPES = new Set(['return', 'new', 'throw', 'else', 'case', 'package', 'import', 'instanceof', 'assert', 'yield', 'do', 'final', 'static', 'public', 'private', 'protected', 'extends', 'implements', 'super', 'this', 'throws', 'goto', 'break', 'continue', ...TYPE_KEYWORDS]);
const NOT_METHODS = new Set(['if', 'for', 'while', 'switch', 'catch', 'try', 'synchronized']);

/** Reads the code before the caret; `before` stops where the word being typed starts. */
export function javaScope(before: string): JavaScope {
  const tokens = tokenize(`${before}${CARET}`, 'java');
  const none: JavaScope = { place: 'none', afterIf: false, argument: false, parameters: [], variables: [] };
  if (tokens.at(-1)?.t !== CARET) {
    return none; // In a comment or a string.
  }
  tokens.pop();
  const stack: Block[] = [];
  let pending: JavaVariable[] = [];
  let closedIf = false;
  let start = 0; // First token of the current statement or declaration.
  tokens.forEach((token, i) => {
    closedIf = false;
    if (token.k === 'p') {
      if (token.t === '{') {
        const block = openBlock(tokens, start, i, stack.at(-1));
        stack.push({ ...block, open: i, variables: pending });
        if (block.method) {
          block.method.parameters.push(...pending);
        }
        pending = [];
        start = i + 1;
      } else if (token.t === '(') {
        stack.push({ kind: 'paren', open: i, variables: [] });
      } else if (token.t === ')') {
        if (stack.at(-1)?.kind === 'paren') {
          pending.push(...stack.pop()!.variables);
        }
      } else if (token.t === '}') {
        while (stack.at(-1)?.kind === 'paren') {
          stack.pop();
        }
        closedIf = stack.pop()?.isIf ?? false;
        pending = [];
        start = i + 1;
      } else if (token.t === ';' && stack.at(-1)?.kind !== 'paren') {
        pending = [];
        start = i + 1;
      }
    } else if (token.k === 'id') {
      const type = declaredType(tokens, i);
      if (type) {
        stack.at(-1)?.variables.push({ name: token.t, type });
      }
    }
  });

  const block = stack.at(-1);
  const previous = tokens.at(-1);
  const classIndex = stack.map((b) => b.kind).lastIndexOf('class');
  const method = stack.slice(classIndex + 1).filter((b) => b.method).at(-1)?.method;
  return {
    place: placeAfter(tokens, block, previous),
    afterIf: closedIf,
    argument: block?.kind === 'paren' && (previous?.t === '(' || previous?.t === ',') && !NOT_METHODS.has(tokens[block.open - 1]?.t),
    className: stack[classIndex]?.name,
    methodName: method?.name,
    parameters: method?.parameters ?? [],
    variables: [...stack.flatMap((b) => b.variables), ...pending].reverse(),
  };
}

function placeAfter(tokens: readonly Token[], block: Block | undefined, previous: Token | undefined): JavaPlace {
  if (!block || !previous) {
    return 'none';
  }
  const starts = previous.k === 'p' && ['{', '}', ';'].includes(previous.t);
  if (block.kind === 'class') {
    return starts ? 'declaration' : 'none';
  }
  if (block.kind === 'code') {
    if (starts || previous.t === 'else' || previous.t === 'do' || previous.t === '->' || (previous.t === ')' && closesControl(tokens)) || (previous.t === ':' && isCaseLabel(tokens))) {
      return 'statement';
    }
  }
  if (previous.k === 'p' && !['.', '::', ')', ']', '}', ';', '>', '@'].includes(previous.t)) {
    return 'expression';
  }
  return previous.t === 'return' ? 'expression' : 'none';
}

/** `if (…)`, `while (…)`, `for (…)` just before the caret: one statement follows. */
function closesControl(tokens: readonly Token[]): boolean {
  const open = matching(tokens, tokens.length - 1, '(', ')');
  return ['if', 'while', 'for'].includes(tokens[open - 1]?.t);
}

function isCaseLabel(tokens: readonly Token[]): boolean {
  for (let i = tokens.length - 2; i >= 0 && !['{', '}', ';', '?'].includes(tokens[i].t); i--) {
    if (tokens[i].t === 'case' || tokens[i].t === 'default') {
      return true;
    }
  }
  return false;
}

/** Index of the opening token matching the closing one at `close`, or -1. */
function matching(tokens: readonly Token[], close: number, open: string, shut: string): number {
  let depth = 0;
  for (let i = close; i >= 0; i--) {
    if (tokens[i].k === 'p' && tokens[i].t === shut) {
      depth++;
    } else if (tokens[i].k === 'p' && tokens[i].t === open && --depth === 0) {
      return i;
    }
  }
  return -1;
}

function openBlock(tokens: readonly Token[], start: number, brace: number, parent: Block | undefined): Omit<Block, 'open' | 'variables'> {
  const previous = tokens[brace - 1];
  for (let i = start; i < brace; i++) {
    // `record` is also a valid name: only a declaration has a name right after it.
    if (TYPE_KEYWORDS.has(tokens[i].t) && tokens[i + 1]?.k === 'id' && tokens[i - 1]?.t !== '.') {
      return { kind: 'class', name: tokens[i + 1].t };
    }
  }
  if (previous?.t === ')') {
    const open = matching(tokens, brace - 1, '(', ')');
    if (isNew(tokens, open)) {
      return { kind: 'class' };
    }
    const name = tokens[open - 1];
    if (parent?.kind === 'class' && name?.k === 'id') {
      return { kind: 'code', method: { name: name.t, parameters: [] } };
    }
    return { kind: 'code', isIf: name?.t === 'if' };
  }
  if (previous?.t === ']' || previous?.t === '=' || previous?.t === ',' || previous?.t === '(' || (previous?.t === '{' && parent?.kind === 'data')) {
    return { kind: 'data' };
  }
  if (parent?.kind === 'class') {
    // `void run() throws IOException {`
    for (let i = start; i < brace; i++) {
      if (tokens[i].t === 'throws') {
        const open = matching(tokens, i - 1, '(', ')');
        return { kind: 'code', method: { name: tokens[open - 1]?.t ?? '', parameters: [] } };
      }
    }
  }
  return { kind: 'code' };
}

/** `new Comparator<User>(`: what follows the parentheses is the body of an anonymous class. */
function isNew(tokens: readonly Token[], open: number): boolean {
  let i = open - 1;
  if (tokens[i]?.t === '>') {
    i = matching(tokens, i, '<', '>') - 1;
  }
  while (tokens[i]?.k === 'id' && tokens[i - 1]?.t === '.') {
    i -= 2;
  }
  return tokens[i]?.k === 'id' && tokens[i - 1]?.t === 'new';
}

/** The type written before the name at `i` when the two declare a variable. */
function declaredType(tokens: readonly Token[], i: number): string | undefined {
  const next = tokens[i + 1]?.t;
  if (next !== undefined && !['=', ';', ',', ')', ':'].includes(next)) {
    return undefined;
  }
  let at = i - 1;
  let suffix = '';
  if (tokens[at]?.t === '...') {
    suffix = '[]';
    at--;
  }
  while (tokens[at]?.t === ']' && tokens[at - 1]?.t === '[') {
    suffix += '[]';
    at -= 2;
  }
  let generics = '';
  if (tokens[at]?.t === '>') {
    const open = matching(tokens, at, '<', '>');
    const inside = tokens.slice(open, at + 1);
    if (open < 0 || !inside.every((t) => t.k === 'id' || ['<', '>', ',', '.', '?', '&', '[', ']'].includes(t.t))) {
      return undefined;
    }
    generics = inside.map((t) => (t.t === ',' ? ', ' : t.t === 'extends' || t.t === 'super' ? ` ${t.t} ` : t.t)).join('');
    at = open - 1;
  }
  const name = tokens[at];
  if (name?.k !== 'id' || NOT_TYPES.has(name.t)) {
    return undefined;
  }
  let type = name.t;
  while (tokens[at - 1]?.t === '.' && tokens[at - 2]?.k === 'id') {
    type = `${tokens[at - 2].t}.${type}`;
    at -= 2;
  }
  return `${type}${generics}${suffix}`;
}
