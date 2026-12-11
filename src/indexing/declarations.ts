/**
 * Declarations of brace languages (Java, Kotlin, TypeScript/JavaScript, C#, Go, Swift), found
 * without a full parser, like IntelliJ's stub indexes: types, their members, and top-level
 * functions and variables. Function bodies and initializers are skipped.
 *
 * Pure: no `vscode` import (runs in the indexing worker).
 *
 * How it works: tokens are grouped into statements per scope (file, namespace, type, enum, code).
 * Parentheses and brackets become one group token. At a `{`, `;`, `,` (enums) or a line break
 * (languages without semicolons), the statement is analysed by the language's rules, which emit
 * symbols and say what the `{` opens.
 */

import { Lexer, Token, tokenize } from './lexer';
import { IndexedSymbol, SK } from './symbols';

/** A token, a `(`/`[` group (with its inner tokens) or a `{}` already skipped. */
interface Tok {
  k: Token['k'] | 'g';
  t: string;
  line: number;
  col: number;
  nl: boolean;
  inner?: Token[];
}

type ScopeKind = 'file' | 'ns' | 'type' | 'enum' | 'code';

interface Scope {
  kind: ScopeKind;
  /** Language detail: 'interface', 'go-struct', 'go-interface', 'swift-enum'. */
  flavor?: string;
  /** Type path (`Outer.Inner`) of a type or enum, namespace name of a namespace. */
  name?: string;
  stmt: Tok[];
  /** The statement's symbols were emitted at its `{`: not analysed again. */
  consumed: boolean;
  /** Nested braces of a code scope. */
  depth: number;
  /** Code scope: the brace belonged to an initializer, and the parent statement goes on after it. */
  inExpression: boolean;
  /** Java and Kotlin enums: still in the constant list (before the `;`); TypeScript, C#: always. */
  constants: boolean;
}

/** What a `{` opens, decided by the language rules. */
interface Open {
  kind: Exclude<ScopeKind, 'file'>;
  flavor?: string;
  name?: string;
}

type End = 'brace' | 'semi' | 'comma' | 'nl' | 'close' | 'eof';

interface Rules {
  lexer: Lexer;
  /** Statements end at line breaks (no semicolons needed). */
  asi: boolean;
  /** Tokens starting an initializer or expression body at statement level. */
  expressionMarkers: ReadonlySet<string>;
  /** Words that continue the previous line (`extends` on its own line). */
  continuationWords: ReadonlySet<string>;
  /** Language has generics in angle brackets (their `{` and `=` are not statement level). */
  angles: boolean;
  analyze(p: DeclParser, scope: Scope, stmt: Tok[], end: End): Open | undefined;
}

/** Punctuation starting a line that continues the previous one. */
const CONTINUATION = new Set(['.', '?.', '?', ':', '=', '=>', '->', '&&', '||', '|', '&', '+', '-', '*', '/', '%', '{', '<', '>', ',', '::', '..', '?:', '!']);
/** Punctuation that can end a statement (`List<T>`, `Int?`, `x!!`). */
const CAN_END = new Set(['>', '?', '!']);

export class DeclParser {
  readonly symbols: IndexedSymbol[] = [];
  /** Package (Java, Kotlin, Go) or file-scoped namespace (C#). */
  pkg: string | undefined;
  private readonly scopes: Scope[] = [newScope('file')];
  private readonly seen = new Set<string>();

  constructor(private readonly rules: Rules) {}

  run(tokens: readonly Token[]): IndexedSymbol[] {
    let i = 0;
    while (i < tokens.length) {
      const tok = tokens[i];
      const scope = this.top;
      if (scope.kind === 'code') {
        if (tok.k === 'p' && tok.t === '{') {
          scope.depth++;
        } else if (tok.k === 'p' && tok.t === '}') {
          if (scope.depth === 0) {
            this.closeCode();
          } else {
            scope.depth--;
          }
        }
        i++;
        continue;
      }
      if (this.rules.asi && tok.nl && scope.stmt.length > 0 && this.endsAtNewline(scope.stmt, tok)) {
        this.finish(scope, 'nl');
      }
      if (tok.k === 'p') {
        switch (tok.t) {
          case '(':
          case '[': {
            const [group, next] = collectGroup(tokens, i);
            scope.stmt.push(group);
            i = next;
            continue;
          }
          case '{':
            this.openBrace(scope);
            i++;
            continue;
          case '}':
            this.closeScope();
            i++;
            continue;
          case ';':
            this.finish(scope, 'semi');
            if (scope.kind === 'enum' && this.rules.lexer !== 'ts' && this.rules.lexer !== 'csharp') {
              scope.constants = false;
            }
            i++;
            continue;
          case ',':
            if ((scope.kind === 'enum' && scope.constants) || scope.flavor === 'comma-fields') {
              this.finish(scope, 'comma');
              i++;
              continue;
            }
            break;
        }
      }
      scope.stmt.push(tok);
      i++;
    }
    for (let s = this.scopes.length - 1; s >= 0; s--) {
      if (this.scopes[s].kind !== 'code') {
        this.finish(this.scopes[s], 'eof');
      }
    }
    return this.symbols;
  }

  private get top(): Scope {
    return this.scopes[this.scopes.length - 1];
  }

  /** The enclosing type or enum (members' container), if any. */
  get typeScope(): Scope | undefined {
    const top = this.top;
    return top.kind === 'type' || top.kind === 'enum' ? top : undefined;
  }

