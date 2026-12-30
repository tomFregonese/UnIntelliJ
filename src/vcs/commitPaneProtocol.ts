/** What the pages with commits and their files (Push Commits, Compare Branches) share. Pure types. */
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

export type FromCommitPane = { type: 'select'; hash?: string } | { type: 'openDiff'; hash?: string; file: ChangedFile };
