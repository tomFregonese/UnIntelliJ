/** The stashes of a repository, from `git stash list`. Pure: no `vscode` import. */

export interface Stash {
  hash: string;
  /** What was typed when stashing; the commit it started from when nothing was. */
  message: string;
  branch: string;
  relativeDate: string;
  /** Unversioned files were stashed too: they are in a third parent. */
  hasUntracked: boolean;
}

/** One stash per line, latest first: a line's position is its number in `stash@{n}`. */
export const STASH_FORMAT = ['%H', '%P', '%cr', '%gs'].join('%x00');

export function parseStashes(output: string): Stash[] {
  return output
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [hash, parents, relativeDate, subject] = line.split('\0');
      // `On main: message`, or `WIP on main: 1a2b3c4 Last commit` without a message.
      const named = /^(?:WIP on|On) (.+?): (.*)$/.exec(subject);
      return { hash, message: named?.[2] ?? subject, branch: named?.[1] ?? '', relativeDate, hasUntracked: parents.split(' ').length > 2 };
    });
}
