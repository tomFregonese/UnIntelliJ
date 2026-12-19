/**
 * Unused imports among what the language servers report, for the status bar indicator. Pure: no `vscode` import.
 * A server marks any unused code (variable, parameter, import…) as faded: what makes one an import is read here.
 */

/** What the status bar needs of a diagnostic. */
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

export interface FileUnused {
  path: string;
  count: number;
}

/** The files with unused imports, in path order, and the total. */
export function summarize(counts: ReadonlyMap<string, number>): { files: FileUnused[]; total: number } {
  const files = [...counts].filter(([, count]) => count > 0).map(([path, count]) => ({ path, count })).sort((a, b) => a.path.localeCompare(b.path));
  return { files, total: files.reduce((sum, f) => sum + f.count, 0) };
}
