import { describe, expect, it } from 'vitest';
import { changedWords } from '../../src/vcs/wordDiffLogic';

/** The changed words of each line in brackets, in parentheses without a counterpart. */
const marked = (before: string[], after: string[]) => {
  const mark = (lines: string[], spans: ReturnType<typeof changedWords>['removed']) =>
    lines.map((line, i) => [...spans[i]].reverse().reduce((text, { start, end, replaced }) => `${text.slice(0, start)}${replaced ? '[' : '('}${text.slice(start, end)}${replaced ? ']' : ')'}${text.slice(end)}`, line));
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

  it('tells a word that came or went from one that was replaced', () => {
    expect(marked(['call(a, b);'], ['call(a);'])).toEqual({ before: ['call(a(, b));'], after: ['call(a);'] });
    expect(marked(['int total = value;'], ['final int sum = value;'])).toEqual({ before: ['int [total] = value;'], after: ['(final )int [sum] = value;'] });
  });

  it('marks whole the lines that have no counterpart', () => {
    expect(marked(['  a();', 'log.info("start");'], ['log.info("begin");', '', '  close(file);'])).toEqual({
      before: ['  (a();)', 'log.info("[start]");'],
      after: ['log.info("[begin]");', '', '  (close(file);)'],
    });
    expect(marked(['import a;'], ['while (true) {'])).toEqual({ before: ['(import a;)'], after: ['(while (true) {)'] });
    expect(marked(['one'], [])).toEqual({ before: ['(one)'], after: [] });
  });

  it('does not compare the words of a very large block', () => {
    const lines = (p: string) => Array.from({ length: 150 }, (_, i) => `same ${p}${i}`);
    expect(changedWords(lines('a'), lines('b')).removed[0]).toEqual([{ start: 0, end: 7, replaced: false }]);
  });
});
