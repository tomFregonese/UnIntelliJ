import { Lexer, tokenize, Token } from '../indexing/lexer';

/**
 * IntelliJ's Move Statement Up / Down: the whole statement or member moves, over its neighbour, into
 * the block that comes next or out of the one it is in. Pure: works on the lines of the text.
 */
export interface MoveResult {
  /** Lines replaced, both included. */
  start: number;
  end: number;
  lines: string[];
  /** Where the first line that moved is now, and how much its indentation changed. */
  movedFrom: number;
  movedTo: number;
  indentDelta: number;
}

interface Unit {
  /** Lines covered, comments and annotations above included. */
  start: number;
  end: number;
  /** Bodies of an `if`, a loop, a `try`… that a statement can enter. */
  bodies: Block[];
  /** Every brace block inside: the bodies, callbacks, object literals… */
  inner: Block[];
}

interface Block {
  open: Token;
  close: Token;
  kind: 'code' | 'members' | 'other';
  /** Body of a method or class: a statement does not leave it. */
  closed: boolean;
  units: Unit[];
}

const COMPOUND = new Set(['if', 'for', 'while', 'do', 'try', 'synchronized', 'foreach', 'using', 'lock', 'else', 'catch', 'finally']);
const CONTINUES_BLOCK = new Set(['else', 'catch', 'finally']);
const TYPES = new Set(['class', 'interface', 'enum', 'record', 'struct', 'namespace']);
const ARROWS = new Set(['=>', '->']);
const OPEN: Record<string, string> = { '(': ')', '[': ']', '{': '}' };

export function moveStatement(text: string, first: number, last: number, direction: 'up' | 'down', lexer: Lexer): MoveResult | undefined {
  const lines = text.split('\n');
  const tokens = tokenize(text, lexer);
  const root = new Parser(tokens, lines, lexer).root();
  if (!root) {
    return undefined;
  }
  const place = locate(root, first, last);
  if (!place) {
    return undefined;
  }
  const { parents, block, from, to } = place;
  const start = block.units[from].start;
  const end = block.units[to].end;
  if (block.kind === 'other' || !ownLines(block, from, to, start, end)) {
    return undefined;
  }
  const neighbour = block.units[direction === 'down' ? to + 1 : from - 1];
  const indent = indentOf(lines[start]);

  /** Moves the lines over `[a, b]`, just before or after them. */
  const over = (a: number, b: number, newIndent: string): MoveResult => {
    const moved = lines.slice(start, end + 1).map((l) => (l.startsWith(indent) ? newIndent + l.slice(indent.length) : l));
    const others = lines.slice(a, b + 1);
    const size = end - start + 1;
    return direction === 'down'
      ? { start, end: b, lines: [...lines.slice(end + 1, a), ...others, ...moved], movedFrom: start, movedTo: b + 1 - size, indentDelta: newIndent.length - indent.length }
      : { start: a, end, lines: [...moved, ...others, ...lines.slice(b + 1, start)], movedFrom: start, movedTo: a, indentDelta: newIndent.length - indent.length };
  };

  if (neighbour) {
    const body = direction === 'down' ? neighbour.bodies[0] : neighbour.bodies.at(-1);
    if (body && !body.closed && block.kind === 'code' && body.open.line < body.close.line) {
      const inner = body.units[0] ? indentOf(lines[body.units[0].start]) : indentOf(lines[body.close.line]) + step(lines, root);
      return direction === 'down' ? over(neighbour.start, body.open.line, inner) : over(body.close.line, neighbour.end, inner);
    }
    // The two change places; the blank lines between them stay.
    const [a, b] = [neighbour.start, neighbour.end];
    const mine = lines.slice(start, end + 1);
    const theirs = lines.slice(a, b + 1);
    if (direction === 'down') {
      const gap = lines.slice(end + 1, a);
      return { start, end: b, lines: [...theirs, ...gap, ...mine], movedFrom: start, movedTo: start + theirs.length + gap.length, indentDelta: 0 };
    }
    return { start: a, end, lines: [...mine, ...lines.slice(b + 1, start), ...theirs], movedFrom: start, movedTo: a, indentDelta: 0 };
  }
  // Nothing left on this side: out of the block, or into the next one of the same `if … else`.
  const parent = parents.at(-1);
  if (!parent || block.closed || block.kind === 'members') {
    return undefined;
  }
  const owner = parent.units.find((u) => u.bodies.includes(block))!;
  const index = owner.bodies.indexOf(block);
  const next = owner.bodies[direction === 'down' ? index + 1 : index - 1];
  if (next) {
    return direction === 'down' ? over(block.close.line, next.open.line, indent) : over(next.close.line, block.open.line, indent);
  }
  const outer = indentOf(lines[owner.start]);
  return direction === 'down' ? over(block.close.line, owner.end, outer) : over(owner.start, block.open.line, outer);
}

