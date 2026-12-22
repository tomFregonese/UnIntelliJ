import { describe, expect, it } from 'vitest';
import { pullArgs, pullSources } from '../../src/vcs/pullLogic';

describe('Pull', () => {
  it('lists the tracked branch first, then the one of the same name', () => {
    const names = ['origin/HEAD', 'origin/a', 'origin/feat/x', 'team/fork/feat/x', 'gone/b'];
    expect(pullSources(names, ['origin', 'team', 'team/fork'], 'feat/x', 'origin/a')).toEqual([
      { remote: 'origin', branch: 'a' },
      { remote: 'origin', branch: 'feat/x' },
      { remote: 'team/fork', branch: 'feat/x' },
    ]);
  });

  it('keeps local changes in place when the merge is left to commit', () => {
    expect(pullArgs('no-commit', 'origin/a')).toEqual(['merge', '--no-ff', '--no-commit', 'origin/a']);
    expect(pullArgs('squash', 'origin/a')).toEqual(['merge', '--squash', 'origin/a']);
    expect(pullArgs('ff-only', 'origin/a')).toEqual(['merge', '--autostash', '--no-edit', '--ff-only', 'origin/a']);
  });
});
