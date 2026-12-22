/** IntelliJ's Cyclic Expand Word: completes with the words of the open files, the closest first. Pure. */

const WORD = /[\p{L}\p{N}_$]+/gu;

/** The start of a word just before the caret. */
export function prefixBefore(text: string, caret: number): string {
  return /[\p{L}\p{N}_$]*$/u.exec(text.slice(Math.max(0, caret - 200), caret))![0];
}

/**
 * The words that begin like the prefix: those before the caret from the closest to the farthest,
 * those after it from the end of the file, then those of the other files. `forward` starts with
 * the ones after the caret.
 */
export function expansions(text: string, caret: number, others: readonly string[], forward: boolean): string[] {
  const prefix = prefixBefore(text, caret);
  if (prefix === '') {
    return [];
  }
  const start = caret - prefix.length;
  const before: string[] = [];
  const after: string[] = [];
  for (const match of text.matchAll(WORD)) {
    if (match.index !== start && match[0].startsWith(prefix) && match[0] !== prefix) {
      (match.index < start ? before : after).push(match[0]);
    }
  }
  const elsewhere = others.flatMap((other) => [...other.matchAll(WORD)].map((m) => m[0]).filter((w) => w.startsWith(prefix) && w !== prefix));
  const here = forward ? [...after, ...before] : [...before.reverse(), ...after.reverse()];
  return [...new Set([...here, ...elsewhere])];
}
