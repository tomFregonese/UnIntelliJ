import { describe, expect, it } from 'vitest';
import { ages, annotations, editLines, parseBlame, type BlamedCommit } from '../../src/vcs/annotateLogic';

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const commit = (hash: string, date = 0, author = 'Ann'): BlamedCommit => ({ hash, author, date, subject: hash });

describe('parseBlame', () => {
  it('reads the details of a commit once, for all its lines', () => {
    const output = [
      `${A} 1 1 1`, 'author Ann Lee', 'author-mail <ann@example.com>', 'author-time 1700000000', 'author-tz +0100', 'committer X', 'summary First: a = b', 'filename a.ts', '\tconst a = 1;',
      `${B} 2 2 1`, 'author Bob', 'author-time 1800000000', 'summary Second', 'boundary', 'filename a.ts', '\tauthor Fake',
      `${A} 2 3 1`, '\t',
    ].join('\n');
    const lines = parseBlame(`${output}\n`);
    expect(lines).toEqual([{ hash: A, author: 'Ann Lee', date: 1700000000, subject: 'First: a = b' }, { hash: B, author: 'Bob', date: 1800000000, subject: 'Second' }, lines[0]]);
  });

  it('leaves out what is not committed yet, and an empty file', () => {
    expect(parseBlame(`${'0'.repeat(40)} 1 1 1\nauthor Not Committed Yet\nauthor-time 1\nsummary x\n\ttext\n`)).toEqual([undefined]);
    expect(parseBlame('')).toEqual([]);
  });
});

describe('editLines', () => {
  const [a, b, c] = [commit('a'), commit('b'), commit('c')];

  it('drops the commit of the lines typed in, and moves the others', () => {
    expect(editLines([a, b, c], 1, 1, 'x')).toEqual([a, undefined, c]);
    expect(editLines([a, b, c], 0, 1, '')).toEqual([undefined, c]);
    expect(editLines([a, b, c], 1, 1, 'x\ny')).toEqual([a, undefined, undefined, c]);
  });

  it('keeps the line on which Enter is pressed', () => {
    expect(editLines([a, b, c], 1, 1, '\r\n  ')).toEqual([a, b, undefined, c]);
  });
});

describe('ages', () => {
  it('goes from the oldest commit of the file to the most recent', () => {
    expect([...ages([commit('new', 30), commit('old', 10), undefined, commit('mid', 20), commit('old', 10)])]).toEqual([['old', 0], ['mid', 2], ['new', 4]]);
    expect([...ages([commit('only')])]).toEqual([['only', 4]]);
  });
});

describe('annotations', () => {
  it('gives every line the same width, blank when not committed', () => {
    const { texts, width } = annotations([commit('a', 5, 'Ann'), undefined, commit('b', 1234, 'A very long author name')], String);
    expect(texts.map((x) => x.replaceAll('\u00a0', '.'))).toEqual(['...5.Ann...............', '.......................', '1234.A.very.long.autho…']);
    expect(width).toBe(23);
  });
});
