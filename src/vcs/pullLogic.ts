/** How IntelliJ's Pull dialog brings remote commits into the current branch. Pure: no `vscode` import. */

export type PullMethod = 'merge' | 'rebase' | 'ff-only' | 'no-ff' | 'squash' | 'no-commit';

/** The git command for `ref`, already fetched. */
export function pullArgs(method: PullMethod, ref: string): string[] {
  switch (method) {
    case 'rebase':
      return ['rebase', '--autostash', ref];
    case 'merge':
      return ['merge', '--autostash', '--no-edit', ref];
    // Both leave the commit to the user, without --autostash: git would keep the local changes away until that commit.
    case 'no-commit':
      // Without --no-ff, git would move the branch when it can, and leave nothing to commit.
      return ['merge', '--no-ff', '--no-commit', ref];
    case 'squash':
      return ['merge', '--squash', ref];
    default:
      return ['merge', '--autostash', '--no-edit', `--${method}`, ref];
  }
}

export interface RemoteBranch {
  remote: string;
  branch: string;
}

/** Remote branches to pull from (`origin/a/b`), the one the current branch tracks first, then the one of the same name. */
export function pullSources(names: readonly string[], remotes: readonly string[], current: string, upstream: string | undefined): RemoteBranch[] {
  const branches = names.flatMap((name) => {
    // The longest remote name: one remote may be called `team` and another `team/fork`.
    const remote = remotes.filter((r) => name.startsWith(`${r}/`)).sort((a, b) => b.length - a.length)[0];
    const branch = remote && name.slice(remote.length + 1);
    return branch && branch !== 'HEAD' ? [{ remote, branch }] : [];
  });
  const rank = (b: RemoteBranch) => (`${b.remote}/${b.branch}` === upstream ? 0 : b.branch === current ? 1 : 2);
  return branches.sort((a, b) => rank(a) - rank(b));
}
