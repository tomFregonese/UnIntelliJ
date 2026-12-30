/** Messages between the Push Commits window and its page, and what they are made from. Pure: no `vscode` import. */
import type { BranchInfo } from './branchesLogic';
import type { FromCommitPane, MoreCommits, PaneDetails } from './commitPaneProtocol';

export interface PushCommit {
  hash: string;
  subject: string;
  author: string;
  relativeDate: string;
  /** Outgoing: another branch of the remote has it already. Incoming: the branch has the same change, in a commit of its own. */
  known: boolean;
}

export interface PushTarget {
  branch: string;
  remote: string;
  /** Not on the remote yet. */
  isNew: boolean;
  setUpstream: boolean;
  /** The branch it follows when that is another one (`origin/develop`): what the arrows beside its name compare with. */
  follows?: string;
  /** One for each remote, when the branch follows none and there are several: the user chooses. */
  choices?: PushTarget[];
}

/** `git push <remote> <branch>`: to the branch of the same name, whatever branch it follows. */
export function pushTarget(branch: string, remote: string, branches: readonly BranchInfo[]): PushTarget {
  const upstream = branches.find((b) => !b.remote && b.name === branch)?.upstream;
  const name = `${remote}/${branch}`;
  return { branch, remote, isNew: !branches.some((b) => b.remote && b.name === name), setUpstream: !upstream, ...(upstream && upstream !== name && { follows: upstream }) };
}

/** For a branch that follows none: to `origin`, git's own default, until the user chooses another remote. */
export function firstPushTarget(branch: string, remotes: readonly string[], branches: readonly BranchInfo[]): PushTarget {
  const choices = remotes.map((remote) => pushTarget(branch, remote, branches));
  const target = choices.find(({ remote }) => remote === 'origin') ?? choices[0];
  return choices.length > 1 ? { ...target, choices } : target;
}

export interface PushSide {
  /** Newest first: the first ones, until more are asked for. */
  commits: PushCommit[];
  /** How many there are in all, and how many of them are `known`. */
  total: number;
  known: number;
}

export interface PushState extends PushTarget {
  type: 'state';
  /** The outgoing commits, then those on the remote branch only: a push is refused, a force push removes them. */
  sides: [PushSide, PushSide];
  /** The commit whose files are shown (all of them when undefined). */
  selected?: string;
}

export type ToPushPage = PushState | MoreCommits<PushCommit> | PaneDetails;
export type FromPushPage = FromCommitPane | { type: 'remote'; remote: string } | { type: 'push' } | { type: 'force' };
