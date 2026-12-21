import { describe, expect, it } from 'vitest';
import { Bookmark, movedLine, toggleBookmark } from '../../src/bookmarks/bookmarksLogic';

const mark = (line: number, mnemonic?: string, uri = 'a'): Bookmark => ({ uri, line, text: 'x', ...(mnemonic !== undefined && { mnemonic }) });

describe('toggleBookmark', () => {
  it('adds, then removes', () => {
    const one = toggleBookmark([], 'a', 3, '  x  ');
    expect(one).toEqual([mark(3)]);
    expect(toggleBookmark(one, 'a', 3, 'x')).toEqual([]);
  });

  it('gives a mnemonic to one line only, in place on a bookmarked line', () => {
    const two = toggleBookmark([mark(1), mark(2, '5')], 'a', 1, 'x', '5');
    expect(two).toEqual([mark(1, '5')]);
    expect(toggleBookmark(two, 'b', 9, 'x', '5')).toEqual([mark(9, '5', 'b')]);
    expect(toggleBookmark(two, 'a', 1, 'x', '6')).toEqual([mark(1, '6')]);
    expect(toggleBookmark(two, 'a', 1, 'x', '5')).toEqual([]);
    expect(toggleBookmark(two, 'a', 1, 'x')).toEqual([]);
  });
});

describe('movedLine', () => {
  const change = (l1: number, c1: number, l2: number, c2: number, text: string) => ({ start: { line: l1, character: c1 }, end: { line: l2, character: c2 }, text });

  it('follows lines added or removed above, ignores what is below', () => {
    expect(movedLine(5, change(2, 4, 2, 4, '\n\n'))).toBe(7);
    expect(movedLine(5, change(1, 0, 3, 0, ''))).toBe(3);
    expect(movedLine(5, change(6, 0, 8, 0, ''))).toBe(5);
  });

  it('stays with the text of its line', () => {
    expect(movedLine(5, change(5, 2, 5, 6, 'abc'))).toBe(5);
    expect(movedLine(5, change(5, 8, 5, 8, '\n'))).toBe(5);
    expect(movedLine(5, change(5, 0, 5, 0, 'new\n'))).toBe(6);
    expect(movedLine(5, change(4, 9, 5, 0, ''))).toBe(4);
  });

  it('goes away with its line, not when a formatter replaces the block', () => {
    expect(movedLine(5, change(5, 0, 6, 0, ''))).toBeUndefined();
    expect(movedLine(5, change(4, 0, 7, 0, ''))).toBeUndefined();
    expect(movedLine(5, change(0, 0, 9, 0, 'l\n'.repeat(9)))).toBe(5);
  });
});
