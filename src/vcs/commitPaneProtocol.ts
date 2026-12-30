/** What the pages with commits and their files (Push Commits, Compare Branches) share. Pure: no `vscode` import. */
import type { ChangedFile } from './logLogic';

export interface PaneCommit {
  hash: string;
  subject: string;
  author: string;
  /** As shown. */
  date: string;
}

export interface PaneFile extends ChangedFile {
  /** Its icon, relative to the extension's `icons` folder. */
  icon: { dark: string; light: string };
}

/** Of a commit, or of all of them when `hash` is undefined. */
export interface PaneDetails {
  type: 'details';
  hash?: string;
  files: PaneFile[];
  message?: string;
}

/** The commits come in two lists, the first ones of each until more are asked for. */
export type PaneSide = 0 | 1;

/** How many are listed at first, then added each time. */
export const PAGE = 200;

/** The next ones of a list. */
export interface MoreCommits<Commit> {
  type: 'commits';
  side: PaneSide;
  commits: Commit[];
}

export type FromCommitPane = { type: 'select'; hash?: string } | { type: 'more'; side: PaneSide } | { type: 'openDiff'; hash?: string; file: ChangedFile };
