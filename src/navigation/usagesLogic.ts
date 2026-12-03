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
