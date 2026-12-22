import { describe, expect, it } from 'vitest';
import { rebaseEntries, rebaseGroups, rebaseProblem, rebaseTodo, squashMessage, squashTodo, type RebaseAction } from '../../src/vcs/historyRewriteLogic';

describe('rewriting commits from the log', () => {
  it('gives one commit its new message and keeps the later ones', () => {
    expect(squashTodo(['a', 'b', 'c'], ['a'], 'm')).toBe('pick a\nfixup -C m\npick b\npick c\n');
  });

  it('folds commits that do not follow each other into the oldest', () => {
    expect(squashTodo(['a', 'b', 'c', 'd'], ['c', 'a'], 'm')).toBe('pick a\nfixup c\nfixup -C m\npick b\npick d\n');
  });

  it('joins the messages, the same one only once', () => {
    expect(squashMessage(['Add x\n\nBody\n', 'fix\n', 'fix\n', '\n'])).toBe('Add x\n\nBody\n\nfix');
  });
});

describe('interactive rebase', () => {
  const entry = (hash: string, action: RebaseAction, message = hash) => ({ hash, action, message });

  it('puts fixup! and squash! commits after their target', () => {
    const commits = ['Add cart', 'Add price', 'fixup! Add cart', 'squash! Add cart', 'fixup! fixup! Add cart', 'fixup! Unknown'].map((message, i) => ({ hash: String(i), message }));
    expect(rebaseEntries(commits).map((e) => `${e.action} ${e.hash}`)).toEqual(['pick 0', 'fixup 2', 'squash 3', 'fixup 4', 'pick 1', 'pick 5']);
  });

  it('folds, drops and gives the messages', () => {
    const entries = [entry('a', 'pick', 'A'), entry('x', 'drop'), entry('b', 'squash', 'B'), entry('c', 'fixup', 'C'), entry('d', 'reword', 'New D'), entry('e', 'pick')];
    expect(rebaseGroups(entries)).toEqual([{ hashes: ['a', 'b', 'c'], message: 'A\n\nB' }, { hashes: ['d'], message: 'New D' }, { hashes: ['e'] }]);
    expect(rebaseTodo(entries, ['m1', 'm2', undefined])).toBe('pick a\nfixup b\nfixup c\nfixup -C m1\npick d\nfixup -C m2\npick e\ndrop x\n');
  });

  it('a squash! commit adds only what it says itself', () => {
    expect(rebaseGroups([entry('a', 'pick', 'A'), entry('b', 'squash', 'squash! A')])).toEqual([{ hashes: ['a', 'b'] }]);
    expect(rebaseGroups([entry('a', 'pick', 'A'), entry('b', 'squash', 'squash! A\n\nMore')])[0].message).toBe('A\n\nMore');
  });

  it('says why it cannot start', () => {
    expect(rebaseProblem([entry('a', 'drop'), entry('b', 'fixup')])).toBe('nothing to fold into');
    expect(rebaseProblem([entry('a', 'drop')])).toBe('nothing kept');
    expect(rebaseProblem([entry('a', 'reword', ' ')])).toBe('empty message');
    expect(rebaseProblem([entry('a', 'pick'), entry('b', 'fixup')])).toBeUndefined();
  });
});
