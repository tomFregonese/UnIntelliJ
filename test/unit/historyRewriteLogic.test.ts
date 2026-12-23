import { describe, expect, it } from 'vitest';
import { squashMessage, squashTodo } from '../../src/vcs/historyRewriteLogic';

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
