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

/** What the Commit window shows of a changed block of a file. */
export interface PartItem {
  key: string;
  /** Line of the file as it is on disk where the part starts, 1-based. */
  line: number;
  added: number;
  removed: number;
  /** The first line that says something. */
  text: string;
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
  /** `parts`: for the files committed in part, the keys of the parts to commit. */
  | { type: 'commit'; paths: string[]; parts?: Record<string, string[]>; message: string; amend: boolean; amendTarget?: string; push: boolean }
  | { type: 'amend'; enabled: boolean; message: string }
  | { type: 'diff'; path: string }
  /** Single click / arrow keys: diff in the editor, focus stays in the Commit tool window. */
  | { type: 'preview'; path: string; line?: number }
  /** The changed parts of these files are shown: send them. */
  | { type: 'parts'; paths: string[] }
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
  | { type: 'parts'; path: string; parts: PartItem[] }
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
