/**
 * Git operations that stop on conflicts (merge, rebase, cherry-pick, revert) and the conflicted
 * files they leave. Pure: no `vscode` import.
 */
import { GIT_STATUS } from './changesLogic';

export type OperationKind = 'merge' | 'rebase' | 'cherry-pick' | 'revert';
export type OperationAction = 'continue' | 'abort' | 'skip';

/** Entries of the git directory that tell an operation is under way. */
export const OPERATION_MARKERS = ['rebase-merge', 'rebase-apply', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'MERGE_HEAD'] as const;

/**
 * The operation under way, from the entries of the git directory. A rebase wins: it replays commits
 * and leaves a CHERRY_PICK_HEAD of its own while one of them conflicts.
 */
export function detectOperation(present: ReadonlySet<string>): OperationKind | undefined {
  if (present.has('rebase-merge') || present.has('rebase-apply')) {
    return 'rebase';
  }
  if (present.has('CHERRY_PICK_HEAD')) {
    return 'cherry-pick';
  }
  if (present.has('REVERT_HEAD')) {
    return 'revert';
  }
  return present.has('MERGE_HEAD') ? 'merge' : undefined;
}

/** `git merge --skip` does not exist. */
export function canSkip(kind: OperationKind): boolean {
  return kind !== 'merge';
}

export function operationArgs(kind: OperationKind, action: OperationAction): string[] {
  return [kind, `--${action}`];
}

/** What each side did to a conflicted file. */
export type SideChange = 'modified' | 'added' | 'deleted' | 'none';

export interface ConflictSides {
  /** The branch checked out (during a rebase: the branch rebased onto). */
  yours: SideChange;
  /** The other branch (during a rebase: your own commits). */
  theirs: SideChange;
}

/** Numeric `Status` of the Git extension API (changesLogic's GIT_STATUS) → what each side did. */
export function conflictSides(status: number): ConflictSides {
  switch (status) {
    case GIT_STATUS.ADDED_BY_US:
      return { yours: 'added', theirs: 'none' };
    case GIT_STATUS.ADDED_BY_THEM:
      return { yours: 'none', theirs: 'added' };
    case GIT_STATUS.DELETED_BY_US:
      return { yours: 'deleted', theirs: 'modified' };
    case GIT_STATUS.DELETED_BY_THEM:
      return { yours: 'modified', theirs: 'deleted' };
    case GIT_STATUS.BOTH_ADDED:
      return { yours: 'added', theirs: 'added' };
    case GIT_STATUS.BOTH_DELETED:
      return { yours: 'deleted', theirs: 'deleted' };
    default:
      return { yours: 'modified', theirs: 'modified' };
  }
}

export type Side = 'yours' | 'theirs';

/**
 * Taking a side: the file is checked out from it, or removed when that side has no such file
 * (`git checkout --ours` fails on a path the side deleted or never had).
 */
export function acceptAction(status: number, side: Side): 'checkout' | 'remove' {
  const change = conflictSides(status)[side];
  return change === 'deleted' || change === 'none' ? 'remove' : 'checkout';
}

/** Git's own name of a side: `--ours` is the checked-out branch. */
export function gitSide(side: Side): '--ours' | '--theirs' {
  return side === 'yours' ? '--ours' : '--theirs';
}

/** The branch a rebase is replaying, from the `head-name` file of its directory (`refs/heads/feature`). */
export function rebasedBranch(headName: string): string | undefined {
  const name = headName.trim().replace(/^refs\/heads\//, '');
  return name && name !== 'detached HEAD' ? name : undefined;
}
