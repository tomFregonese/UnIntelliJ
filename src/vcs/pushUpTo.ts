import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { COMMIT_FORMAT, parseCommits } from './branchesLogic';
import { showGitError } from './gitErrors';
import { VcsService } from './vcsService';

/** IntelliJ's Push All up to Here (Git log): the chosen commit and those before it, the later ones stay local. */
export function registerPushUpTo(vcs: VcsService, log: vscode.LogOutputChannel): vscode.Disposable {
  return vscode.commands.registerCommand('unintellij.git.pushUpTo', async (ctx: { hash: string }) => {
    try {
      await pushUpTo(vcs, ctx.hash);
    } catch (error) {
      void showGitError(error, log);
    }
  });
}

async function pushUpTo(vcs: VcsService, hash: string): Promise<void> {
  const repository = vcs.repository!;
  const head = repository.state.HEAD;
  const warn = (message: string) => void vscode.window.showWarningMessage(message);
  if (!head?.name) {
    warn(t('Cannot push a detached HEAD.'));
    return;
  }
  const inBranch = await vcs.git(['merge-base', '--is-ancestor', hash, 'HEAD'], false).then(
    () => true,
    () => false,
  );
  if (!inBranch) {
    warn(t('{0} is not in the current branch.', hash.slice(0, 8)));
    return;
  }
  if (!head.upstream) {
    warn(t('Push the branch once first: it has no remote branch yet.'));
    return;
  }
  const { remote, name } = head.upstream;
  const commits = parseCommits(await vcs.git(['log', `--format=${COMMIT_FORMAT}`, `${remote}/${name}..${hash}`], false));
  if (commits.length === 0) {
    void vscode.window.showInformationMessage(t('Nothing to push'));
    return;
  }
  const push = { label: t('$(repo-push) Push'), description: `${head.name} (${hash.slice(0, 8)}) → ${remote}/${name}` };
  const picked = await vscode.window.showQuickPick(
    [
      push,
      { label: commits.length === 1 ? t('1 commit to push') : t('{0} commits to push', commits.length), kind: vscode.QuickPickItemKind.Separator },
      ...commits.map((c) => ({ label: `$(git-commit) ${c.subject}`, description: `${c.hash.slice(0, 8)} · ${c.author} · ${c.relativeDate}` })),
    ],
    { title: t('Push Commits to {0}', `${remote}/${name}`), placeHolder: t('Select Push to confirm') },
  );
  if (picked === push) {
    // The Git extension passes the "branch" on as it is: a refspec stops at the commit.
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `Pushing ${head.name}` }, () => repository.push(remote, `${hash}:refs/heads/${name}`));
  }
}
