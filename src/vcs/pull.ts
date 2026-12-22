import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { PullMethod, pullSources, RemoteBranch } from './pullLogic';
import type { VcsService } from './vcsService';

/** IntelliJ's Pull dialog as two lists: the remote branch, then how to bring its commits in. Undefined when cancelled. */
export async function askPull(vcs: VcsService, current: string): Promise<{ source: RemoteBranch; method: PullMethod } | undefined> {
  const state = vcs.repository!.state;
  const upstream = state.HEAD?.upstream && `${state.HEAD.upstream.remote}/${state.HEAD.upstream.name}`;
  const names = (await vcs.git(['for-each-ref', '--format=%(refname:lstrip=2)', 'refs/remotes'], false)).split('\n').filter(Boolean);
  const sources = pullSources(names, state.remotes.map((r) => r.name), current, upstream);
  if (sources.length === 0) {
    void vscode.window.showInformationMessage(t('No remote branch to pull from: fetch first.'));
    return undefined;
  }
  const branch = await vscode.window.showQuickPick(
    sources.map((source) => {
      const name = `${source.remote}/${source.branch}`;
      return { label: `$(git-branch) ${name}`, description: name === upstream ? t('tracked branch') : undefined, source };
    }),
    { title: t('Pull into {0}', current), placeHolder: t('Remote branch to pull') },
  );
  if (!branch) {
    return undefined;
  }
  const methods: (vscode.QuickPickItem & { method: PullMethod })[] = [
    { label: t('Merge'), description: '--no-rebase', method: 'merge' },
    { label: t('Rebase'), description: '--rebase', method: 'rebase' },
    { label: t('Fast-forward only'), description: '--ff-only', detail: t('Stops if the current branch has commits of its own.'), method: 'ff-only' },
    { label: t('Always create a merge commit'), description: '--no-ff', method: 'no-ff' },
    { label: t('Squash into one commit'), description: '--squash', detail: t('Left to commit. Refused if it touches a file you have changed.'), method: 'squash' },
    { label: t('Merge without committing'), description: '--no-commit', detail: t('The merge is left to commit. Refused if it touches a file you have changed.'), method: 'no-commit' },
  ];
  const picked = await vscode.window.showQuickPick(methods, { title: t('Pull {0} into {1}', `${branch.source.remote}/${branch.source.branch}`, current) });
  return picked && { source: branch.source, method: picked.method };
}
