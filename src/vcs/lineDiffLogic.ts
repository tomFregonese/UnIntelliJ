/** The changed blocks between two versions of a file, line by line. Pure. */

/** Lines `oldStart..oldEnd` replaced by `newStart..newEnd` (0-based, end excluded; one of the two may be empty). */
export interface Block {
  oldStart: number;
  oldEnd: number;
  newStart: number;
  newEnd: number;
}

/** Beyond this many different lines, what lies between the first and the last difference is one block. */
const MAX_EDITS = 2000;

/** Myers' algorithm: the smallest set of changed lines, in blocks from top to bottom. */
export function changedBlocks(before: readonly string[], after: readonly string[]): Block[] {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) {
    start++;
  }
  let oldEnd = before.length;
  let newEnd = after.length;
  while (oldEnd > start && newEnd > start && before[oldEnd - 1] === after[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  const n = oldEnd - start;
  const m = newEnd - start;
  if (n === 0 && m === 0) {
    return [];
  }
  const whole = [{ oldStart: start, oldEnd, newStart: start, newEnd }];
  if (n === 0 || m === 0) {
    return whole;
  }
  // furthest[k]: how far in `before` a path with `edits` edits gets on the diagonal k (old - new).
  const history: Map<number, number>[] = [];
  let furthest = new Map([[1, 0]]);
  const down = (from: Map<number, number>, k: number, edits: number) => k === -edits || (k !== edits && from.get(k - 1)! < from.get(k + 1)!);
  let edits = 0;
  search: for (; ; edits++) {
    if (edits > MAX_EDITS) {
      return whole;
    }
    history.push(furthest);
    const next = new Map<number, number>();
    for (let k = -edits; k <= edits; k += 2) {
      let x = down(furthest, k, edits) ? furthest.get(k + 1)! : furthest.get(k - 1)! + 1;
      while (x < n && x - k < m && before[start + x] === after[start + x - k]) {
        x++;
      }
      next.set(k, x);
      if (x >= n && x - k >= m) {
        break search;
      }
    }
    furthest = next;
  }
  // Back from the end, one edit at a time; edits that touch make one block.
  const blocks: Block[] = [];
  let x = n;
  let y = m;
  for (; edits > 0; edits--) {
    const from = history[edits];
    const k = x - y;
    const inserted = down(from, k, edits);
    const oldX = from.get(inserted ? k + 1 : k - 1)!;
    const oldY = oldX - (inserted ? k + 1 : k - 1);
    const edit = { oldStart: start + oldX, oldEnd: start + oldX + (inserted ? 0 : 1), newStart: start + oldY, newEnd: start + oldY + (inserted ? 1 : 0) };
    const below = blocks[0];
    if (below && below.oldStart === edit.oldEnd && below.newStart === edit.newEnd) {
      below.oldStart = edit.oldStart;
      below.newStart = edit.newStart;
    } else {
      blocks.unshift(edit);
    }
    x = oldX;
    y = oldY;
  }
  return blocks;
}

/** The line that carries the block's mark: its first line, or the line above a pure deletion. */
export function anchorLine(block: Block): number {
  return block.newStart === block.newEnd ? Math.max(0, block.newStart - 1) : block.newStart;
}

/** The block marked on `line`, else the closest one; undefined without any. */
export function blockAt(blocks: readonly Block[], line: number): number | undefined {
  const distance = (b: Block) => Math.max(anchorLine(b) - line, line - Math.max(anchorLine(b), b.newEnd - 1), 0);
  return blocks.reduce<number | undefined>((best, b, i) => (best === undefined || distance(b) < distance(blocks[best]) ? i : best), undefined);
}
