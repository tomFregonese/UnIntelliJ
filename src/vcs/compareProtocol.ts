/** Messages between the Compare Branches tab and its page. Pure types. */
import type { FromCommitPane, PaneCommit, PaneDetails } from './commitPaneProtocol';

export interface CompareSide {
  branch: string;
  /** Those that the other branch does not have, newest first: the first ones, until more are asked for. */
  commits: PaneCommit[];
  /** How many there are in all. */
  total: number;
}

export interface CompareState {
  type: 'state';
  /** The branch chosen, then the current one. */
  sides: [CompareSide, CompareSide];
}

export type ToComparePage = CompareState | { type: 'commits'; side: 0 | 1; commits: PaneCommit[] } | PaneDetails;
export type FromComparePage = FromCommitPane | { type: 'ready' } | { type: 'more'; side: 0 | 1 };
