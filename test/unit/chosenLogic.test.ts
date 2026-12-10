import { describe, expect, it } from 'vitest';
import { chosenAfterRename, chosenFor, chosenScore, MAX_ENTRIES, normalizeQuery, recordChoice } from '../../src/search/chosenLogic';

const DAY = 24 * 60 * 60 * 1000;
const file = (name: string) => ({ key: `file:file:///p/${name}`, kind: 'file' as const, label: name, uri: `file:///p/${name}` });

describe('Search Everywhere: chosen results', () => {
  it('compares texts without case, extra spaces or position', () => {
    expect(normalizeQuery('  User  Service:12:3 ')).toBe('user service');
    expect(normalizeQuery('   ')).toBe('');
  });

  it('ranks what was chosen for this text first, then for texts it starts or continues', () => {
    let entries = recordChoice([], file('UserService.java'), 'usersvc', 0);
    entries = recordChoice(entries, file('UserController.java'), 'userc', 0);
    entries = recordChoice(entries, file('Users.ts'), 'u', 0);
    // Both chosen for a text starting with "user": the latest choice first.
    expect(chosenFor(entries, 'user', 0).map((e) => e.label)).toEqual(['UserController.java', 'UserService.java', 'Users.ts']);
    expect(chosenFor(entries, 'userc', 0).map((e) => e.label)).toEqual(['UserController.java', 'Users.ts']);
    expect(chosenFor(entries, 'order', 0)).toEqual([]);
    expect(chosenFor(entries, '', 0)).toEqual([]);
  });

  it('prefers the result chosen more often, and more recently', () => {
    let entries = recordChoice([], file('A.java'), 'svc', 0);
    entries = recordChoice(entries, file('B.java'), 'svc', 0);
    entries = recordChoice(entries, file('A.java'), 'svc', 0);
    expect(chosenFor(entries, 'svc', 0).map((e) => e.label)).toEqual(['A.java', 'B.java']);
    // A month later, B chosen once more today beats A chosen twice a month ago.
    entries = recordChoice(entries, file('B.java'), 'svc', 30 * DAY);
    expect(chosenFor(entries, 'svc', 30 * DAY).map((e) => e.label)).toEqual(['B.java', 'A.java']);
    expect(chosenScore(entries.find((e) => e.label === 'A.java')!, 'SVC', 30 * DAY)).toBeGreaterThan(0);
  });

  it('keeps one entry per result, the latest first, bounded', () => {
    let entries = recordChoice([], file('A.java'), 'a', 0);
    entries = recordChoice(entries, { ...file('A.java'), label: 'A.java' }, 'aj', 1);
    expect(entries).toHaveLength(1);
    expect(entries[0].queries.map((q) => q.query)).toEqual(['aj', 'a']);
    expect(recordChoice(entries, file('B.java'), '   ', 2)).toHaveLength(1);
    for (let i = 0; i < MAX_ENTRIES + 10; i++) {
      entries = recordChoice(entries, file(`F${i}.java`), 'f', i);
    }
    expect(entries).toHaveLength(MAX_ENTRIES);
    expect(entries[0].label).toBe(`F${MAX_ENTRIES + 9}.java`);
  });

  it('follows renamed files and folders, forgets deleted ones', () => {
    const entries = [recordChoice([], file('a/X.java'), 'x', 0)[0], recordChoice([], file('b/Y.java'), 'y', 0)[0]];
    const renamed = chosenAfterRename(entries, 'file:///p/a', 'file:///p/z');
    expect(renamed.map((e) => [e.key, e.uri])).toEqual([
      ['file:file:///p/z/X.java', 'file:///p/z/X.java'],
      ['file:file:///p/b/Y.java', 'file:///p/b/Y.java'],
    ]);
    expect(chosenAfterRename(entries, 'file:///p/b/Y.java', undefined).map((e) => e.label)).toEqual(['a/X.java']);
    // "a" is not a parent of "ab".
    expect(chosenAfterRename(entries, 'file:///p/a/X', undefined)).toHaveLength(2);
  });
});
