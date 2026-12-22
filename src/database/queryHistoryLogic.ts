/** Statements run on each data source, latest first (IntelliJ's query history). Pure: no `vscode` import. */

export interface PastQuery {
  sql: string;
  /** When it was last run (ms since the epoch). */
  at: number;
}

const MAX_QUERIES = 100;
/** Bigger statements are data being loaded, not something to run again from a list. */
const MAX_LENGTH = 10_000;

/** The history once `sql` has run: a statement run again moves to the top. */
export function withQuery(history: readonly PastQuery[], sql: string, at: number): PastQuery[] {
  if (sql.length > MAX_LENGTH || setsPassword(sql)) {
    return [...history];
  }
  return [{ sql, at }, ...history.filter((q) => q.sql !== sql)].slice(0, MAX_QUERIES);
}

/** `CREATE ROLE … PASSWORD '…'` and the like: a password is never written in the history. */
function setsPassword(sql: string): boolean {
  return /\bPASSWORD\s*(=\s*)?(E?'|\$)/i.test(sql);
}

/** A statement on one line, for the list. */
export function oneLine(sql: string): string {
  const line = sql.replace(/\s+/g, ' ').trim();
  return line.length > 200 ? `${line.slice(0, 200)}…` : line;
}
