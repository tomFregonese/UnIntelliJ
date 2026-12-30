/**
 * Unused imports among what the language servers report, and how they leave a TypeScript file. Pure: no `vscode` import.
 * A server marks any unused code (variable, parameter, import…) as faded: what makes one an import is read here.
 */

/** What tells whether a diagnostic is an unused import. */
export interface UnusedDiagnostic {
  source: string;
  code: string;
  /** Offset of the start of the faded range in the file, when the text is known (an open file). */
  offset?: number;
}

/** Offsets `[start, end)` of the import declarations of a TypeScript file, multi-line ones included. */
export function importDeclarations(text: string): [number, number][] {
  const found: [number, number][] = [];
  const declaration = /^[ \t]*import\b[^;]*?(?:\bfrom\s*)?(['"])[^'"\n]*\1/gm;
  for (let match = declaration.exec(text); match; match = declaration.exec(text)) {
    found.push([match.index, match.index + match[0].length]);
  }
  return found;
}

/** The unused-code diagnostic codes of TypeScript that can be an import: "declared but never read" and its import-only variants. */
const TS_UNUSED = new Set(['6133', '6192', '6196', '6198', '6199', '6205']);
/** Eclipse JDT's "The import X is never used", reported by the Java language server. */
const JAVA_UNUSED_IMPORT = '268435844';

/**
 * Whether a faded diagnostic is an unused import. Java has a code of its own. TypeScript reports an unused
 * import under the same code as an unused variable, so its faded range has to lie inside an import declaration:
 * that needs the file's text, which a TypeScript server only has for the files it analyzes (the open ones).
 */
export function isUnusedImport(d: UnusedDiagnostic, imports: readonly [number, number][] | undefined): boolean {
  if (d.source === 'Java') {
    return d.code === JAVA_UNUSED_IMPORT;
  }
  if (!TS_UNUSED.has(d.code)) {
    return false;
  }
  return d.offset !== undefined && imports !== undefined && imports.some(([start, end]) => d.offset! >= start && d.offset! < end);
}

type Span = [start: number, end: number];

interface Specifier {
  name: string;
  /** The name with its `type` and `as`. */
  span: Span;
}

interface Import {
  span: Span;
  /** `import name`. */
  byDefault?: Specifier;
  /** `* as name`, or the names in braces. */
  rest?: { span: Span; names: Specifier[] };
}

const IMPORT = /^([ \t]*import\s+(?:type\s+(?!from\b))?)(?:([\p{ID_Continue}$]+)(\s*,\s*|\s+(?=from\b)))?(\*\s*as\s+([\p{ID_Continue}$]+)|\{[^}]*\})?\s*from\s*(['"])[^'"\n]*\6(?:\s*with\s*\{[^}]*\})?[ \t]*;?/gmu;
const SPECIFIER = /(?:[\p{ID_Continue}$]+|"[^"]*"|'[^']*')(?:\s+(?:as\s+)?[\p{ID_Continue}$]+)*/gu;

/** The text with its comments as spaces: names and commas are looked for outside of them. */
function withoutComments(text: string): string {
  return text.replace(/\/\*[^]*?\*\/|\/\/[^\n]*/g, (comment) => comment.replace(/[^\n]/g, ' '));
}

function parseImports(text: string): Import[] {
  return [...text.matchAll(IMPORT)].map((m) => {
    const [all, head, name, comma = '', rest, namespace] = m;
    const start = m.index + head.length;
    const restStart = start + (name ?? '').length + comma.length;
    const restSpan: Span = [restStart, restStart + (rest ?? '').length];
    const inBraces = (): Specifier[] =>
      [...withoutComments(rest).matchAll(SPECIFIER)].map(({ 0: names, index }) => ({ name: names.split(/\s+/).at(-1)!, span: [restStart + index, restStart + index + names.length] }));
    return {
      span: [m.index, m.index + all.length],
      byDefault: name ? { name, span: [start, start + name.length] } : undefined,
      rest: rest ? { span: restSpan, names: namespace ? [{ name: namespace, span: restSpan }] : inBraces() } : undefined,
    };
  });
}

/**
 * What to delete from a TypeScript file to remove its unused imports: the names that `cleaned` no longer imports,
 * `cleaned` being the file as TypeScript's "Remove Unused Imports" leaves it. That action also writes the imports
 * it keeps in its own way (one line, indentation, comments lost): only the names it removes are taken from it.
 */
export function unusedImportDeletions(text: string, cleaned: string): Span[] {
  const names = (i: Import): Specifier[] => [...(i.byDefault ? [i.byDefault] : []), ...(i.rest?.names ?? [])];
  const kept = new Set(parseImports(cleaned).flatMap(names).map((s) => s.name));
  const whole: Span[] = [];
  const parts: Span[] = [];
  for (const declaration of parseImports(text)) {
    const { byDefault, rest } = declaration;
    const all = names(declaration);
    const unused = all.filter((s) => !kept.has(s.name));
    if (unused.length === 0) {
      continue;
    }
    if (unused.length === all.length) {
      whole.push(declaration.span);
      continue;
    }
    if (byDefault && unused.includes(byDefault)) {
      parts.push([byDefault.span[0], rest!.span[0]]);
    }
    if (byDefault && rest?.names.every((s) => unused.includes(s))) {
      parts.push([byDefault.span[1], rest.span[1]]);
    } else if (rest) {
      parts.push(...namesInBraces(text, rest.span, rest.names, unused));
    }
  }
  return [...withTheirLines(text, whole), ...parts].sort((a, b) => a[0] - b[0]);
}

/** What to delete from a Java file to remove the imports at these offsets. */
export function javaImportDeletions(text: string, offsets: readonly number[]): Span[] {
  const declarations = [...text.matchAll(/^[ \t]*import\s[^;]*;/gm)].map((m): Span => [m.index, m.index + m[0].length]);
  return withTheirLines(text, declarations.filter(([start, end]) => offsets.some((offset) => offset >= start && offset < end)));
}

/** Whole declarations, in order, each with its line unless there is other code on it. */
function withTheirLines(text: string, declarations: Span[]): Span[] {
  const spans: Span[] = [];
  for (const [start, declarationEnd] of declarations) {
    const end = declarationEnd + (/^[ \t]*(?:\/\/[^\n]*)?(?:\r?\n|$)/.exec(text.slice(declarationEnd))?.[0].length ?? 0);
    const previous = spans.at(-1);
    if (previous?.[1] === start) {
      previous[1] = end;
    } else {
      spans.push([start, end]);
    }
  }
  // Two blank lines left face to face, or one at the top of the file: one goes.
  for (const span of spans) {
    if (/(?:^|\n[ \t]*\r?\n)$/.test(text.slice(0, span[0]))) {
      span[1] += /^[ \t]*\r?\n/.exec(text.slice(span[1]))?.[0].length ?? 0;
    }
  }
  return spans;
}

/** What to delete to take `unused`, some of the `names` in braces, out of them: whole lines when they have their own. */
function namesInBraces(text: string, [open, close]: Span, names: Specifier[], unused: Specifier[]): Span[] {
  const code = ' '.repeat(open) + withoutComments(text.slice(open, close));
  /** Just after the comma of a name, or after the name when it has none. */
  const afterComma = (s: Specifier): number => s.span[1] + (/^\s*,/.exec(code.slice(s.span[1]))?.[0].length ?? 0);
  const spans: Span[] = [];
  for (let first = 0; first < names.length; first++) {
    if (!unused.includes(names[first])) {
      continue;
    }
    let last = first;
    while (last + 1 < names.length && unused.includes(names[last + 1])) {
      last++;
    }
    const kept = names.at(first - 1);
    const before = first === 0 ? open + 1 : afterComma(kept!);
    const after = afterComma(names[last]);
    const next = names.at(last + 1)?.span[0] ?? close - 1;
    const lineStart = code.slice(before, names[first].span[0]).indexOf('\n');
    const lineEnd = code.slice(after, next).indexOf('\n');
    const isLast = last === names.length - 1;
    const noComma = isLast && after === names[last].span[1];
    if (lineStart >= 0 && lineEnd >= 0) {
      if (noComma) {
        // The last name kept had its comma for this one only.
        spans.push([before - 1, before]);
      }
      spans.push([before + lineStart + 1, after + lineEnd + 1]);
    } else if (lineEnd >= 0 || isLast) {
      spans.push([noComma ? kept!.span[1] : before, after]);
    } else {
      spans.push([names[first].span[0], next]);
    }
    first = last;
  }
  return spans;
}
