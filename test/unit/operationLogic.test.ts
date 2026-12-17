import { describe, expect, it } from 'vitest';
import { GIT_STATUS } from '../../src/vcs/changesLogic';
import { acceptAction, canSkip, conflictSides, detectOperation, gitSide, operationArgs, rebasedBranch } from '../../src/vcs/operationLogic';

const present = (...names: string[]) => new Set(names);

describe('detectOperation', () => {
  it('finds nothing in a quiet repository', () => {
    expect(detectOperation(present())).toBeUndefined();
  });

  it('recognizes each operation by its marker', () => {
    expect(detectOperation(present('MERGE_HEAD'))).toBe('merge');
    expect(detectOperation(present('CHERRY_PICK_HEAD'))).toBe('cherry-pick');
    expect(detectOperation(present('REVERT_HEAD'))).toBe('revert');
    expect(detectOperation(present('rebase-merge'))).toBe('rebase');
    expect(detectOperation(present('rebase-apply'))).toBe('rebase');
  });

  it('calls a rebase a rebase even when one of its commits leaves a CHERRY_PICK_HEAD', () => {
    expect(detectOperation(present('rebase-merge', 'CHERRY_PICK_HEAD'))).toBe('rebase');
  });
});

describe('operation commands', () => {
  it('continues, skips and aborts with the operation\'s own command', () => {
    expect(operationArgs('rebase', 'continue')).toEqual(['rebase', '--continue']);
    expect(operationArgs('cherry-pick', 'abort')).toEqual(['cherry-pick', '--abort']);
    expect(operationArgs('revert', 'skip')).toEqual(['revert', '--skip']);
    expect(operationArgs('merge', 'abort')).toEqual(['merge', '--abort']);
  });

  it('cannot skip a merge', () => {
    expect(canSkip('merge')).toBe(false);
    expect(canSkip('rebase')).toBe(true);
    expect(canSkip('cherry-pick')).toBe(true);
    expect(canSkip('revert')).toBe(true);
  });
});

describe('conflicts', () => {
  it('tells what each side did', () => {
    expect(conflictSides(GIT_STATUS.BOTH_MODIFIED)).toEqual({ yours: 'modified', theirs: 'modified' });
    expect(conflictSides(GIT_STATUS.DELETED_BY_US)).toEqual({ yours: 'deleted', theirs: 'modified' });
    expect(conflictSides(GIT_STATUS.DELETED_BY_THEM)).toEqual({ yours: 'modified', theirs: 'deleted' });
    expect(conflictSides(GIT_STATUS.ADDED_BY_US)).toEqual({ yours: 'added', theirs: 'none' });
    expect(conflictSides(GIT_STATUS.ADDED_BY_THEM)).toEqual({ yours: 'none', theirs: 'added' });
    expect(conflictSides(GIT_STATUS.BOTH_ADDED)).toEqual({ yours: 'added', theirs: 'added' });
    expect(conflictSides(GIT_STATUS.BOTH_DELETED)).toEqual({ yours: 'deleted', theirs: 'deleted' });
  });

  it('checks a side out, or removes the file when that side has none', () => {
    expect(acceptAction(GIT_STATUS.BOTH_MODIFIED, 'yours')).toBe('checkout');
    expect(acceptAction(GIT_STATUS.BOTH_ADDED, 'theirs')).toBe('checkout');
    expect(acceptAction(GIT_STATUS.DELETED_BY_US, 'yours')).toBe('remove');
    expect(acceptAction(GIT_STATUS.DELETED_BY_US, 'theirs')).toBe('checkout');
    expect(acceptAction(GIT_STATUS.DELETED_BY_THEM, 'theirs')).toBe('remove');
    expect(acceptAction(GIT_STATUS.ADDED_BY_THEM, 'yours')).toBe('remove');
    expect(acceptAction(GIT_STATUS.ADDED_BY_US, 'theirs')).toBe('remove');
    expect(acceptAction(GIT_STATUS.BOTH_DELETED, 'yours')).toBe('remove');
  });

  it('maps yours to git\'s --ours', () => {
    expect(gitSide('yours')).toBe('--ours');
    expect(gitSide('theirs')).toBe('--theirs');
  });
});

describe('rebasedBranch', () => {
  it('reads the branch from head-name', () => {
    expect(rebasedBranch('refs/heads/feature/login\n')).toBe('feature/login');
  });

  it('has no branch for a detached HEAD', () => {
    expect(rebasedBranch('detached HEAD\n')).toBeUndefined();
    expect(rebasedBranch('')).toBeUndefined();
  });
});