const indentOf = (line: string): string => /^[ \t]*/.exec(line)![0];

/** One level of indentation, as found in the file. */
function step(lines: readonly string[], root: Block): string {
  const inner = root.units.flatMap((u) => u.bodies).find((b) => b.units.length > 0 && b.units[0].start > b.open.line);
  if (inner) {
    return indentOf(lines[inner.units[0].start]).slice(indentOf(lines[inner.close.line]).length) || '    ';
  }
  return lines.some((l) => l.startsWith('\t')) ? '\t' : /^( +)\S/m.exec(lines.join('\n'))?.[1] ?? '    ';
}

/** The innermost block whose statements cover the lines, and which ones. */
function locate(root: Block, first: number, last: number): { parents: Block[]; block: Block; from: number; to: number } | undefined {
  const parents: Block[] = [];
  let block = root;
  for (;;) {
    const from = block.units.findIndex((u) => u.end >= first);
    const to = block.units.map((u) => u.start <= last).lastIndexOf(true);
    if (from < 0 || to < from || block.units[from].start > first) {
      return undefined; // A blank line, or a line between two statements.
    }
    const inner = from === to ? block.units[from].inner.find((b) => b.open.line < first && b.close.line > last) : undefined;
    if (!inner) {
      return { parents, block, from, to };
    }
    parents.push(block);
    block = inner;
  }
}

/** The lines that move hold nothing else. */
function ownLines(block: Block, from: number, to: number, start: number, end: number): boolean {
  const before = block.units[from - 1];
  const after = block.units[to + 1];
  return (!before || before.end < start) && (!after || after.start > end) && block.open.line < start && block.close.line > end;
}

class Parser {
  private i = 0;

  constructor(
    private readonly tokens: readonly Token[],
    private readonly lines: readonly string[],
    private readonly lexer: Lexer,
  ) {}

  root(): Block | undefined {
    const edge = (line: number): Token => ({ k: 'p', t: '', line, col: 0, nl: true });
    const block: Block = { open: edge(-1), close: edge(this.lines.length), kind: 'code', closed: true, units: [] };
    while (this.i < this.tokens.length) {
      const before = this.i;
      const unit = this.unit(block, block.units.at(-1)?.end ?? -1);
      if (!unit || this.i === before) {
        return undefined; // Unbalanced code: moving lines is safer.
      }
      block.units.push(unit);
    }
    block.kind = this.lexer === 'ts' ? 'code' : 'members';
    return block;
  }

  private get token(): Token | undefined {
    return this.tokens[this.i];
  }

  /** One statement or member of `parent`; `previousEnd` is the last line before it. */
  private unit(parent: Block, previousEnd: number): Unit | undefined {
    const first = this.tokens[this.i];
    const from = this.i;
    const bodies: Block[] = [];
    const inner: Block[] = [];
    const compound = parent.kind === 'code' && COMPOUND.has(first.t);
    let header: string[] = [];
    let last = first;
    for (;;) {
      const token = this.token;
      if (!token || token.t === '}' || token.t === ')' || token.t === ']') {
        break; // The end of the block, without a semicolon.
      }
      if (this.i > from && this.endsBefore(token, last)) {
        break;
      }
      if (token.k === 'p' && token.t in OPEN) {
        if (token.t === '{') {
          const kind = this.bodyKind(header, last, compound, parent);
          const block = this.block(kind);
          if (!block) {
            return undefined;
          }
          inner.push(block);
          const isBody = kind.kind !== 'other' && !ARROWS.has(last.t);
          last = block.close;
          if (isBody) {
            bodies.push(block);
          }
          const next = this.token;
          if (isBody && !(compound && next && (CONTINUES_BLOCK.has(next.t) || (first.t === 'do' && next.t === 'while')))) {
            break;
          }
          if (compound) {
            header = [];
          }
          continue;
        }
        const close = this.skip(inner);
        if (!close) {
          return undefined;
        }
        last = close;
        continue;
      }
      header.push(token.t);
      last = token;
      this.i++;
      if (token.t === ';' && token.k === 'p') {
        // `if (a) b(); else c();`
        if (compound && this.token && CONTINUES_BLOCK.has(this.token.t)) {
          header = [];
          continue;
        }
        break;
      }
    }
    if (this.i === from) {
      return undefined;
    }
    return { start: this.leading(first.line, previousEnd), end: last.line, bodies, inner };
  }

