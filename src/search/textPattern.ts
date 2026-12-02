/** Text search patterns of Search Everywhere. Pure: no `vscode` import. */

/** Characters with a meaning in ripgrep's regular expressions. */
const REGEX_META = /[\\.+*?()|[\]{}^$#&~-]/g;

/**
 * Regular expression for a query of several words: they match glued or separated by spaces,
 * `-`, `_` or `.`, so `lien header` finds `lien-header`, `lien_header` and `lienHeader`.
 * Undefined for a single word (searched as plain text).
 */
export function wordsPattern(query: string): string | undefined {
  const words = query.trim().split(/\s+/).filter(Boolean);
  return words.length < 2 ? undefined : words.map((w) => w.replace(REGEX_META, '\\$&')).join('[\\s_.-]*');
}