  /** Container of a top-level declaration: namespaces and package. */
  topContainer(): string | undefined {
    const names = this.scopes.filter((s) => s.kind === 'ns' && s.name).map((s) => s.name!);
    const all = this.pkg ? [this.pkg, ...names] : names;
    return all.length > 0 ? all.join('.') : undefined;
  }

  /** Path of a type declared in the current scope (`Outer.Inner` when nested). */
  childType(name: string): string {
    const type = this.typeScope;
    return type?.name ? `${type.name}.${name}` : name;
  }

  /** Container of a type declared here: the enclosing type, or namespaces and package. */
  typeContainer(): string | undefined {
    return this.typeScope?.name ?? this.topContainer();
  }

  emit(tok: Tok | undefined, kind: number, container: string | undefined, name = tok?.t): void {
    if (!tok || !name) {
      return;
    }
    const key = `${container ?? ''}|${name}|${kind}`;
    if (this.seen.has(key)) {
      return;
    }
    this.seen.add(key);
    this.symbols.push(container ? { name, kind, line: tok.line, character: tok.col, container } : { name, kind, line: tok.line, character: tok.col });
  }

  private endsAtNewline(stmt: Tok[], next: Token): boolean {
    const last = stmt[stmt.length - 1];
    const lastEnds = last.k === 'p' ? CAN_END.has(last.t) : !(last.k === 'id' && this.rules.continuationWords.has(last.t));
    if (!lastEnds) {
      return false;
    }
    if ((next.k === 'p' && CONTINUATION.has(next.t)) || (next.k === 'id' && this.rules.continuationWords.has(next.t))) {
      return false;
    }
    return !decoratorsOnly(stmt);
  }

  private openBrace(scope: Scope): void {
    const stmt = scope.stmt;
    const head = this.head(stmt);
    if (scope.consumed || head.length < stmt.length || !this.anglesClosed(head)) {
      // An initializer (`= {`, `= () => {`, anonymous class) or a type literal inside generics.
      this.scopes.push({ ...newScope('code'), inExpression: true });
      return;
    }
    const open = this.rules.analyze(this, scope, stmt, 'brace');
    scope.consumed = true;
    if (!open || open.kind === 'code') {
      this.scopes.push(newScope('code'));
    } else {
      this.scopes.push({ ...newScope(open.kind), flavor: open.flavor, name: open.name, constants: open.kind === 'enum' });
    }
  }

  private closeCode(): void {
    const code = this.scopes.pop()!;
    const parent = this.top;
    if (code.inExpression) {
      parent.stmt.push({ k: 'g', t: '{}', line: 0, col: 0, nl: false });
    } else {
      parent.stmt = [];
      parent.consumed = false;
    }
  }

  private closeScope(): void {
    const scope = this.top;
    this.finish(scope, 'close');
    if (scope.kind === 'file') {
      return; // A stray brace.
    }
    this.scopes.pop();
    const parent = this.top;
    parent.stmt = [];
    parent.consumed = false;
  }

  private finish(scope: Scope, end: End): void {
    if (!scope.consumed && scope.stmt.length > 0) {
      this.rules.analyze(this, scope, scope.stmt, end);
    }
    scope.stmt = [];
    scope.consumed = false;
  }

  /** The statement before its initializer marker (`=`), angle brackets considered. */
  head(stmt: Tok[]): Tok[] {
    let angles = 0;
    for (let i = 0; i < stmt.length; i++) {
      const t = stmt[i];
      if (this.rules.angles && t.k === 'p') {
        if (t.t === '<') {
          angles++;
        } else if (t.t === '>' && angles > 0) {
          angles--;
        }
      }
      if (angles === 0 && (t.k === 'p' || t.k === 'id') && this.rules.expressionMarkers.has(t.t)) {
        return stmt.slice(0, i);
      }
    }
    return stmt;
  }

  private anglesClosed(head: Tok[]): boolean {
    if (!this.rules.angles) {
      return true;
    }
    let angles = 0;
    for (const t of head) {
      if (t.k === 'p' && t.t === '<') {
        angles++;
      } else if (t.k === 'p' && t.t === '>' && angles > 0) {
        angles--;
      }
    }
    return angles === 0;
  }
}

function newScope(kind: ScopeKind): Scope {
  return { kind, stmt: [], consumed: false, depth: 0, inExpression: false, constants: false };
}

/**
 * The `(`/`[` group starting at `start` (its tokens kept inside), and the index after it. A `}`
 * closing a brace opened before the group ends it: broken code does not swallow the file.
 */
function collectGroup(tokens: readonly Token[], start: number): [Tok, number] {
  const open = tokens[start];
  const stack: string[] = [];
  let i = start + 1;
  for (; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.k !== 'p') {
      continue;
    }
    if (t.t === '(' || t.t === '[' || t.t === '{') {
      stack.push(t.t);
    } else if (t.t === ')' || t.t === ']' || t.t === '}') {
      if (stack.length === 0) {
        if (t.t === '}') {
          break; // Not ours: leave it to close its scope.
        }
        i++;
        break;
      }
      stack.pop();
    }
  }
  const end = i > tokens.length ? tokens.length : i;
  const closed = tokens[end - 1]?.t === ')' || tokens[end - 1]?.t === ']';
  return [{ k: 'g', t: open.t, line: open.line, col: open.col, nl: open.nl, inner: tokens.slice(start + 1, closed ? end - 1 : end) }, end];
}

// ---------------------------------------------------------------------------------------------
// Helpers for the language rules.

