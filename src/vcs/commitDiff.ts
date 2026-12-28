import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ChangedFile } from './logLogic';
import { MODAL_GROUP } from '../window/modalWindows';
import { VcsService } from './vcsService';

/** The change of a file between two commits: a diff, or the file alone when it was added or deleted. `modal`: in the middle of the window. */
export async function openCommitDiff(vcs: VcsService, before: string, after: string, file: ChangedFile, modal = false): Promise<void> {
  const api = vcs.gitApi;
  const root = vcs.repository?.rootUri;
  if (!api || !root) {
    return;
  }
  const left = api.toGitUri(vscode.Uri.joinPath(root, file.oldPath ?? file.path), before);
  const right = api.toGitUri(vscode.Uri.joinPath(root, file.path), after);
  const short = (ref: string) => ref.replace(/^refs\/heads\//, '').replace(/[0-9a-f]{40}/, (hash) => hash.slice(0, 8));
  const where = modal ? [MODAL_GROUP, { preview: true }] : [undefined, { preview: true }];
  if (file.status === 'A' || file.status === 'D') {
    await vscode.commands.executeCommand('_workbench.open', file.status === 'A' ? right : left, where);
  } else {
    await vscode.commands.executeCommand('_workbench.diff', left, right, `${path.basename(file.path)} (${short(before)} ↔ ${short(after)})`, where);
  }
}
