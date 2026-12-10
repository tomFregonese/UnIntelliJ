/**
 * Search Everywhere's memory of chosen results (IntelliJ ranks the items picked before for a pattern
 * first). Each entry keeps what is needed to show and open it before any provider answers. Pure.
 */

export type ChosenKind = 'file' | 'symbol' | 'action' | 'text';

export interface ChosenEntry {
  /** Identity of the result: the same file, symbol (by name and container, not line), action or line. */
  key: string;
  kind: ChosenKind;
  label: string;
  description?: string;
  uri?: string;
  line?: number;
  character?: number;
  length?: number;
  /** vscode.SymbolKind of a symbol. */
  symbolKind?: number;
  /** The texts it was chosen for (normalized), how often, last time. */
  queries: { query: string; count: number; at: number }[];
}

/** Entries kept per workspace; queries kept per entry. */
export const MAX_ENTRIES = 1000;
const MAX_QUERIES = 20;
const DAY = 24 * 60 * 60 * 1000;

/** The text compared between searches: case, extra spaces and a trailing :line ignored. */
export function normalizeQuery(raw: string): string {
  return raw
    .trim()
    .replace(/:\d+(:\d+)?$/, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/** Records that `entry` was chosen for `raw`: most recent entry first, bounded. */
export function recordChoice(entries: readonly ChosenEntry[], entry: Omit<ChosenEntry, 'queries'>, raw: string, now: number): ChosenEntry[] {
  const query = normalizeQuery(raw);
  if (query === '') {
    return [...entries];
  }
  const previous = entries.find((e) => e.key === entry.key);
  const old = previous?.queries.find((q) => q.query === query);
  const queries = [{ query, count: (old?.count ?? 0) + 1, at: now }, ...(previous?.queries ?? []).filter((q) => q.query !== query)].slice(0, MAX_QUERIES);
  return [{ ...entry, queries }, ...entries.filter((e) => e.key !== entry.key)].slice(0, MAX_ENTRIES);
}

/**
 * How much an entry is wanted for the typed text: chosen for this exact text, or for a text this one
 * starts (typing toward it) or continues; more often and more recently ranks higher. 0: not related.
 */
export function chosenScore(entry: ChosenEntry, raw: string, now: number): number {
  const query = normalizeQuery(raw);
  if (query === '') {
    return 0;
  }
  let score = 0;
  for (const q of entry.queries) {
    const weight = q.query === query ? 4 : q.query.startsWith(query) ? 2 : query.startsWith(q.query) ? 1 : 0;
    if (weight > 0) {
      const age = Math.max(0, now - q.at) / DAY;
      score += (weight * q.count) / (1 + age / 7);
    }
  }
  return score;
}

/** Entries related to the typed text, best first. */
export function chosenFor(entries: readonly ChosenEntry[], raw: string, now: number): ChosenEntry[] {
  return entries
    .map((entry) => ({ entry, score: chosenScore(entry, raw, now) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.entry);
}

/** A file or folder deleted or renamed: entries follow it, or are forgotten. */
export function chosenAfterRename(entries: readonly ChosenEntry[], from: string, to: string | undefined): ChosenEntry[] {
  const under = (uri: string) => uri === from || uri.startsWith(from.endsWith('/') ? from : `${from}/`);
  return entries.flatMap((e) => {
    if (!e.uri || !under(e.uri)) {
      return [e];
    }
    if (to === undefined) {
      return [];
    }
    const uri = to + e.uri.slice(from.length);
    return [{ ...e, uri, key: e.key.replace(e.uri, uri) }];
  });
}
