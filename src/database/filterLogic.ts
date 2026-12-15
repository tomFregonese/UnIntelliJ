/**
 * WHERE / ORDER BY boxes of a table editor: completion of column names and keywords, and the
 * ORDER BY text that a click on a column header produces. Pure: no `vscode` import.
 */

/** Same rule as `quoteIdent` (sqlLogic, which needs Node and cannot run in a webview). */
function quoteIdent(name: string): string {
  return /^[a-z_][a-z0-9_$]*$/.test(name) ? name : `"${name.replace(/"/g, '""')}"`;
}

export type FilterField = 'where' | 'orderBy';

export interface Suggestion {
  /** Shown in the list. */
  label: string;
  /** Written in place of the typed word. */
  insert: string;
  kind: 'column' | 'keyword';
}

export interface Suggestions {
  /** The typed word is `text.slice(from, caret)`. */
  from: number;
  items: Suggestion[];
}

const KEYWORDS: Record<FilterField, string[]> = {
  where: ['AND', 'OR', 'NOT', 'IN', 'LIKE', 'ILIKE', 'BETWEEN', 'IS NULL', 'IS NOT NULL', 'EXISTS', 'TRUE', 'FALSE', 'NULL'],
  orderBy: ['ASC', 'DESC', 'NULLS FIRST', 'NULLS LAST'],
};

/** Inside a '…' string nothing is suggested. */
function inString(before: string): boolean {
  return (before.match(/'/g)?.length ?? 0) % 2 === 1;
}

/**
 * Suggestions for the word before `caret`: columns, then keywords of the box. An empty word only
 * gets suggestions when `force` (Ctrl+Space), like an IDE.
 */
export function suggest(field: FilterField, text: string, caret: number, columns: readonly string[], force = false): Suggestions | undefined {
  const before = text.slice(0, caret);
  if (inString(before)) {
    return undefined;
  }
  const word = /"?[\w$]*$/.exec(before)![0];
  const from = caret - word.length;
  const typed = word.replace(/^"/, '').toLowerCase();
  if (typed === '' && !force) {
    return undefined;
  }
  const items: Suggestion[] = [];
  const score = (name: string): number => (name.toLowerCase().startsWith(typed) ? 0 : name.toLowerCase().includes(typed) ? 2 : -1);
  const ranked = (names: readonly string[], build: (n: string) => Suggestion, bias: number) =>
    names
      .map((n) => ({ n, s: score(n) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => a.s - b.s)
      .map((x) => ({ s: x.s + bias, item: build(x.n) }));
  const all = [...ranked(columns, (n) => ({ label: n, insert: quoteIdent(n), kind: 'column' }), 0), ...ranked(KEYWORDS[field], (k) => ({ label: k, insert: k, kind: 'keyword' }), 1)];
  all.sort((a, b) => a.s - b.s);
  for (const { item } of all) {
    // A word already complete adds nothing.
    if (item.insert !== word && item.label !== word) {
      items.push(item);
    }
  }
  return items.length > 0 ? { from, items } : undefined;
}

/** Applies a suggestion: the typed word becomes `insert` (plus a space after a keyword or column). */
export function accept(text: string, caret: number, suggestions: Suggestions, item: Suggestion): { text: string; caret: number } {
  const insert = `${item.insert} `;
  const after = text.slice(caret);
  const rest = after.startsWith(' ') ? after.slice(1) : after;
  return { text: `${text.slice(0, suggestions.from)}${insert}${rest}`, caret: suggestions.from + insert.length };
}

// --- ORDER BY of a column header ------------------------------------------------------------------

export type SortDirection = 'asc' | 'desc';

/** Splits at the commas outside parentheses and quotes. */
function splitTop(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quote: string | undefined;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      quote = c === quote ? undefined : quote;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '(') {
      depth++;
    } else if (c === ')') {
      depth--;
    } else if (c === ',' && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((p) => p.trim()).filter((p) => p !== '');
}

/** `"Name" DESC NULLS LAST` → the column and the direction of one ORDER BY item (only plain columns). */
function parseItem(item: string): { column: string; direction: SortDirection } | undefined {
  const m = /^(?:"((?:[^"]|"")+)"|([A-Za-z_][\w$]*))(?:\s+(asc|desc))?(?:\s+nulls\s+(?:first|last))?$/i.exec(item);
  if (!m) {
    return undefined;
  }
  return { column: m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2], direction: m[3]?.toLowerCase() === 'desc' ? 'desc' : 'asc' };
}

const same = (a: string, b: string): boolean => a === b || a.toLowerCase() === b.toLowerCase();

/** Direction the ORDER BY text sorts `column` in, if it does. */
export function sortOf(orderBy: string, column: string): SortDirection | undefined {
  for (const item of splitTop(orderBy)) {
    const parsed = parseItem(item);
    if (parsed && same(parsed.column, column)) {
      return parsed.direction;
    }
  }
  return undefined;
}

/**
 * A click on a column header: not sorted → ASC → DESC → not sorted. Without `additive` the column
 * becomes the only sort; with it (Shift) it is added to, or changed in, the others. Items that
 * are not plain columns are kept as typed.
 */
export function toggleSort(orderBy: string, column: string, additive: boolean): string {
  const current = sortOf(orderBy, column);
  const next: SortDirection | undefined = current === undefined ? 'asc' : current === 'asc' ? 'desc' : undefined;
  const item = next ? `${quoteIdent(column)}${next === 'desc' ? ' DESC' : ''}` : undefined;
  if (!additive) {
    return item ?? '';
  }
  const items = splitTop(orderBy);
  const at = items.findIndex((i) => {
    const parsed = parseItem(i);
    return parsed !== undefined && same(parsed.column, column);
  });
  if (at >= 0) {
    if (item) {
      items[at] = item;
    } else {
      items.splice(at, 1);
    }
  } else if (item) {
    items.push(item);
  }
  return items.join(', ');
}
