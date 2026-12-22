import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { validateBranchName } from './branchesLogic';
import { showGitError } from './gitErrors';
import { parseNameStatus } from './logLogic';
import { parseStashes, Stash, STASH_FORMAT } from './stashLogic';
import { VcsService } from './vcsService';

type StashItem = vscode.QuickPickItem & { stash: Stash };

/** IntelliJ's Unstash Changes: the stashes, what is in them, and Pop, Apply, Drop, Unstash to a new branch. */
export class Stashes implements vscode.Disposable {
  private readonly command = vscode.commands.registerCommand('unintellij.git.unstash', () => this.show());

  constructor(
    private readonly vcs: VcsService,
    private readonly log: vscode.LogOutputChannel,
  ) {}

  async list(): Promise<Stash[]> {
    return parseStashes(await this.vcs.git(['stash', 'list', `--format=${STASH_FORMAT}`], false));
  }

  /** `git stash <command>` on this very stash: the numbers change whenever one is added or removed elsewhere. */
  async run(command: 'pop' | 'apply' | 'drop' | 'branch', stash: Stash, branch?: string): Promise<void> {
    const index = (await this.list()).findIndex((s) => s.hash === stash.hash);
    if (index < 0) {
      throw new Error(t('This stash no longer exists.'));
    }
    await this.vcs.git(['stash', command, ...(branch ? [branch] : []), `stash@{${index}}`]);
  }

  private async show(): Promise<void> {
    if (!this.vcs.repository) {
      void vscode.window.showWarningMessage(t('No Git repository in this workspace.'));
      return;
    }
    const stashes = await this.list();
    if (stashes.length === 0) {
      void vscode.window.showInformationMessage(t('Nothing is stashed.'));
      return;
    }
    const picked = await this.pick(stashes);
    if (picked) {
      await this.act(picked);
    }
  }

  private pick(stashes: Stash[]): Promise<Stash | undefined> {
    const view: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('diff'), tooltip: t('Show Changes') };
    const drop: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('trash'), tooltip: t('Drop') };
    const pick = vscode.window.createQuickPick<StashItem>();
    pick.title = t('Unstash Changes');
    pick.placeholder = t('Choose a stash');
    pick.matchOnDescription = true;
    pick.items = stashes.map((stash) => ({ label: stash.message, description: `${stash.branch} · ${stash.relativeDate}`, buttons: [view, drop], stash }));
    return new Promise((resolve) => {
      pick.onDidTriggerItemButton(({ button, item }) => {
        pick.hide();
        void (button === view ? this.showChanges(item.stash) : this.drop(item.stash));
      });
      pick.onDidAccept(() => {
        resolve(pick.selectedItems[0]?.stash);
        pick.hide();
      });
      pick.onDidHide(() => {
        resolve(undefined);
        pick.dispose();
      });
      pick.show();
    });
  }

  private async act(stash: Stash): Promise<void> {
    const actions = [
      { label: t('Pop Stash'), description: t('Apply the changes and remove the stash'), run: () => this.unstash('pop', stash) },
      { label: t('Apply Stash'), description: t('Apply the changes and keep the stash'), run: () => this.unstash('apply', stash) },
      { label: t('Unstash to New Branch…'), description: t('From the commit the stash was made on'), run: () => this.toBranch(stash) },
      { label: t('Show Changes'), run: () => this.showChanges(stash) },
      { label: t('Drop…'), run: () => this.drop(stash) },
    ];
    await (await vscode.window.showQuickPick(actions, { title: stash.message }))?.run();
  }

  private async unstash(command: 'pop' | 'apply', stash: Stash): Promise<void> {
    const conflicts = this.vcs.conflicts().length;
    await this.report(async () => {
      try {
        await this.run(command, stash);
      } catch (error) {
        // Applied, with files to resolve: Conflicts warns about them. Git keeps the stash then.
        if (this.vcs.conflicts().length <= conflicts) {
          throw error;
        }
        if (command === 'pop') {
          void vscode.window.showInformationMessage(t('The stash is kept: drop it once the conflicts are resolved.'));
        }
      }
    });
  }

  private async toBranch(stash: Stash): Promise<void> {
    const name = await vscode.window.showInputBox({ title: t('Unstash to New Branch…'), prompt: t('New branch name'), validateInput: validateBranchName });
    if (name) {
      await this.report(() => this.run('branch', stash, name));
    }
  }

  private async drop(stash: Stash): Promise<void> {
    const drop = t('Drop');
    const answer = await vscode.window.showWarningMessage(t('Drop the stash "{0}"?', stash.message), { modal: true, detail: t('Its changes are lost.') }, drop);
    if (answer === drop) {
      await this.report(() => this.run('drop', stash));
    }
  }

  /** Every file of the stash in one editor, against the commit it was made on. */
  private async showChanges(stash: Stash): Promise<void> {
    await this.report(async () => {
      const api = this.vcs.gitApi!;
      const at = (file: string) => vscode.Uri.joinPath(this.vcs.repository!.rootUri, file);
      const [changed, untracked] = await Promise.all([
        this.vcs.git(['-c', 'core.quotepath=off', 'diff', '--name-status', '-M', `${stash.hash}^1`, stash.hash], false),
        stash.hasUntracked ? this.vcs.git(['-c', 'core.quotepath=off', 'ls-tree', '-r', '--name-only', `${stash.hash}^3`], false) : '',
      ]);
      const files: [vscode.Uri, vscode.Uri | undefined, vscode.Uri | undefined][] = parseNameStatus(changed).map((f) => [
        at(f.path),
        f.status === 'A' ? undefined : api.toGitUri(at(f.oldPath ?? f.path), `${stash.hash}^1`),
        f.status === 'D' ? undefined : api.toGitUri(at(f.path), stash.hash),
      ]);
      for (const file of untracked.split('\n').filter(Boolean)) {
        files.push([at(file), undefined, api.toGitUri(at(file), `${stash.hash}^3`)]);
      }
      await vscode.commands.executeCommand('vscode.changes', stash.message, files);
    });
  }

  private async report(run: () => Promise<void>): Promise<void> {
    try {
      await run();
    } catch (error) {
      void showGitError(error, this.log);
    }
  }

  dispose(): void {
    this.command.dispose();
  }
}
