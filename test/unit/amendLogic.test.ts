import { describe, expect, it } from 'vitest';
import { fixupTodo, parseAmendTargets, sequenceEditor } from '../../src/vcs/amendLogic';

const record = (hash: string, parents: string, message: string) => `${hash}\x1f${hash.slice(0, 7)}\x1f${parents}\x1f2 hours ago\x1f${message}\n\x1e`;

describe('parseAmendTargets', () => {
  it('lists the commits newest first, with full message and pushed state', () => {
    const log = record('c3', 'c2', 'Third') + '\n' + record('c2', 'c1', 'Second\n\nBody\n# kept') + '\n' + record('c1', '', 'Root');
    const targets = parseAmendTargets(log, new Set(['c3']));
    expect(targets.map((t) => [t.hash, t.subject, t.pushed])).toEqual([
      ['c3', 'Third', false],
      ['c2', 'Second', true],
      ['c1', 'Root', true],
    ]);
    expect(targets[1].message).toBe('Second\n\nBody\n# kept');
  });

  it('stops at the first merge commit, which a rebase cannot keep', () => {
    const log = record('c3', 'c2', 'Third') + record('m', 'a b', 'Merge') + record('c1', '', 'Root');
    expect(parseAmendTargets(log, new Set()).map((t) => t.hash)).toEqual(['c3']);
  });
});

describe('fixupTodo', () => {
  it('folds the new commit into the target with its message, then replays the later commits', () => {
    expect(fixupTodo('aaa', 'fff', ['bbb', 'ccc'])).toBe('pick aaa\nfixup -C fff\npick bbb\npick ccc\n');
  });
});

describe('sequenceEditor', () => {
  it('copies our todo, with forward slashes and quotes escaped for sh', () => {
    expect(sequenceEditor('C:\\Users\\me\\AppData\\Local\\Temp\\x\\git-rebase-todo')).toBe("cp 'C:/Users/me/AppData/Local/Temp/x/git-rebase-todo'");
    expect(sequenceEditor("/tmp/it's/todo")).toBe("cp '/tmp/it'\\''s/todo'");
  });
});
