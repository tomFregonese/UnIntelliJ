import { describe, expect, it } from 'vitest';
import { anchorLine, Block, blockAt, changedBlocks } from '../../src/vcs/lineDiffLogic';

const blocks = (before: string, after: string) => changedBlocks([...before], [...after]).map((b) => `${b.oldStart}-${b.oldEnd} ${b.newStart}-${b.newEnd}`);

/** `before` with the blocks applied. */
const applied = (before: readonly string[], after: readonly string[], found: readonly Block[]) => {
  const lines = [...before];
  for (const b of [...found].reverse()) {
    lines.splice(b.oldStart, b.oldEnd - b.oldStart, ...after.slice(b.newStart, b.newEnd));
  }
  return lines;
};

describe('changed blocks', () => {
  it('tells added, removed and modified lines', () => {
    expect(blocks('abc', 'abc')).toEqual([]);
    expect(blocks('ac', 'abbc')).toEqual(['1-1 1-3']);
    expect(blocks('abc', 'ac')).toEqual(['1-2 1-1']);
    expect(blocks('abc', 'axc')).toEqual(['1-2 1-2']);
    expect(blocks('', 'ab')).toEqual(['0-0 0-2']);
    expect(blocks('ab', '')).toEqual(['0-2 0-0']);
  });

  it('keeps blocks apart when unchanged lines separate them', () => {
    expect(blocks('abcdefg', 'aXcdeg')).toEqual(['1-2 1-2', '5-6 5-5']);
    expect(blocks('abcdef', 'Xabcdef!')).toEqual(['0-0 0-1', '6-6 7-8']);
  });

  it('turns one version into the other, whatever the changes', () => {
    let seed = 7;
    const random = (max: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % max;
    for (let i = 0; i < 500; i++) {
      const text = () => Array.from({ length: random(14) }, () => 'abcd'[random(4)]);
      const [before, after] = [text(), text()];
      const found = changedBlocks(before, after);
      expect(applied(before, after, found)).toEqual(after);
      // Never two blocks that touch, nor an empty one.
      found.forEach((b, n) => {
        expect(b.oldEnd - b.oldStart + b.newEnd - b.newStart).toBeGreaterThan(0);
        if (n > 0) {
          expect(b.newStart).toBeGreaterThan(found[n - 1].newEnd);
        }
      });
    }
  });

  it('makes a single block of two versions with too little in common', () => {
    const lines = (prefix: string) => ['same', ...Array.from({ length: 1500 }, (_, i) => `${prefix}${i}`), 'end'];
    expect(changedBlocks(lines('a'), lines('b'))).toEqual([{ oldStart: 1, oldEnd: 1501, newStart: 1, newEnd: 1501 }]);
  });

  it('finds the block of a line', () => {
    const found = changedBlocks([...'abcdefghi'], [...'aXYcdeghi']);
    // X, Y on lines 1 and 2; f removed under line 5.
    expect(found.map(anchorLine)).toEqual([1, 5]);
    expect([0, 1, 2, 3, 4, 5, 8].map((line) => blockAt(found, line))).toEqual([0, 0, 0, 0, 1, 1, 1]);
    expect(blockAt([], 3)).toBeUndefined();
    // Removed at the very top: marked on the first line.
    expect(anchorLine(changedBlocks([...'ab'], [...'b'])[0])).toBe(0);
  });
});