function is(stmt: Tok[], i: number, word: string): boolean {
  const t = stmt[i];
  return t !== undefined && (t.k === 'id' || t.k === 'p') && t.t === word;
}

function isId(t: Tok | undefined): t is Tok {
  return t !== undefined && t.k === 'id';
}

function isGroup(t: Tok | undefined, open: '(' | '['): boolean {
  return t !== undefined && t.k === 'g' && t.t === open;
}

/** Only annotations or decorators (`@Input()` alone on its line: it applies to the next line). */
function decoratorsOnly(stmt: Tok[]): boolean {
  const end = skipDecorators(stmt, 0);
  return end > 0 && end === stmt.length;
}

/**
 * Skips annotations and decorators: `@Name`, `@a.b.Name(…)`, `@field:Json(…)` (not Java's
 * `@interface`); C# attributes `[…]` at the start; Swift `@objc`.
 */
function skipDecorators(stmt: Tok[], start: number, csharp = false): number {
  let i = start;
  for (;;) {
    if (csharp && isGroup(stmt[i], '[')) {
      i++;
      continue;
    }
    if (!is(stmt, i, '@') || !isId(stmt[i + 1]) || stmt[i + 1].t === 'interface') {
      return i;
    }
    i += 2;
    while ((is(stmt, i, '.') || is(stmt, i, ':')) && isId(stmt[i + 1])) {
      i += 2;
    }
    if (isGroup(stmt[i], '(') && !stmt[i].nl) {
      i++;
    }
  }
}

/** Skips modifiers (each only when a name-like token follows: a field may be called `readonly`). */
function skipModifiers(stmt: Tok[], start: number, modifiers: ReadonlySet<string>, seen?: Set<string>, language?: 'csharp' | 'swift'): number {
  let i = start;
  for (;;) {
    i = skipDecorators(stmt, i, language === 'csharp');
    const t = stmt[i];
    const next = stmt[i + 1];
    // Swift `private(set) var`: the group belongs to the modifier.
    const setter = language === 'swift' && isGroup(next, '(') && isId(stmt[i + 2]);
    // C# tuples: `static (int A, int B) Find(`.
    const tuple = language === 'csharp' && isGroup(next, '(');
    if (!isId(t) || !modifiers.has(t.t) || !next || !(next.k === 'id' || next.k === 's' || is(stmt, i + 1, '#') || is(stmt, i + 1, '*') || is(stmt, i + 1, '@') || isGroup(next, '[') || setter || tuple || (is(stmt, i + 1, '<') && t.t !== 'get' && t.t !== 'set'))) {
      return i;
    }
    seen?.add(t.t);
    i += setter ? 2 : 1;
  }
}

/** `a.b.c` from `start`, and the index after it. */
function dotted(stmt: Tok[], start: number): [string, number] {
  const parts: string[] = [];
  let i = start;
  while (isId(stmt[i])) {
    parts.push(stmt[i].t);
    i++;
    if (!is(stmt, i, '.') || !isId(stmt[i + 1])) {
      break;
    }
    i++;
  }
  return [parts.join('.'), i];
}

/** Index after a `<…>` starting at `i` (or `i` when there is none). */
function skipAngles(stmt: Tok[], i: number): number {
  if (!is(stmt, i, '<')) {
    return i;
  }
  let depth = 0;
  for (let j = i; j < stmt.length; j++) {
    if (is(stmt, j, '<')) {
      depth++;
    } else if (is(stmt, j, '>')) {
      depth--;
      if (depth === 0) {
        return j + 1;
      }
    }
  }
  return stmt.length;
}

/** The identifier before index `g` (a `(` group), skipping generic arguments `name<T>(`; -1 if none. */
function nameBefore(stmt: Tok[], g: number): number {
  let j = g - 1;
  if (is(stmt, j, '>')) {
    let depth = 0;
    for (; j >= 0; j--) {
      if (is(stmt, j, '>')) {
        depth++;
      } else if (is(stmt, j, '<')) {
        depth--;
        if (depth === 0) {
          j--;
          break;
        }
      }
    }
  }
  return isId(stmt[j]) ? j : -1;
}

function firstGroup(stmt: Tok[], from = 0): number {
  for (let i = from; i < stmt.length; i++) {
    if (isGroup(stmt[i], '(')) {
      return i;
    }
  }
  return -1;
}

/** The parameter list: the first `(` group after a name (`Task<(int, string)> Run(` skips the tuple). */
function methodGroup(head: Tok[]): number {
  for (let g = firstGroup(head); g >= 0; g = firstGroup(head, g + 1)) {
    if (nameBefore(head, g) >= 0) {
      return g;
    }
  }
  return -1;
}

/** Parts of `stmt` between commas outside angle brackets. */
function splitCommas(stmt: Tok[]): Tok[][] {
  const parts: Tok[][] = [[]];
  let angles = 0;
  for (const t of stmt) {
    if (t.k === 'p' && t.t === '<') {
      angles++;
    } else if (t.k === 'p' && t.t === '>' && angles > 0) {
      angles--;
    } else if (t.k === 'p' && t.t === ',' && angles === 0) {
      parts.push([]);
      continue;
    }
    parts[parts.length - 1].push(t);
  }
  return parts;
}

