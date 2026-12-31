import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ChangedFile } from './logLogic';
import { MODAL_GROUP } from '../window/modalWindows';
import { VcsService } from './vcsService';

interface DiffOptions {
  /** In the middle of the window. */
  modal?: boolean;
  /** The keyboard stays where it is. */
  preserveFocus?: boolean;
  /** Of the repository, when it may not be the current one. */
  root?: vscode.Uri;
  /** What the title calls the two sides. */
  names?: readonly [string, string];
}

/** The change of a file between two commits: a diff, or the file alone when it was added or deleted. */
export async function openCommitDiff(vcs: VcsService, before: string, after: string, file: ChangedFile, { modal = false, preserveFocus = false, root = vcs.repository?.rootUri, names }: DiffOptions = {}): Promise<void> {
  const api = vcs.gitApi;
  if (!api || !root) {
    return;
  }
  const left = api.toGitUri(vscode.Uri.joinPath(root, file.oldPath ?? file.path), before);
  const right = api.toGitUri(vscode.Uri.joinPath(root, file.path), after);
  const short = (ref: string) => ref.replace(/^refs\/heads\//, '').replace(/[0-9a-f]{40}/, (hash) => hash.slice(0, 8));
  const [from, to] = names ?? [short(before), short(after)];
  // A group must be named: VS Code opens another one, on the side, when none is.
  const where = [modal ? MODAL_GROUP : vscode.ViewColumn.Active, { preview: true, preserveFocus }];
  if (file.status === 'A' || file.status === 'D') {
    await vscode.commands.executeCommand('_workbench.open', file.status === 'A' ? right : left, where);
  } else {
    await vscode.commands.executeCommand('_workbench.diff', left, right, `${path.basename(file.path)} (${from} ↔ ${to})`, where);
  }
}
