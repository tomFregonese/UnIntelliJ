/** The words that differ between the old and the new lines of a changed block. Pure. */
import { changedBlocks } from './lineDiffLogic';

/** Characters `start` (inclusive) to `end` (exclusive) of a line; `replaced`: they have a counterpart on the other side. */
export interface Span {
  start: number;
  end: number;
  replaced: boolean;
}

export interface WordDiff {
  /** For each old line, what is no longer there. */
  removed: Span[][];
  /** For each new line, what was not there. */
  added: Span[][];
}

/** Below this share of common text, two lines are a removed one and an added one, not one line that changed. */
const ALIKE = 0.5;
/** Above this many pairs of lines to compare, every line counts as removed or added. */
const MAX_PAIRS = 10_000;

/** Words, runs of spaces, and every other character on its own. */
const tokens = (line: string) => line.match(/[\p{L}\p{N}_$]+|\s+|[^]/gu) ?? [];

const size = (text: string) => text.replace(/\s/g, '').length;

function compareLine(before: string, after: string): { removed: Span[]; added: Span[]; likeness: number } {
  const [old, now] = [tokens(before), tokens(after)];
  const offset = (all: readonly string[], index: number) => all.slice(0, index).join('').length;
  const removed: Span[] = [];
  const added: Span[] = [];
  for (const block of changedBlocks(old, now)) {
    const replaced = block.oldEnd > block.oldStart && block.newEnd > block.newStart;
    if (block.oldEnd > block.oldStart) {
      removed.push({ start: offset(old, block.oldStart), end: offset(old, block.oldEnd), replaced });
    }
    if (block.newEnd > block.newStart) {
      added.push({ start: offset(now, block.newStart), end: offset(now, block.newEnd), replaced });
    }
  }
  const total = size(before) + size(after);
  const changed = removed.reduce((sum, s) => sum + size(before.slice(s.start, s.end)), 0) + added.reduce((sum, s) => sum + size(after.slice(s.start, s.end)), 0);
  return { removed, added, likeness: total === 0 ? 1 : 1 - changed / total };
}

/** The whole line, its indentation aside. */
const whole = (line: string): Span[] => (line.trim() ? [{ start: line.length - line.trimStart().length, end: line.length, replaced: false }] : []);

/** Pairs the lines that look alike, in order, and compares them word by word; the others differ wholly. */
export function changedWords(before: readonly string[], after: readonly string[]): WordDiff {
  const [n, m] = [before.length, after.length];
  const result: WordDiff = { removed: before.map(whole), added: after.map(whole) };
  if (n * m > MAX_PAIRS) {
    return result;
  }
  const compared = before.map((b) => after.map((a) => compareLine(b, a)));
  // best[i][j]: the most likeness that pairs of lines can add up to from old line i and new line j on.
  const best = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  const paired = (i: number, j: number) => (compared[i][j].likeness >= ALIKE ? compared[i][j].likeness + best[i + 1][j + 1] : -1);
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], paired(i, j));
    }
  }
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (best[i][j] === paired(i, j)) {
      ({ removed: result.removed[i], added: result.added[j] } = compared[i][j]);
      i++;
      j++;
    } else if (best[i][j] === best[i + 1][j]) {
      i++;
    } else {
      j++;
    }
  }
  return result;
}
