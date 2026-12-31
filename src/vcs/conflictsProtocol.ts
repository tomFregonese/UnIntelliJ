/** Messages between the Conflicts dialog webview and the extension. Pure types. */
import type { OperationKind, Side, SideChange } from './operationLogic';

export interface ConflictRow {
  path: string;
  name: string;
  /** Directory relative to the repository root. */
  dir: string;
  yours: SideChange;
  theirs: SideChange;
  /** Both sides changed the file: the merge editor can combine them (else one side is taken). */
  mergeable: boolean;
  icon?: { dark: string; light: string };
}

export interface ConflictsModel {
  operation?: OperationKind;
  /** The conflicts are those of the changes taken along by a checkout, which can be aborted. */
  checkout?: boolean;
  files: ConflictRow[];
}

export type FromConflictsView =
  | { type: 'ready' }
  | { type: 'accept'; side: Side; paths: string[] }
  | { type: 'merge'; path: string }
  /** Of the operation under way, once there is no conflict left. */
  | { type: 'continue' }
  /** Of the operation under way, or of the checkout. */
  | { type: 'abort' };

export type ToConflictsView = { type: 'model'; model: ConflictsModel };
