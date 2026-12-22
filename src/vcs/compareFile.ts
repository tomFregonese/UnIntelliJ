import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { FILE_LOG_FORMAT, parseFileLog, parseRefs, Ref } from './compareLogic';
import type { VcsService } from './vcsService';

const MAX_REVISIONS = 300;

/** IntelliJ's Git › Compare with Branch or Tag… and Compare with Revision…, for the current file. */
export function registerCompareFile(vcs: VcsService): vscode.Disposable[] {
  const command = (id: string, compare: (vcs: VcsService, uri: vscode.Uri, relative: string) => Promise<void>) =>
    vscode.commands.registerCommand(id, async (uri?: vscode.Uri) => {
      const target = uri instanceof vscode.Uri ? uri : vscode.window.activeTextEditor?.document.uri;
      const root = vcs.repository?.rootUri.fsPath;
      const relative = root && target?.scheme === 'file' ? path.relative(root, target.fsPath) : '';
      if (!target || !relative || relative.startsWith('..')) {
        void vscode.window.showInformationMessage(t('This file is not in the Git repository.'));
        return;
      }
      await compare(vcs, target, relative.split(path.sep).join('/'));
    });
  return [command('unintellij.git.compareWithBranch', compareWithBranch), command('unintellij.git.compareWithRevision', compareWithRevision)];
}

async function compareWithBranch(vcs: VcsService, uri: vscode.Uri, relative: string): Promise<void> {
  const name = path.basename(uri.fsPath);
  const refs = parseRefs(await vcs.git(['for-each-ref', '--sort=-committerdate', '--format=%(refname)', 'refs/heads', 'refs/remotes', 'refs/tags'], false));
  const current = vcs.repository?.state.HEAD?.name;
  const titles: Record<Ref['kind'], string> = { branch: t('Local'), remote: t('Remote'), tag: t('Tags') };
  const items = refs
    .filter((ref) => ref.kind !== 'branch' || ref.name !== current)
    .flatMap((ref, i, all): (vscode.QuickPickItem & { ref?: string })[] => [
      ...(all[i - 1]?.kind === ref.kind ? [] : [{ label: titles[ref.kind], kind: vscode.QuickPickItemKind.Separator }]),
      { label: ref.name, iconPath: new vscode.ThemeIcon(ref.kind === 'tag' ? 'tag' : 'git-branch'), ref: ref.name },
    ]);
  if (items.length === 0) {
    void vscode.window.showInformationMessage(t('There is no other branch or tag.'));
    return;
  }
  const picked = await vscode.window.showQuickPick(items, { title: t('Compare {0} with Branch or Tag', name) });
  if (!picked?.ref) {
    return;
  }
  const exists = await vcs.git(['cat-file', '-e', `${picked.ref}:${relative}`], false).then(
    () => true,
    () => false,
  );
  if (!exists) {
    void vscode.window.showInformationMessage(t('{0} does not exist in {1}.', name, picked.ref));
    return;
  }
  await showDiff(vcs, uri, picked.ref, uri, picked.ref);
}

async function compareWithRevision(vcs: VcsService, uri: vscode.Uri, relative: string): Promise<void> {
  const name = path.basename(uri.fsPath);
  const revisions = parseFileLog(await vcs.git(['log', '--follow', '--name-only', '-z', '--diff-filter=d', `--format=${FILE_LOG_FORMAT}`, '-n', String(MAX_REVISIONS), '--', relative], false));
  if (revisions.length === 0) {
    void vscode.window.showInformationMessage(t('{0} has no history yet.', name));
    return;
  }
  const picked = await vscode.window.showQuickPick(
    revisions.map((revision) => ({ label: revision.subject, description: `${revision.hash.slice(0, 8)} · ${revision.author} · ${revision.date}`, revision })),
    { title: t('Compare {0} with Revision', name), matchOnDescription: true },
  );
  if (picked) {
    const { hash, path: oldPath } = picked.revision;
    await showDiff(vcs, vscode.Uri.joinPath(vcs.repository!.rootUri, oldPath), hash, uri, hash.slice(0, 8));
  }
}

async function showDiff(vcs: VcsService, before: vscode.Uri, ref: string, uri: vscode.Uri, label: string): Promise<void> {
  await vscode.commands.executeCommand('vscode.diff', vcs.gitApi!.toGitUri(before, ref), uri, `${path.basename(uri.fsPath)} (${label} ↔ ${t('Your version')})`);
}
