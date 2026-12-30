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
  /** Test code: on a green background. */
  test?: boolean;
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
  | { type: 'commit'; paths: string[]; message: string; amend: boolean; amendTarget?: string; optimizeImports: boolean; push: boolean }
  | { type: 'amend'; enabled: boolean; message: string }
  | { type: 'diff'; path: string }
  /** Click, checkbox or arrow keys: when the editor shows a diff, it changes to this file; the focus stays in the Commit tool window. */
  | { type: 'preview'; path: string }
  | { type: 'refresh' }
  | { type: 'rollback'; paths: string[] }
  | { type: 'newChangelist' }
  /** Opens the Conflicts dialog, on `path` when given (its merge editor). */
  | { type: 'resolve'; path?: string };

export type ToCommitView =
  | { type: 'state'; state: CommitViewState }
  | { type: 'setMessage'; message: string; onlyIfEmpty?: boolean }
  | { type: 'amendTargets'; targets: AmendTarget[] }
  | { type: 'committed' }
  | { type: 'focusMessage' }
  | { type: 'busy'; busy: boolean };

/** Context attached to rows for VS Code's native webview context menu (data-vscode-context). */
export interface RowContext {
  webviewSection: 'file' | 'changelist' | 'unversioned';
  /** Selected paths when the row is part of the selection, else the row's path. */
  paths?: string[];
  changelistId?: string;
  preventDefaultContextMenuItems: true;
}
