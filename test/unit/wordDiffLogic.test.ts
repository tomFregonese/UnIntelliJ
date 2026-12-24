import { describe, expect, it } from 'vitest';
import { changedWords } from '../../src/vcs/wordDiffLogic';

/** The changed words of each line in brackets. */
const marked = (before: string[], after: string[]) => {
  const mark = (lines: string[], spans: ReturnType<typeof changedWords>['removed']) =>
    lines.map((line, i) => [...spans[i]].reverse().reduce((text, [s, e]) => `${text.slice(0, s)}[${text.slice(s, e)}]${text.slice(e)}`, line));
  const { removed, added } = changedWords(before, after);
  return { before: mark(before, removed), after: mark(after, added) };
};

describe('changed words', () => {
  it('marks the words that differ between two versions of a line', () => {
    expect(marked(['  int result = value * 4;', '  return result;'], ['  int total = value * 40;', '  return total + 1;'])).toEqual({
      before: ['  int [result] = value * [4];', '  return [result];'],
      after: ['  int [total] = value * [40];', '  return [total + 1];'],
    });
  });

  it('marks whole the lines that have no counterpart', () => {
    expect(marked(['  a();', 'log.info("start");'], ['log.info("begin");', '', '  close(file);'])).toEqual({
      before: ['  [a();]', 'log.info("[start]");'],
      after: ['log.info("[begin]");', '', '  [close(file);]'],
    });
    expect(marked(['import a;'], ['while (true) {'])).toEqual({ before: ['[import a;]'], after: ['[while (true) {]'] });
    expect(marked(['one'], [])).toEqual({ before: ['[one]'], after: [] });
  });

  it('does not compare the words of a very large block', () => {
    const lines = (p: string) => Array.from({ length: 150 }, (_, i) => `same ${p}${i}`);
    expect(changedWords(lines('a'), lines('b')).removed[0]).toEqual([[0, 7]]);
  });
});