/** Groups' inner tokens as statements: split at line breaks and `;` outside brackets (Go `const (…)`). */
function innerLines(tokens: readonly Token[]): Tok[][] {
  const lines: Tok[][] = [];
  let depth = 0;
  for (const t of tokens) {
    if (depth === 0 && (t.nl || lines.length === 0) && !(t.k === 'p' && t.t === ';')) {
      lines.push([]);
    }
    if (t.k === 'p') {
      if (t.t === '(' || t.t === '[' || t.t === '{') {
        depth++;
      } else if (t.t === ')' || t.t === ']' || t.t === '}') {
        depth--;
      } else if (t.t === ';' && depth === 0) {
        lines.push([]);
        continue;
      }
    }
    if (depth === 0 || (t.k === 'p' && (t.t === '(' || t.t === '[' || t.t === '{'))) {
      lines[lines.length - 1]?.push(t);
    }
  }
  return lines.filter((l) => l.length > 0);
}

/** Field-like declarators: `Type a = 1, b;` → a, b (needs a type before the first name). */
function declaratorNames(stmt: Tok[], markers: ReadonlySet<string>): Tok[] {
  const names: Tok[] = [];
  splitCommas(stmt).forEach((part, index) => {
    const end = part.findIndex((t) => (t.k === 'p' || t.k === 'id') && markers.has(t.t));
    const before = end < 0 ? part : part.slice(0, end);
    let last = -1;
    for (let i = before.length - 1; i >= 0; i--) {
      if (isId(before[i])) {
        last = i;
        break;
      }
      if (!isGroup(before[i], '[')) {
        break;
      }
    }
    if (last >= 0 && (index > 0 || last > 0)) {
      names.push(before[last]);
    }
  });
  return names;
}

function simpleName(path: string | undefined): string | undefined {
  return path?.slice(path.lastIndexOf('.') + 1);
}

/** Statement keywords followed by `(`: never a method name (Java, C#). */
const JAVA_NOT_NAMES = new Set(['if', 'for', 'while', 'switch', 'catch', 'return', 'new', 'else', 'do', 'try', 'synchronized', 'super', 'this', 'throw', 'assert']);
const CSHARP_NOT_NAMES = new Set([...JAVA_NOT_NAMES, 'using', 'lock', 'fixed', 'foreach', 'nameof', 'typeof', 'sizeof', 'when', 'default', 'checked', 'unchecked']);

// ---------------------------------------------------------------------------------------------
// Java and C#.

const JAVA_MODIFIERS = new Set(['public', 'private', 'protected', 'static', 'final', 'abstract', 'native', 'synchronized', 'transient', 'volatile', 'strictfp', 'default', 'sealed']);
const JAVA_TYPES = new Map<string, number>([['class', SK.Class], ['interface', SK.Interface], ['enum', SK.Enum], ['record', SK.Class]]);

function java(p: DeclParser, scope: Scope, stmt: Tok[], end: End): Open | undefined {
  let i = skipDecorators(stmt, 0);
  if (scope.kind === 'file') {
    if (is(stmt, i, 'package')) {
      p.pkg = dotted(stmt, i + 1)[0];
      return undefined;
    }
    if (is(stmt, i, 'import')) {
      return undefined;
    }
  }
  if (scope.kind === 'enum' && scope.constants) {
    if (isId(stmt[i]) && (stmt.length === i + 1 || isGroup(stmt[i + 1], '(') || end === 'brace')) {
      p.emit(stmt[i], SK.EnumMember, scope.name);
    }
    return undefined;
  }
  const mods = new Set<string>();
  i = skipModifiers(stmt, i, JAVA_MODIFIERS, mods);
  while (is(stmt, i, 'non') && is(stmt, i + 1, '-') && is(stmt, i + 2, 'sealed')) {
    i = skipModifiers(stmt, i + 3, JAVA_MODIFIERS, mods);
  }
  const annotationType = is(stmt, i, '@') && is(stmt, i + 1, 'interface');
  const keyword = annotationType ? 'interface' : isId(stmt[i]) && JAVA_TYPES.has(stmt[i].t) ? stmt[i].t : undefined;
  if (keyword) {
    const nameAt = i + (annotationType ? 2 : 1);
    const name = stmt[nameAt];
    if (!isId(name)) {
      return undefined;
    }
    p.emit(name, JAVA_TYPES.get(keyword)!, p.typeContainer());
    const path = p.childType(name.t);
    if (keyword === 'record') {
      const components = stmt[skipAngles(stmt, nameAt + 1)];
      if (isGroup(components, '(')) {
        for (const part of splitCommas(components.inner ?? [])) {
          const last = [...part].reverse().find(isId);
          if (last && part.length > 1) {
            p.emit(last, SK.Field, path);
          }
        }
      }
    }
    return { kind: keyword === 'enum' ? 'enum' : 'type', name: path, flavor: keyword === 'interface' ? 'interface' : undefined };
  }
  if (!p.typeScope) {
    return undefined;
  }
  const head = p.head(stmt).slice(i);
  const g = methodGroup(head);
  if (g >= 0) {
    const n = nameBefore(head, g);
    if (JAVA_NOT_NAMES.has(head[n].t)) {
      return undefined;
    }
    const ctor = head[n].t === simpleName(scope.name) && skipAngles(head, 0) === n;
    if (!ctor && n === 0) {
      return undefined; // No return type: a call, not a declaration.
    }
    p.emit(head[n], ctor ? SK.Constructor : SK.Method, scope.name);
    return undefined;
  }
  if (end === 'brace') {
    return undefined; // Initializer block.
  }
  const constant = (mods.has('static') && mods.has('final')) || scope.flavor === 'interface';
  for (const name of declaratorNames(stmt.slice(i), JAVA_MARKERS)) {
    p.emit(name, constant ? SK.Constant : SK.Field, scope.name);
  }
  return undefined;
}

