import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { showGitError } from './gitErrors';
import { parseTree } from './repositoryAtRevisionLogic';
import { VcsService } from './vcsService';

/** IntelliJ's Show Repository at Revision (Git log): every file as it was at the chosen commit, opened read-only. */
export function registerRepositoryAtRevision(vcs: VcsService, log: vscode.LogOutputChannel): vscode.Disposable {
  return vscode.commands.registerCommand('unintellij.git.showAtRevision', async (ctx: { hash: string }) => {
    try {
      await showAtRevision(vcs, ctx.hash);
    } catch (error) {
      void showGitError(error, log);
    }
  });
}

async function showAtRevision(vcs: VcsService, hash: string): Promise<void> {
  const revision = hash.slice(0, 8);
  const root = vcs.repository!.rootUri;
  const files = vcs.git(['ls-tree', '-r', '-z', '--full-tree', hash], false).then((output) =>
    parseTree(output).map((file) => {
      const folder = path.posix.dirname(file);
      return { label: path.posix.basename(file), description: folder === '.' ? '' : folder, file };
    }),
  );
  const chosen = await vscode.window.showQuickPick(files, {
    title: t('Repository at {0}', revision),
    placeHolder: t('File to open as it was at this revision'),
    matchOnDescription: true,
  });
  if (chosen) {
    const uri = vcs.gitApi!.toGitUri(vscode.Uri.joinPath(root, chosen.file), hash);
    await vscode.commands.executeCommand('vscode.open', uri, {}, `${chosen.label} (${revision})`);
  }
}
