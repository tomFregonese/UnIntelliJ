import { describe, expect, it } from 'vitest';
import { covers, ctrlClickTarget, Spot, usagesOf } from '../../src/navigation/usagesLogic';

const spot = (path: string, line: number, from: number, to = from + 4): Spot => ({ path, start: { line, character: from }, end: { line, character: to } });

describe('Show Usages', () => {
  it('knows whether a position is on a spot', () => {
    expect(covers(spot('a.ts', 3, 10), 'a.ts', { line: 3, character: 12 })).toBe(true);
    expect(covers(spot('a.ts', 3, 10), 'a.ts', { line: 3, character: 14 })).toBe(true);
    expect(covers(spot('a.ts', 3, 10), 'a.ts', { line: 3, character: 15 })).toBe(false);
    expect(covers(spot('a.ts', 3, 10), 'b.ts', { line: 3, character: 12 })).toBe(false);
  });

  it('shows usages on a declaration, the choice with several declarations, else goes to it', () => {
    const declaration = spot('a.ts', 3, 10);
    expect(ctrlClickTarget([declaration], 'a.ts', { line: 3, character: 11 })).toBe('usages');
    expect(ctrlClickTarget([], 'a.ts', { line: 3, character: 11 })).toBe('usages');
    expect(ctrlClickTarget([declaration], 'b.html', { line: 1, character: 2 })).toBe('declaration');
    expect(ctrlClickTarget([declaration, spot('c.ts', 1, 0)], 'b.html', { line: 1, character: 2 })).toBe('choose');
  });

  it('lists usages sorted by file and line, without the declaration nor duplicates', () => {
    const declaration = spot('src/a.ts', 3, 10);
    const usages = usagesOf([spot('src/b.html', 9, 4), declaration, spot('src/a.ts', 20, 2), spot('src/a.ts', 7, 2), spot('src/b.html', 9, 4)], [declaration]);
    expect(usages.map((u) => `${u.path}:${u.start.line}`)).toEqual(['src/a.ts:7', 'src/a.ts:20', 'src/b.html:9']);
  });
});
