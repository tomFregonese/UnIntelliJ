/** Messages between the Commit tool window webview and the extension. Pure types. */
import type { FileStatus } from './changesLogic';

export interface FileItem {
  path: string;
  name: string;
  /** Directory relative to the repository root. */
  dir: string;
  status: FileStatus;
  /** Webview URIs of the New UI file icon, for dark and light themes. */
  icon?: { dark: string; light: string };
}

/** A commit the Amend list offers, newest first; the first one is HEAD. */
export interface AmendTarget {
  hash: string;
  short: string;
  subject: string;
  /** Full message, put in the message box when the commit is picked. */
  message: string;
  /** Relative date ("2 hours ago"). */
  date: string;
  /** On a remote: amending it needs a force push. */
  pushed: boolean;
}

export interface ChangelistItem {
  id: string;
  name: string;
  active: boolean;
  files: FileItem[];
}

export interface CommitViewState {
  available: boolean;
  /** Why the view is empty (no Git, no repository). */
  reason?: string;
  repository?: string;
  branch?: string;
  changelistsEnabled: boolean;
  lists: ChangelistItem[];
  unversioned: FileItem[];
  /** Files in conflict (IntelliJ's "Merge Conflicts" node): resolved before they can be committed. */
  conflicts: FileItem[];
  /** Commit shortcut of the active keymap, shown on the button. */
  commitShortcut?: string;
}

export type FromCommitView =
  | { type: 'ready' }
  /** `amendTarget`: the commit to amend, HEAD when absent. */
  | { type: 'commit'; paths: string[]; message: string; amend: boolean; amendTarget?: string; push: boolean }
  | { type: 'amend'; enabled: boolean; message: string }
  | { type: 'diff'; path: string }
  /** Single click / arrow keys: diff in the editor, focus stays in the Commit tool window. */
  | { type: 'preview'; path: string }
  /** Answer to `jumpToSource`. */
  | { type: 'openSource'; paths: string[] }
  | { type: 'refresh' }
  | { type: 'rollback'; paths: string[] }
  | { type: 'newChangelist' }
  /** Opens the Conflicts dialog, on `path` when given (its merge editor). */
  | { type: 'resolve'; path?: string };

export type ToCommitView =
  | { type: 'state'; state: CommitViewState }
  | { type: 'setMessage'; message: string }
  | { type: 'amendTargets'; targets: AmendTarget[] }
  | { type: 'committed' }
  | { type: 'focusMessage' }
  /** F4: the page knows which files are selected. */
  | { type: 'jumpToSource' }
  /** Same as the Commit and Push button. */
  | { type: 'commitAndPush' }
  | { type: 'busy'; busy: boolean };

/** Context attached to rows for VS Code's native webview context menu (data-vscode-context). */
export interface RowContext {
  webviewSection: 'file' | 'changelist' | 'unversioned';
  /** Selected paths when the row is part of the selection, else the row's path. */
  paths?: string[];
  changelistId?: string;
  preventDefaultContextMenuItems: true;
}
