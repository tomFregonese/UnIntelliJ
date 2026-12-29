import type { IconPair } from '../search/fileIconTheme';
import type { ProjectMode } from './projectLogic';

/** Git status of a file, as IntelliJ shows it: Modified, Added, Deleted, Renamed, Unversioned, Conflict. */
export type GitStatus = 'M' | 'A' | 'D' | 'R' | 'U' | 'C';

/** A row of the Project view. `id` is the URI of a file or folder, `package:<name>` of a Java package. */
export interface ProjectNode {
  id: string;
  name: string;
  kind: 'file' | 'folder' | 'package' | 'message';
  /** Can be opened: folders and packages. */
  dir: boolean;
  /** Dimmed text after the name: the path of a module root, the folder of an open or changed file. */
  description?: string;
  /** Icons relative to the extension's `icons` folder. */
  icon?: IconPair;
  /** A workspace folder (shown with its path, cannot be deleted). */
  root?: boolean;
  /** Test code: on a green background. */
  test?: boolean;
}

export interface ProjectSnapshot {
  mode: ProjectMode;
  roots: ProjectNode[];
  /** Children of every open folder. */
  children: Record<string, ProjectNode[]>;
  /** Folders open: the webview has them open even before their children arrive. */
  open: string[];
}

export interface GitDecorations {
  /** URI → status of the changed files. */
  statuses: Record<string, GitStatus>;
  /** URIs of the ignored files and folders (a folder stands for everything in it). */
  ignored: string[];
}

export type ToProjectView =
  | { type: 'snapshot'; snapshot: ProjectSnapshot; iconBase: string }
  /** Children of folders just opened (and of the folders open inside them); `open`: folders that Expand All opened. */
  | { type: 'children'; children: Record<string, ProjectNode[]>; open?: string[] }
  | { type: 'git'; git: GitDecorations }
  /** Select (and scroll to) these rows once the snapshot is shown; the first one gets the focus, in the middle with `center`. */
  | { type: 'select'; ids: string[]; center?: boolean }
  /** The tree could not be read: shown in place of the list, so that the view is never silently empty. */
  | { type: 'failed'; message: string };

export type FromProjectView =
  | { type: 'ready' }
  /** The page itself failed (an uncaught error): written to the UnIntelliJ output. */
  | { type: 'error'; message: string }
  | { type: 'open'; id: string }
  | { type: 'expand'; id: string; open: boolean }
  | { type: 'select'; ids: string[] }
  | { type: 'move'; ids: string[]; target: string }
  /** The list has the keyboard focus or lost it: the Project shortcuts (cut, copy, paste…) apply only while it has. */
  | { type: 'focus'; focused: boolean };

/** What VS Code gives the menu commands of a row (`data-vscode-context`). */
export interface ProjectContext {
  webviewSection: 'file' | 'folder' | 'other';
  /** Run Tests is offered: a folder, a package or a test file. */
  mayHaveTests: boolean;
  /** The rows the command applies to: the selection when the clicked row is part of it. */
  ids: string[];
  /** The clicked row is not in Git: unversioned or ignored. */
  notInGit: boolean;
  preventDefaultContextMenuItems: true;
}
