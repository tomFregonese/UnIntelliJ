import { describe, expect, it } from 'vitest';
import { folderName, readCopies, recentChanges } from '../../src/navigation/recentChangesLogic';

const copies = (...times: number[]) => times.map((time) => ({ id: `${time}.ts`, time }));

describe('Recent Changes', () => {
  it('finds the folder VS Code gives to a file', () => {
    expect(folderName('file:///home/me/a.ts')).toBe('63300b0d');
  });

  it('reads the index, and the copies it does not know yet', () => {
    const index = JSON.stringify({ version: 1, resource: 'file:///a.ts', entries: [{ id: 'x.ts', timestamp: 5 }, { id: 'gone.ts', timestamp: 6 }] });
    expect(readCopies(index, [{ id: 'y.ts', time: 9 }, { id: 'x.ts', time: 7 }])).toEqual({ uri: 'file:///a.ts', copies: [{ id: 'x.ts', time: 5 }, { id: 'y.ts', time: 9 }] });
    expect(readCopies('{"vers', copies(1))).toEqual({ uri: undefined, copies: copies(1) });
    expect(readCopies(undefined, [])).toEqual({ uri: undefined, copies: [] });
  });

  it('groups the saves of a file that follow each other', () => {
    const changes = recentChanges([{ uri: 'a', copies: copies(1, 2, 5, 6) }, { uri: 'b', copies: copies(3) }], 10);
    expect(changes.map((c) => [c.uri, c.before?.time, c.after.time, c.latest])).toEqual([
      ['a', 2, 6, true],
      ['b', undefined, 3, true],
      ['a', undefined, 2, false],
    ]);
  });

  it('starts another change after a pause', () => {
    const minute = 60_000;
    const changes = recentChanges([{ uri: 'a', copies: copies(0, 60 * minute, 69 * minute, 78 * minute) }], 10);
    expect(changes.map((c) => [c.before?.time, c.after.time])).toEqual([
      [0, 78 * minute],
      [undefined, 0],
    ]);
  });

  it('stops at the limit without cutting the last group', () => {
    const changes = recentChanges([{ uri: 'a', copies: copies(1, 4, 5) }, { uri: 'b', copies: copies(2) }], 1);
    expect(changes).toEqual([{ uri: 'a', before: copies(1)[0], first: copies(4)[0], after: copies(5)[0], latest: true }]);
  });
});
