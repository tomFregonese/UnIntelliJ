import { describe, expect, it } from 'vitest';
import { bestLabel, findWords } from '../../src/menu/menuProtocol';

describe('menu search', () => {
  it('finds every word, in any order and case, and joins those that overlap', () => {
    expect(findWords('Total fix', 'bugfix/invoice-total')).toEqual([[3, 6], [15, 20]]);
    expect(findWords('invoice voice-t', 'bugfix/invoice-total')).toEqual([[7, 16]]);
    expect(findWords('fix missing', 'bugfix/invoice-total')).toBeUndefined();
    expect(findWords(' ', 'main')).toEqual([]);
  });

  it('selects the label typed, else one that starts with it, else the first', () => {
    expect(bestLabel('main', ['old-main', 'maintenance', 'Main'])).toBe(2);
    expect(bestLabel('mai', ['old-main', 'maintenance', 'Main'])).toBe(1);
    expect(bestLabel('ain', ['old-main', 'maintenance'])).toBe(0);
  });
});
