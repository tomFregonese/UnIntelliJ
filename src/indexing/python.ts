/**
 * Python declarations: classes, functions, methods, and module or class level variables, found
 * from the indentation of logical lines. Pure: no `vscode` import.
 */

import { Token, tokenize } from './lexer';
import { IndexedSymbol, SK } from './symbols';

interface Line {
  indent: number;
  toks: Token[];
}

interface Scope {
  indent: number;
  kind: 'module' | 'class' | 'def';
  /** Class path (`Outer.Inner`) inside classes. */
  name?: string;
}

/** Compound statements whose body stays in the same scope (`if TYPE_CHECKING:`, `try:`). */
const BLOCKS = new Set(['if', 'elif', 'else', 'for', 'while', 'try', 'except', 'finally', 'with', 'match', 'case', 'async']);

export function pythonDeclarations(text: string): IndexedSymbol[] {
  const symbols: IndexedSymbol[] = [];
  const seen = new Set<string>();
  const emit = (tok: Token, kind: number, container: string | undefined) => {
    const key = `${container ?? ''}|${tok.t}|${kind}`;
    if (!seen.has(key)) {
      seen.add(key);
      symbols.push(container ? { name: tok.t, kind, line: tok.line, character: tok.col, container } : { name: tok.t, kind, line: tok.line, character: tok.col });
    }
  };
  /** `NAME = …`, `name: Type = …`, `a, b = …`. */
  const assignment = (toks: Token[], scope: Scope) => {
    const names: Token[] = [];
    let i = 0;
    while (toks[i]?.k === 'id') {
      names.push(toks[i]);
      if (toks[i + 1]?.t !== ',') {
        break;
      }
      i += 2;
    }
    const next = toks[i + 1]?.t;
    if (names.length > 0 && (next === '=' || (next === ':' && names.length === 1))) {
      for (const name of names) {
        const constant = /^[A-Z][A-Z0-9_]*$/.test(name.t);
        emit(name, scope.kind === 'class' ? SK.Field : constant ? SK.Constant : SK.Variable, scope.name);
      }
    }
  };
  const scopes: Scope[] = [{ indent: -1, kind: 'module' }];
  for (const line of logicalLines(tokenize(text, 'python'))) {
    while (scopes.length > 1 && scopes[scopes.length - 1].indent >= line.indent) {
      scopes.pop();
    }
    const scope = scopes[scopes.length - 1];
    const toks = line.toks;
    if (scope.kind === 'def' || toks[0].t === '@') {
      continue;
    }
    let i = 0;
    if (toks[0].t === 'async' && (toks[1]?.t === 'def' || toks[1]?.t === 'with' || toks[1]?.t === 'for')) {
      i = 1;
    }
    const word = toks[i];
    const name = toks[i + 1];
    if (word.k === 'id' && word.t === 'class' && name?.k === 'id') {
      emit(name, SK.Class, scope.name);
      scopes.push({ indent: line.indent, kind: 'class', name: scope.name ? `${scope.name}.${name.t}` : name.t });
      continue;
    }
    if (word.k === 'id' && word.t === 'def' && name?.k === 'id') {
      emit(name, scope.kind === 'class' ? (name.t === '__init__' ? SK.Constructor : SK.Method) : SK.Function, scope.name);
      scopes.push({ indent: line.indent, kind: 'def' });
      continue;
    }
    if (word.k === 'id' && BLOCKS.has(word.t)) {
      // Same scope inside: what is declared there belongs to the module or class.
      const colon = headerEnd(toks);
      if (colon === toks.length - 1) {
        scopes.push({ indent: line.indent, kind: scope.kind, name: scope.name });
      } else if (colon > 0) {
        assignment(toks.slice(colon + 1), scope); // `if x: NAME = 1`
      }
      continue;
    }
    if (i === 0) {
      assignment(toks, scope);
    }
  }
  return symbols;
}

/** Index of the `:` ending a compound statement's header (outside brackets), or -1. */
function headerEnd(toks: Token[]): number {
  let depth = 0;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (t.k !== 'p') {
      if (depth === 0 && t.t === 'lambda') {
        return -1;
      }
    } else if (t.t === '(' || t.t === '[' || t.t === '{') {
      depth++;
    } else if (t.t === ')' || t.t === ']' || t.t === '}') {
      depth--;
    } else if (depth === 0 && t.t === ':') {
      return i;
    }
  }
  return -1;
}

/** Statements: lines joined inside brackets, split at `;`; the indentation is the column of their first token. */
function logicalLines(tokens: readonly Token[]): Line[] {
  const lines: Line[] = [];
  let depth = 0;
  let current: Line | undefined;
  /** After a `;`: the next statement shares the line's indentation. */
  let split = false;
  for (const t of tokens) {
    if (depth === 0 && (t.nl || !current || split)) {
      current = { indent: t.nl || !current ? t.col : current.indent, toks: [] };
      lines.push(current);
      split = false;
    }
    if (depth === 0 && t.k === 'p' && t.t === ';') {
      split = true;
      continue;
    }
    if (t.k === 'p') {
      if (t.t === '(' || t.t === '[' || t.t === '{') {
        depth++;
      } else if (t.t === ')' || t.t === ']' || t.t === '}') {
        depth = Math.max(0, depth - 1);
      }
    }
    current!.toks.push(t);
  }
  return lines;
}
