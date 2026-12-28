/** Messages between the Usages window and its page. Pure: no `vscode` import. */
import type { Segment } from './codeColorsLogic';

export interface UsageRow {
  /** File icon, as a data URI. */
  icon: string;
  segments: Segment[];
  /** Where the usage is in the line of code. */
  match?: [number, number];
  file: string;
  line: string;
  path: string;
  test: boolean;
}

/** Also what Islands+ draws at the caret (`media/islands-plus/islands.js`). */
export interface UsagesMessage {
  type: 'usages';
  id: number;
  title: string;
  symbol: string;
  scope: string;
  count: string;
  empty: string;
  rows: UsageRow[];
  selected: number;
}

export type FromUsagesPage = { type: 'open'; id: number; index: number; toSide: boolean };
