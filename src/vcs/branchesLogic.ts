/** Branch listing for the IntelliJ branches popup. Pure: no `vscode` import. */
import { t } from '../i18n/i18n';

export interface BranchInfo {
  /** Short name: `main`, `origin/main`. */
  name: string;
  remote: boolean;
  /** Remote name for remote branches. */
  remoteName?: string;
  upstream?: string;
  ahead: number;
  behind: number;
  /** Unix seconds of the last commit, for "Recent". */
  date: number;
}

/** Format for `git for-each-ref`, fields separated by NUL. */
export const REF_FORMAT = '%(refname)%00%(refname:short)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(committerdate:unix)';

/**
 * `git for-each-ref` output of `refs`, skipping refs whose commit is missing: Git aborts the whole
 * listing on the first one, IntelliJ just leaves such branches out. `run` lists the given refs; it
 * is retried on halves of a failing batch down to single refs. Git's message is not relied on (it
 * is sometimes garbage for this error); when every ref fails, the first error is thrown.
 */
export async function listRefsSkippingBroken(refs: readonly string[], run: (refs: readonly string[]) => Promise<string>, batch = 50): Promise<{ output: string; skipped: string[] }> {
  const skipped: string[] = [];
  let firstError: unknown;
  const list = async (part: readonly string[]): Promise<string> => {
    if (part.length === 0) {
      return '';
    }
    try {
      return await run(part);
    } catch (error) {
      firstError ??= error;
      if (part.length === 1) {
        skipped.push(part[0]);
        return '';
      }
      const middle = Math.ceil(part.length / 2);
      return (await list(part.slice(0, middle))) + (await list(part.slice(middle)));
    }
  };
  let output = '';
  for (let i = 0; i < refs.length; i += batch) {
    output += await list(refs.slice(i, i + batch));
  }
  if (refs.length > 0 && skipped.length === refs.length) {
    throw firstError;
  }
  return { output, skipped };
}

export function parseRefs(output: string): BranchInfo[] {
  const branches: BranchInfo[] = [];
  for (const line of output.split('\n')) {
    if (!line.trim()) {
      continue;
    }
    const [refname, short, upstream, track, date] = line.split('\0');
    const remote = refname.startsWith('refs/remotes/');
    if (remote && refname.endsWith('/HEAD')) {
      continue;
    }
    const ahead = Number(/ahead (\d+)/.exec(track ?? '')?.[1] ?? 0);
    const behind = Number(/behind (\d+)/.exec(track ?? '')?.[1] ?? 0);
    branches.push({
      name: short,
      remote,
      ...(remote && { remoteName: refname.split('/')[2] }),
      ...(upstream && { upstream }),
      ahead,
      behind,
      date: Number(date) || 0,
    });
  }
  return branches;
}

/** Local name to create when checking out a remote branch: `origin/feature/x` → `feature/x`. */
export function localNameForRemote(remoteBranch: string): string {
  const slash = remoteBranch.indexOf('/');
  return slash >= 0 ? remoteBranch.slice(slash + 1) : remoteBranch;
}

/** Git refname check (subset of `git check-ref-format --branch`). */
export function validateBranchName(name: string): string | undefined {
  if (!name.trim()) {
    return t('Branch name is required');
  }
  if (/[\s~^:?*[\\]|\.\.|@\{|\/\/|^[-/.]|[/.]$|\.lock$/.test(name)) {
    return t('\'{0}\' is not a valid branch name', name);
  }
  return undefined;
}

/** `git` arguments that create a branch, from HEAD or from `from`. */
export const newBranchArgs = (name: string, checkout: boolean, from?: string): string[] => [...(checkout ? ['checkout', '-b'] : ['branch']), name, ...(from ? [from] : [])];

export interface CommitInfo {
  hash: string;
  subject: string;
  author: string;
  relativeDate: string;
}

export const COMMIT_FORMAT = '%H%x00%s%x00%an%x00%ar';

export function parseCommits(output: string): CommitInfo[] {
  return output
    .split('\n')
    .filter((l) => l.includes('\0'))
    .map((line) => {
      const [hash, subject, author, relativeDate] = line.split('\0');
      return { hash, subject, author, relativeDate };
    });
}

/** Longest branch name shown whole by the branch widget (IntelliJ cuts long names too). */
export const MAX_WIDGET_BRANCH = 28;

/** Branch name for the widget: long names keep their start, then `…` (full name in the tooltip and the popup). */
export function widgetBranchName(name: string, max = MAX_WIDGET_BRANCH): string {
  return name.length <= max ? name : `${name.slice(0, max - 1).trimEnd()}…`;
}

/** Names the stash of the changes left on a branch. */
export const leftMessage = (branch: string): string => `UnIntelliJ: left on ${branch}`;

/** The rank of the last changes left on `branch`, in what `git stash list --format=%gs` writes ("On main: <message>"). */
export function leftStash(list: string, branch: string): number | undefined {
  const index = list.split('\n').findIndex((line) => line.replace(/^On .*?: /, '') === leftMessage(branch));
  return index < 0 ? undefined : index;
}

/** Whether Git refused a checkout that would overwrite changes of tracked files. */
export const isBlockedByChanges = (error: string): boolean => /local changes to the following files would be overwritten/i.test(error);
