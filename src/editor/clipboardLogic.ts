/** The texts copied lately, for Paste from History. Pure: no `vscode` import. */

/** IntelliJ keeps 100 of them. */
const LIMIT = 100;
/** Together, the texts kept stay below this many characters (the last one is always kept). */
const TOTAL = 10_000_000;

/** Puts a text first, once. */
export function remember(history: readonly string[], text: string): string[] {
  if (text === '') {
    return [...history];
  }
  let size = text.length;
  return [text, ...history.filter((h) => h !== text).slice(0, LIMIT - 1).filter((h) => (size += h.length) <= TOTAL)];
}

/** How a text is listed: its first line that is not blank, and how many lines it has. */
export function summary(text: string, lines: (count: number) => string): { label: string; description?: string } {
  const all = text.replace(/\r?\n$/, '').split('\n');
  const first = all.find((line) => line.trim() !== '')?.trim();
  // Spaces only: shown as dots, or the row would look empty.
  const label = (first ?? text.replace(/\n/g, '↵').replace(/\s/g, '·')).slice(0, 200);
  return { label, ...(all.length > 1 && { description: lines(all.length) }) };
}