const JAVA_MARKERS = new Set(['=']);
const CSHARP_MARKERS = new Set(['=', '=>']);
const CSHARP_MODIFIERS = new Set(['public', 'private', 'protected', 'internal', 'static', 'readonly', 'const', 'volatile', 'virtual', 'override', 'abstract', 'sealed', 'extern', 'unsafe', 'new', 'async', 'partial', 'required', 'file', 'event', 'ref', 'fixed', 'implicit', 'explicit']);
const CSHARP_TYPES = new Map<string, number>([['class', SK.Class], ['struct', SK.Struct], ['interface', SK.Interface], ['enum', SK.Enum], ['record', SK.Class]]);

function csharp(p: DeclParser, scope: Scope, stmt: Tok[], end: End): Open | undefined {
  let i = skipDecorators(stmt, 0, true);
  if (scope.kind === 'file' || scope.kind === 'ns') {
    if (is(stmt, i, 'using') || is(stmt, i, 'global') || is(stmt, i, 'extern')) {
      return undefined;
    }
    if (is(stmt, i, 'namespace')) {
      const [name] = dotted(stmt, i + 1);
      if (end === 'brace') {
        return { kind: 'ns', name };
      }
      p.pkg = name;
      return undefined;
    }
  }
  if (scope.kind === 'enum') {
    if (isId(stmt[i])) {
      p.emit(stmt[i], SK.EnumMember, scope.name);
    }
    return undefined;
  }
  const mods = new Set<string>();
  i = skipModifiers(stmt, i, CSHARP_MODIFIERS, mods, 'csharp');
  let keyword = isId(stmt[i]) && CSHARP_TYPES.has(stmt[i].t) ? stmt[i].t : undefined;
  let nameAt = i + 1;
  if (keyword === 'record' && (is(stmt, i + 1, 'struct') || is(stmt, i + 1, 'class'))) {
    keyword = stmt[i + 1].t === 'struct' ? 'struct' : 'record';
    nameAt++;
  }
  if (keyword) {
    const name = stmt[nameAt];
    if (!isId(name)) {
      return undefined;
    }
    p.emit(name, CSHARP_TYPES.get(keyword)!, p.typeContainer());
    return { kind: keyword === 'enum' ? 'enum' : 'type', name: p.childType(name.t), flavor: keyword === 'interface' ? 'interface' : undefined };
  }
  if (!p.typeScope || is(stmt, i, 'delegate')) {
    return undefined;
  }
  const head = p.head(stmt).slice(i);
  if (head.some((t) => t.k === 'id' && (t.t === 'operator' || t.t === 'this'))) {
    return undefined; // Operators, indexers.
  }
  const g = methodGroup(head);
  if (g >= 0) {
    const n = nameBefore(head, g);
    if (CSHARP_NOT_NAMES.has(head[n].t)) {
      return undefined;
    }
    const ctor = head[n].t === simpleName(scope.name) && n === 0;
    if (!ctor && n === 0) {
      return undefined;
    }
    p.emit(head[n], ctor ? SK.Constructor : SK.Method, scope.name);
    return undefined;
  }
  const property = end === 'brace' || (head.length < stmt.length - i && is(stmt, i + head.length, '=>'));
  if (property) {
    const name = head[head.length - 1];
    if (isId(name) && head.length > 1) {
      p.emit(name, mods.has('event') ? SK.Event : SK.Property, scope.name);
    }
    return undefined;
  }
  const kind = mods.has('event') ? SK.Event : mods.has('const') ? SK.Constant : SK.Field;
  for (const name of declaratorNames(stmt.slice(i), CSHARP_MARKERS)) {
    p.emit(name, kind, scope.name);
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Kotlin.

const KOTLIN_MODIFIERS = new Set([
  'public', 'private', 'protected', 'internal', 'open', 'final', 'abstract', 'sealed', 'data', 'inner', 'enum', 'annotation', 'companion', 'value', 'override',
  'lateinit', 'const', 'suspend', 'inline', 'tailrec', 'operator', 'infix', 'external', 'expect', 'actual', 'noinline', 'crossinline', 'vararg',
]);
const KOTLIN_MARKERS = new Set(['=', 'by']);

function kotlin(p: DeclParser, scope: Scope, stmt: Tok[], end: End): Open | undefined {
  let i = skipDecorators(stmt, 0);
  if (scope.kind === 'file') {
    if (is(stmt, i, 'package')) {
      p.pkg = dotted(stmt, i + 1)[0];
      return undefined;
    }
    if (is(stmt, i, 'import')) {
      return undefined;
    }
  }
  if (scope.kind === 'enum' && scope.constants) {
    if (isId(stmt[i]) && (stmt.length === i + 1 || isGroup(stmt[i + 1], '(') || end === 'brace')) {
      p.emit(stmt[i], SK.EnumMember, scope.name);
    }
    return undefined;
  }
  const mods = new Set<string>();
  i = skipModifiers(stmt, i, KOTLIN_MODIFIERS, mods);
  if (is(stmt, i, 'fun') && is(stmt, i + 1, 'interface')) {
    mods.add('fun');
    i++;
  }
  const word = stmt[i];
  if (!isId(word)) {
    return undefined;
  }
  const inType = p.typeScope;
  switch (word.t) {
    case 'class':
    case 'interface':
    case 'object': {
      const name = isId(stmt[i + 1]) ? stmt[i + 1] : undefined;
      if (!name && !(word.t === 'object' && mods.has('companion'))) {
        return undefined;
      }
      const kind = word.t === 'interface' || mods.has('fun') || mods.has('annotation') ? SK.Interface : mods.has('enum') ? SK.Enum : SK.Class;
      if (name && !(mods.has('companion') && name.t === 'Companion')) {
        p.emit(name, kind, p.typeContainer());
      }
      // A companion object's members belong to its class.
      const path = name && !mods.has('companion') ? p.childType(name.t) : (inType?.name ?? name?.t);
      if (name) {
        // Primary constructor: `class User(val name: String, private var age: Int)`.
        let j = skipAngles(stmt, i + 2);
        j = skipModifiers(stmt, j, KOTLIN_MODIFIERS);
        if (is(stmt, j, 'constructor')) {
          j++;
        }
        const params = stmt[j];
        if (isGroup(params, '(') && path) {
          for (const part of splitCommas(params.inner ?? [])) {
            const at = part.findIndex((t) => t.k === 'id' && (t.t === 'val' || t.t === 'var'));
            if (at >= 0 && isId(part[at + 1])) {
              p.emit(part[at + 1], SK.Property, path);
            }
          }
        }
      }
      return { kind: mods.has('enum') ? 'enum' : 'type', name: path, flavor: word.t === 'interface' ? 'interface' : undefined };
    }
    case 'fun': {
      const head = p.head(stmt);
      const g = firstGroup(head, i + 1);
      const n = g < 0 ? -1 : nameBefore(head, g);
      if (n > i) {
        p.emit(head[n], inType ? SK.Method : SK.Function, inType ? inType.name : p.topContainer());
      }
      return undefined;
    }
    case 'val':
    case 'var': {
      let j = skipAngles(stmt, i + 1);
      if (isGroup(stmt[j], '(')) {
        return undefined; // Destructuring.
      }
      let name: Tok | undefined;
      for (; j < stmt.length; j++) {
        const t = stmt[j];
        if (isId(t) && !KOTLIN_MARKERS.has(t.t)) {
          name = t;
        } else if (!is(stmt, j, '.') && !is(stmt, j, '?')) {
          break;
        }
      }
      const kind = inType ? SK.Property : mods.has('const') ? SK.Constant : SK.Variable;
      p.emit(name, kind, inType ? inType.name : p.topContainer());
      return undefined;
    }
    case 'typealias':
      p.emit(stmt[i + 1]?.k === 'id' ? stmt[i + 1] : undefined, SK.Interface, p.typeContainer());
      return undefined;
    case 'constructor':
      if (inType && isGroup(stmt[i + 1], '(')) {
        p.emit(word, SK.Constructor, inType.name, simpleName(inType.name));
      }
      return undefined;
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------------------------------------
// TypeScript and JavaScript.

const TS_TOP_MODIFIERS = new Set(['export', 'default', 'declare', 'async', 'abstract']);
const TS_MEMBER_MODIFIERS = new Set(['public', 'private', 'protected', 'static', 'readonly', 'abstract', 'override', 'declare', 'async', 'accessor', 'get', 'set']);
const TS_MARKERS = new Set(['=']);

function typescript(p: DeclParser, scope: Scope, stmt: Tok[], end: End): Open | undefined {
  let i = skipDecorators(stmt, 0);
  if (scope.kind === 'enum') {
    if (isId(stmt[i])) {
      p.emit(stmt[i], SK.EnumMember, scope.name);
    }
    return undefined;
  }
  if (scope.kind === 'file' || scope.kind === 'ns') {
    const mods = new Set<string>();
    i = skipModifiers(stmt, i, TS_TOP_MODIFIERS, mods);
    if (is(stmt, i, 'const') && is(stmt, i + 1, 'enum')) {
      i++;
    }
    const word = stmt[i];
    if (!isId(word)) {
      return undefined;
    }
    const container = p.topContainer();
    switch (word.t) {
      case 'class': {
        const name = isId(stmt[i + 1]) && stmt[i + 1].t !== 'extends' && stmt[i + 1].t !== 'implements' ? stmt[i + 1] : undefined;
        p.emit(name, SK.Class, container);
        return { kind: 'type', name: name?.t ?? 'default' };
      }
      case 'interface':
        p.emit(stmt[i + 1]?.k === 'id' ? stmt[i + 1] : undefined, SK.Interface, container);
        return { kind: 'type', name: stmt[i + 1]?.t, flavor: 'interface' };
      case 'enum':
        p.emit(stmt[i + 1]?.k === 'id' ? stmt[i + 1] : undefined, SK.Enum, container);
        return { kind: 'enum', name: stmt[i + 1]?.t };
      case 'namespace':
      case 'module': {
        if (stmt[i + 1]?.k === 's') {
          return { kind: 'ns' }; // declare module 'name'
        }
        const [name] = dotted(stmt, i + 1);
        if (!name) {
          return undefined;
        }
        p.emit(stmt[i + 1], SK.Namespace, container, name);
        return { kind: 'ns', name };
      }
      case 'global':
        return mods.has('declare') ? { kind: 'ns' } : undefined;
      case 'type':
        if (isId(stmt[i + 1]) && (is(stmt, i + 2, '=') || is(stmt, i + 2, '<'))) {
          p.emit(stmt[i + 1], SK.Interface, container);
        }
        return undefined;
      case 'function': {
        const j = is(stmt, i + 1, '*') ? i + 2 : i + 1;
        p.emit(isId(stmt[j]) ? stmt[j] : undefined, SK.Function, container);
        return undefined;
      }
      case 'const':
      case 'let':
      case 'var': {
        const name = stmt[i + 1];
        if (!isId(name)) {
          return undefined; // Destructuring.
        }
        const value = p.head(stmt).length;
        const kind = isFunctionValue(stmt, value + 1) ? SK.Function : word.t === 'const' ? SK.Constant : SK.Variable;
        p.emit(name, kind, container);
        return undefined;
      }
      default:
        return undefined;
    }
  }
  if (!p.typeScope) {
    return undefined;
  }
  const mods = new Set<string>();
  i = skipModifiers(stmt, i, TS_MEMBER_MODIFIERS, mods);
  if (is(stmt, i, '*')) {
    i++;
  }
  let nameTok = stmt[i];
  let name = nameTok?.t;
  if (is(stmt, i, '#') && isId(stmt[i + 1])) {
    nameTok = stmt[i + 1];
    name = `#${nameTok.t}`;
    i++;
  }
  if (!isId(nameTok)) {
    return undefined; // Index and call signatures, computed names.
  }
  let j = i + 1;
  if (is(stmt, j, '?') || is(stmt, j, '!')) {
    j++;
  }
  const accessor = mods.has('get') || mods.has('set');
  if (isGroup(stmt[j], '(') || is(stmt, j, '<')) {
    if (name === 'constructor' && !accessor) {
      p.emit(nameTok, SK.Constructor, scope.name, name);
    } else {
      p.emit(nameTok, accessor ? SK.Property : SK.Method, scope.name, name);
    }
    return undefined;
  }
  if (j === stmt.length || is(stmt, j, ':') || is(stmt, j, '?:') || is(stmt, j, '=') || is(stmt, j, ';')) {
    p.emit(nameTok, SK.Property, scope.name, name);
  }
  void end;
  return undefined;
}

/** An initializer that is a function: `function`, `async`, `(…) =>`, `x =>`. */
function isFunctionValue(stmt: Tok[], at: number): boolean {
  const t = stmt[at];
  if (!t) {
    return false;
  }
  if (t.k === 'id' && (t.t === 'function' || t.t === 'async')) {
    return true;
  }
  if (isGroup(t, '(') || (t.k === 'id' && is(stmt, at + 1, '=>'))) {
    for (let j = at + 1; j < Math.min(stmt.length, at + 12); j++) {
      if (is(stmt, j, '=>')) {
        return true;
      }
      if (is(stmt, j, ';') || is(stmt, j, '=')) {
        break;
      }
    }
    return isGroup(t, '(') ? false : true;
  }
  return false;
}

// ---------------------------------------------------------------------------------------------
// Go.

function go(p: DeclParser, scope: Scope, stmt: Tok[], end: End): Open | undefined {
  if (scope.flavor === 'go-struct') {
    // `A, B int`, `Name Type`; an embedded `Type` or `*Type` alone is not a field.
    const names: Tok[] = [];
    let i = 0;
    while (isId(stmt[i])) {
      names.push(stmt[i]);
      if (!is(stmt, i + 1, ',')) {
        break;
      }
      i += 2;
    }
    if (names.length > 0 && stmt.length > i + 1 && !is(stmt, i + 1, '.')) {
      names.forEach((n) => p.emit(n, SK.Field, scope.name));
    }
    return undefined;
  }
  if (scope.flavor === 'go-interface') {
    if (isId(stmt[0]) && isGroup(stmt[1], '(')) {
      p.emit(stmt[0], SK.Method, scope.name);
    }
    return undefined;
  }
  if (scope.kind !== 'file') {
    return undefined;
  }
  const word = stmt[0];
  if (!isId(word)) {
    return undefined;
  }
  switch (word.t) {
    case 'package':
      p.pkg = stmt[1]?.t;
      return undefined;
    case 'func': {
      if (isGroup(stmt[1], '(')) {
        const receiver = goReceiverType(stmt[1].inner ?? []);
        if (isId(stmt[2])) {
          p.emit(stmt[2], SK.Method, receiver);
        }
        return undefined;
      }
      if (isId(stmt[1])) {
        p.emit(stmt[1], SK.Function, p.pkg);
      }
      return undefined;
    }
    case 'type': {
      if (isGroup(stmt[1], '(')) {
        for (const spec of innerLines(stmt[1].inner ?? [])) {
          goType(p, spec, 0);
        }
        return undefined;
      }
      return goType(p, stmt, 1, end);
    }
    case 'var':
    case 'const': {
      const kind = word.t === 'const' ? SK.Constant : SK.Variable;
      const specs = isGroup(stmt[1], '(') ? innerLines(stmt[1].inner ?? []) : [stmt.slice(1)];
      for (const spec of specs) {
        for (let i = 0; isId(spec[i]); i += 2) {
          p.emit(spec[i], kind, p.pkg);
          if (!is(spec, i + 1, ',')) {
            break;
          }
        }
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

function goType(p: DeclParser, stmt: Tok[], at: number, end?: End): Open | undefined {
  const name = stmt[at];
  if (!isId(name)) {
    return undefined;
  }
  let j = at + 1;
  // Type parameters: a group, or the brackets of a `type (…)` line.
  if (isGroup(stmt[j], '[')) {
    j++;
  } else if (is(stmt, j, '[')) {
    while (j < stmt.length && !is(stmt, j, ']')) {
      j++;
    }
    j++;
  }
  const shape = stmt[j]?.t;
  const kind = shape === 'struct' ? SK.Struct : shape === 'interface' ? SK.Interface : SK.Class;
  p.emit(name, kind, p.pkg);
  if (end === 'brace' && (shape === 'struct' || shape === 'interface') && j === stmt.length - 1) {
    return { kind: 'type', name: name.t, flavor: shape === 'struct' ? 'go-struct' : 'go-interface' };
  }
  return undefined;
}

/** `(s *Server)`, `(Server)`, `(l *List[T])` → the receiver's type name. */
function goReceiverType(inner: readonly Token[]): string | undefined {
  const ids: string[] = [];
  let depth = 0;
  for (const t of inner) {
    if (t.k === 'p' && (t.t === '[' || t.t === '(')) {
      depth++;
    } else if (t.k === 'p' && (t.t === ']' || t.t === ')')) {
      depth--;
    } else if (depth === 0 && t.k === 'id') {
      ids.push(t.t);
    }
  }
  return ids[ids.length - 1];
}

// ---------------------------------------------------------------------------------------------
// Swift.

const SWIFT_MODIFIERS = new Set([
  'public', 'private', 'fileprivate', 'internal', 'open', 'final', 'static', 'override', 'mutating', 'nonmutating', 'lazy', 'weak', 'unowned', 'dynamic',
  'required', 'convenience', 'optional', 'indirect', 'nonisolated', 'isolated', 'package', 'consuming', 'borrowing', 'distributed', 'prefix', 'postfix', 'infix',
]);
const SWIFT_TYPES = new Map<string, number>([['class', SK.Class], ['struct', SK.Struct], ['enum', SK.Enum], ['protocol', SK.Interface], ['actor', SK.Class]]);

function swift(p: DeclParser, scope: Scope, stmt: Tok[], end: End): Open | undefined {
  let i = skipModifiers(stmt, 0, SWIFT_MODIFIERS, undefined, 'swift');
  // `class func`, `class var`: a modifier there.
  while (is(stmt, i, 'class') && isId(stmt[i + 1]) && ['func', 'var', 'let', 'subscript', 'init'].includes(stmt[i + 1].t)) {
    i = skipModifiers(stmt, i + 1, SWIFT_MODIFIERS, undefined, 'swift');
  }
  const word = stmt[i];
  if (!isId(word)) {
    return undefined;
  }
  const inType = p.typeScope;
  if (SWIFT_TYPES.has(word.t) && isId(stmt[i + 1])) {
    p.emit(stmt[i + 1], SWIFT_TYPES.get(word.t)!, p.typeContainer());
    return { kind: 'type', name: p.childType(stmt[i + 1].t), flavor: word.t === 'enum' ? 'swift-enum' : word.t === 'protocol' ? 'interface' : undefined };
  }
  switch (word.t) {
    case 'extension': {
      const [name] = dotted(stmt, i + 1);
      return name ? { kind: 'type', name } : undefined;
    }
    case 'func':
      if (isId(stmt[i + 1])) {
        p.emit(stmt[i + 1], inType ? SK.Method : SK.Function, inType?.name);
      }
      return undefined;
    case 'init':
      if (inType) {
        p.emit(word, SK.Constructor, inType.name);
      }
      return undefined;
    case 'var':
    case 'let':
      if (isId(stmt[i + 1])) {
        p.emit(stmt[i + 1], inType ? SK.Property : word.t === 'let' ? SK.Constant : SK.Variable, inType?.name);
      }
      return undefined;
    case 'case':
      if (scope.flavor === 'swift-enum') {
        for (const part of splitCommas(stmt.slice(i + 1))) {
          if (isId(part[0])) {
            p.emit(part[0], SK.EnumMember, scope.name);
          }
        }
      }
      return undefined;
    case 'typealias':
      p.emit(isId(stmt[i + 1]) ? stmt[i + 1] : undefined, SK.Interface, p.typeContainer());
      return undefined;
    default:
      void end;
      return undefined;
  }
}

// ---------------------------------------------------------------------------------------------

const NONE = new Set<string>();

const RULES: Record<'java' | 'csharp' | 'kotlin' | 'typescript' | 'go' | 'swift', Rules> = {
  java: { lexer: 'java', asi: false, expressionMarkers: JAVA_MARKERS, continuationWords: NONE, angles: true, analyze: java },
  csharp: { lexer: 'csharp', asi: false, expressionMarkers: CSHARP_MARKERS, continuationWords: NONE, angles: true, analyze: csharp },
  kotlin: { lexer: 'kotlin', asi: true, expressionMarkers: KOTLIN_MARKERS, continuationWords: new Set(['where', 'by', 'as', 'is', 'in']), angles: true, analyze: kotlin },
  typescript: { lexer: 'ts', asi: true, expressionMarkers: TS_MARKERS, continuationWords: new Set(['extends', 'implements', 'as', 'satisfies', 'keyof', 'instanceof', 'in']), angles: true, analyze: typescript },
  go: { lexer: 'go', asi: true, expressionMarkers: new Set(['=', ':=']), continuationWords: NONE, angles: false, analyze: go },
  swift: { lexer: 'swift', asi: true, expressionMarkers: new Set(['=']), continuationWords: new Set(['where', 'as', 'is']), angles: true, analyze: swift },
};

export type BraceLanguage = keyof typeof RULES;

export function braceDeclarations(text: string, language: BraceLanguage): IndexedSymbol[] {
  const rules = RULES[language];
  return new DeclParser(rules).run(tokenize(text, rules.lexer));
}