  /** JavaScript ends a statement at a line break unless the code goes on. */
  private endsBefore(token: Token, last: Token): boolean {
    if (this.lexer !== 'ts' || !token.nl) {
      return false;
    }
    const doubled = ['+', '-'].includes(last.t) && this.tokens[this.i - 2]?.t === last.t && this.tokens[this.i - 2].col === last.col - 1; // `i++`
    if (last.k === 'p' && ![')', ']', '}'].includes(last.t) && !doubled) {
      return false;
    }
    if (last.t === ')' && token.t === '{') {
      return false;
    }
    if (token.k === 'p') {
      return ['@', '{', '!'].includes(token.t) || (token.t === '[' && last.t !== ')');
    }
    return !['instanceof', 'in', 'as', 'of', 'extends', 'implements'].includes(token.t) && !['return', 'throw', 'const', 'let', 'var', 'new', 'await', 'typeof', 'export', 'default', 'import', 'from', 'extends', 'implements', 'else', 'do', 'static', 'public', 'private', 'protected', 'async', 'abstract', 'readonly'].includes(last.t) && !this.afterDecoratorOrCondition(last);
  }

  /** `@Input()` and `if (x)` on their own line belong to what follows. */
  private afterDecoratorOrCondition(last: Token): boolean {
    let at = this.i - 1;
    if (last.t === ')') {
      let depth = 0;
      for (; at >= 0; at--) {
        depth += this.tokens[at].t === ')' ? 1 : this.tokens[at].t === '(' ? -1 : 0;
        if (depth === 0) {
          break;
        }
      }
      at--;
      if (['if', 'for', 'while'].includes(this.tokens[at]?.t)) {
        return true;
      }
    }
    while (this.tokens[at - 1]?.t === '.') {
      at -= 2;
    }
    return this.tokens[at - 1]?.t === '@';
  }

  private bodyKind(header: readonly string[], last: Token, compound: boolean, parent: Block): Pick<Block, 'kind' | 'closed'> {
    if (ARROWS.has(last.t)) {
      return { kind: 'code', closed: true };
    }
    if (compound) {
      return { kind: 'code', closed: false };
    }
    if (header.includes('switch') || ['=', ',', ':', '?', '<', '|', '&', 'return', 'extends', 'as', 'satisfies'].includes(last.t)) {
      return { kind: 'other', closed: true };
    }
    if (header.some((t, i) => TYPES.has(t) && header[i + 1] !== undefined && header[i - 1] !== '.') && !header.includes('=') && !header.includes('new')) {
      return header.includes('enum') ? { kind: 'other', closed: true } : { kind: 'members', closed: true };
    }
    if (header.length === 0 && parent.kind === 'code') {
      return { kind: 'code', closed: false }; // A bare block.
    }
    if (header.includes('=') || header.includes('new') || header.includes('import') || header.includes('from') || header[0] === 'export' && header.length === 1) {
      return { kind: 'other', closed: true };
    }
    return parent.kind === 'members' || header.includes('function') ? { kind: 'code', closed: true } : { kind: 'other', closed: true };
  }

  /** Reads `{ … }`. */
  private block({ kind, closed }: Pick<Block, 'kind' | 'closed'>): Block | undefined {
    const open = this.tokens[this.i];
    if (kind === 'other') {
      const inner: Block[] = [];
      const close = this.skip(inner);
      // Its lines are not statements, but the callbacks inside hold some.
      return close && { open, close, kind, closed, units: [{ start: open.line, end: close.line, bodies: [], inner }] };
    }
    this.i++;
    const block: Block = { open, close: open, kind, closed, units: [] };
    while (this.token && this.token.t !== '}') {
      const before = this.i;
      const unit = this.unit(block, block.units.at(-1)?.end ?? open.line);
      if (!unit || this.i === before) {
        return undefined;
      }
      block.units.push(unit);
    }
    if (!this.token) {
      return undefined;
    }
    block.close = this.token;
    this.i++;
    return block;
  }

  /** Skips a bracketed group, collecting the blocks inside; gives its closing token. */
  private skip(inner: Block[]): Token | undefined {
    const stack = [OPEN[this.tokens[this.i].t]];
    this.i++;
    while (this.token) {
      const token = this.token;
      if (token.k === 'p' && token.t === '{') {
        const block = this.block({ kind: ARROWS.has(this.tokens[this.i - 1].t) ? 'code' : 'other', closed: true });
        if (!block) {
          return undefined;
        }
        inner.push(block);
        continue;
      }
      if (token.k === 'p' && token.t in OPEN) {
        stack.push(OPEN[token.t]);
      } else if (token.k === 'p' && token.t === stack.at(-1)) {
        stack.pop();
        if (stack.length === 0) {
          this.i++;
          return token;
        }
      } else if (token.k === 'p' && [')', ']', '}'].includes(token.t)) {
        return undefined;
      }
      this.i++;
    }
    return undefined;
  }

  /** Comments right above, without a blank line, move along. */
  private leading(line: number, previousEnd: number): number {
    let start = line;
    while (start - 1 > previousEnd && this.lines[start - 1].trim() !== '') {
      start--;
    }
    return start;
  }
}
