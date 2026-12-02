import { describe, expect, it } from 'vitest';
import { wordsPattern } from '../../src/search/textPattern';

describe('wordsPattern', () => {
  it('leaves a single word to the plain text search', () => {
    expect(wordsPattern('lien')).toBeUndefined();
    expect(wordsPattern('  lien-header ')).toBeUndefined();
  });

  it('matches the words glued or separated by spaces, -, _ or .', () => {
    const regex = new RegExp(wordsPattern('lien header')!, 'i');
    for (const text of ['lien header', 'class="lien-header"', 'lien_header', 'lienHeader', 'lien.header']) {
      expect(regex.test(text)).toBe(true);
    }
    expect(regex.test('lien footer header')).toBe(false);
  });

  it('escapes regular expression characters', () => {
    const regex = new RegExp(wordsPattern('a.b (c)')!);
    expect(regex.test('a.b (c)')).toBe(true);
    expect(regex.test('axb (c)')).toBe(false);
  });
});
