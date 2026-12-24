/** IntelliJ's Show Usages / Choose Declaration decisions. Pure: no `vscode` import. */

export interface Spot {
  path: string;
  start: { line: number; character: number };
  end: { line: number; character: number };
}

const before = (a: Spot['start'], b: Spot['start']) => a.line < b.line || (a.line === b.line && a.character <= b.character);

/** Whether the spot covers the position (its first and last character included). */
export function covers(spot: Spot, path: string, position: Spot['start']): boolean {
  return spot.path === path && before(spot.start, position) && before(position, spot.end);
}

/**
 * What a Ctrl+click shows, like IntelliJ: on a declaration (or where nothing is declared) its
 * usages; on a usage with several declarations the Choose Declaration list; else the declaration.
 */
export function ctrlClickTarget(declarations: readonly Spot[], path: string, position: Spot['start']): 'usages' | 'choose' | 'declaration' {
  if (declarations.length === 0 || declarations.some((d) => covers(d, path, position))) {
    return 'usages';
  }
  return declarations.length > 1 ? 'choose' : 'declaration';
}

/** Usages without the declarations (IntelliJ lists them apart), sorted by file then position, without duplicates. */
export function usagesOf<T extends Spot>(references: readonly T[], declarations: readonly Spot[]): T[] {
  const key = (s: Spot) => `${s.path}:${s.start.line}:${s.start.character}`;
  const declared = new Set(declarations.map(key));
  const seen = new Set<string>();
  return references
    .filter((r) => {
      const k = key(r);
      if (declared.has(k) || seen.has(k)) {
        return false;
      }
      seen.add(k);
      return true;
    })
    .sort((a, b) => a.path.localeCompare(b.path) || a.start.line - b.start.line || a.start.character - b.start.character);
}

/** `import … from '…'` and `import '…'`, on several lines too; not `import('…')`, which uses what it loads. */
const SCRIPT_IMPORT = /^[ \t]*import\s*(?:[\w$*{][^'"`;()]*?\bfrom\s*)?(?:'[^'\n]*'|"[^"\n]*")/gm;
/** `import a.b.C;`, `import static a.b.C.*;` */
const JAVA_IMPORT = /^[ \t]*import[ \t]+(?:static[ \t]+)?[\w$]+(?:\.[\w$*]+)*[ \t]*(?:;|\r?$)/gm;

/** Lines of the import statements of a Java, Kotlin, TypeScript or JavaScript file. */
export function importLines(text: string): Set<number> {
  const lines = new Set<number>();
  const lineAt = (offset: number) => text.slice(0, offset).split('\n').length - 1;
  for (const pattern of [SCRIPT_IMPORT, JAVA_IMPORT]) {
    for (const match of text.matchAll(pattern)) {
      const last = lineAt(match.index + match[0].length);
      for (let line = lineAt(match.index); line <= last; line++) {
        lines.add(line);
      }
    }
  }
  return lines;
}

/** Test code, which IntelliJ shows on a green background: test source folders and test file names. */
export function isTestPath(path: string): boolean {
  return /\/(src\/test|test|tests|__tests__|e2e)\//.test(path) || /\.(spec|test)\.[cm]?[jt]sx?$/.test(path) || /(Test|Tests|IT|TestCase)\.(java|kt|groovy|scala)$/.test(path);
}

/**
 * Where the usage is in its line once the indentation (`indent` characters) is removed; undefined on
 * several lines. Only the name when the reference covers more (Java gives the whole method call).
 */
export function matchRange(spot: Spot, indent: number, line?: string, word?: string): [number, number] | undefined {
  if (spot.end.line !== spot.start.line || spot.end.character <= spot.start.character) {
    return undefined;
  }
  let [start, end] = [spot.start.character, spot.end.character];
  const at = line !== undefined && word ? line.slice(start, end).indexOf(word) : -1;
  if (at >= 0) {
    start += at;
    end = start + word!.length;
  }
  return [Math.max(0, start - indent), end - indent];
}
