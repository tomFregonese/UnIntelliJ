/** Messages between the Git tool window (log) webview and the extension. Pure types. */
import type { RebaseEntry } from './historyRewriteLogic';
import type { ChangedFile, GraphRow } from './logLogic';

export interface LogFilters {
  text: string;
  /** `all`, `HEAD` or a local or remote branch name (`origin/main`). */
  branch: string;
  /** `all` or an author name. */
  author: string;
  /** `all` or a number of days. */
  since: string;
  /** Repository-relative path for file history, empty for the whole repository. */
  path: string;
}

/** IntelliJ opens the log on the current branch (HEAD); All is one click away. */
export const DEFAULT_FILTERS: LogFilters = { text: '', branch: 'HEAD', author: 'all', since: 'all', path: '' };

export interface RefLabel {
  name: string;
  kind: 'head' | 'local' | 'remote' | 'tag';
}

export interface CommitRow {
  hash: string;
  subject: string;
  author: string;
  date: string;
  refs: RefLabel[];
}

export interface CommitDetails {
  hash: string;
  author: string;
  email: string;
  date: string;
  message: string;
  files: ChangedFile[];
  icons?: FileIcons;
}

/** Webview URIs of the New UI file icons, by file name, for dark and light themes. */
export type FileIcons = Record<string, { dark: string; light: string }>;

/** What changed from one commit to another (Compare Versions). */
export interface Comparison {
  from: string;
  to: string;
  files: ChangedFile[];
  icons?: FileIcons;
}

export type ToGitLog =
  | { type: 'log'; commits: CommitRow[]; graph: GraphRow[]; branches: string[]; remoteBranches: string[]; /** The checked-out branch (none when HEAD is detached). */ current?: string; authors: string[]; filters: LogFilters; hasMore: boolean }
  | { type: 'details'; details: CommitDetails }
  | { type: 'comparison'; comparison: Comparison }
  /** Opens the message editor: Edit Commit Message (one commit) or Squash Commits (several, newest first). */
  | { type: 'editMessage'; hashes: string[]; message: string; pushed: boolean }
  /** The edited message is applied. */
  | { type: 'messageSaved' }
  /** Opens the interactive rebase, oldest commit first. */
  | { type: 'editRebase'; entries: RebaseEntry[]; pushed: boolean }
  /** The rebase is over, or stopped on conflicts. */
  | { type: 'rebased' }
  | { type: 'unavailable'; reason: string };

export type FromGitLog =
  | { type: 'ready' }
  | { type: 'filter'; filters: LogFilters }
  | { type: 'select'; hash: string }
  | { type: 'openDiff'; /** The parent of `hash` by default. */ from?: string; hash: string; file: ChangedFile }
  | { type: 'loadMore' }
  | { type: 'startEditMessage'; hash: string }
  | { type: 'saveMessage'; hashes: string[]; message: string }
  | { type: 'rebase'; entries: RebaseEntry[] }
  | { type: 'refresh' };

/** Context of commit rows for VS Code's native webview context menu. */
export interface CommitContext {
  /** `commits` when several are selected; `last commit` for the one Undo Commit applies to. */
  webviewSection: 'commit' | 'last commit' | 'commits';
  hash: string;
  /** Every selected commit, newest first. */
  hashes: string[];
  /** Exactly two commits are selected: they can be compared. */
  comparable: boolean;
  preventDefaultContextMenuItems: true;
}

/** Classifies a `git log --format=%D` decoration, given the repository's remote names. */
export function classifyRef(ref: string, remotes: readonly string[]): RefLabel[] {
  if (ref.startsWith('HEAD -> ')) {
    return [{ name: ref.slice('HEAD -> '.length), kind: 'head' }];
  }
  if (ref === 'HEAD') {
    return [{ name: 'HEAD', kind: 'head' }];
  }
  if (ref.startsWith('tag: ')) {
    return [{ name: ref.slice('tag: '.length), kind: 'tag' }];
  }
  if (ref.endsWith('/HEAD')) {
    return [];
  }
  return [{ name: ref, kind: remotes.some((remote) => ref.startsWith(`${remote}/`)) ? 'remote' : 'local' }];
}
