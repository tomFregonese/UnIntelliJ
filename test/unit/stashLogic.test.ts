import { describe, expect, it } from 'vitest';
import { parseStashes } from '../../src/vcs/stashLogic';

describe('parseStashes', () => {
  it('reads messages, branches and unversioned files', () => {
    const output = ['a1\0p1 p2 p3\x002 hours ago\0On feature/x: fix: the total', 'b2\0p1 p2\x003 days ago\0WIP on main: 1a2b3c4 Last commit', 'c3\0p1 p2\x004 days ago\0made by a tool', ''].join('\n');
    expect(parseStashes(output)).toEqual([
      { hash: 'a1', message: 'fix: the total', branch: 'feature/x', relativeDate: '2 hours ago', hasUntracked: true },
      { hash: 'b2', message: '1a2b3c4 Last commit', branch: 'main', relativeDate: '3 days ago', hasUntracked: false },
      { hash: 'c3', message: 'made by a tool', branch: '', relativeDate: '4 days ago', hasUntracked: false },
    ]);
    expect(parseStashes('')).toEqual([]);
  });
});
