import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { showGitError } from './gitErrors';
import { isRemoteName, parseRemotes, RemoteInfo, shownUrl } from './remotesLogic';
import { VcsService } from './vcsService';

type Item = vscode.QuickPickItem & { remote?: RemoteInfo; add?: true };

/** IntelliJ's Git Remotes dialog: lists, adds, edits and removes the remotes of the repository. */
export function registerRemotes(vcs: VcsService, log: vscode.LogOutputChannel): vscode.Disposable {
  return vscode.commands.registerCommand('unintellij.git.manageRemotes', () => new Remotes(vcs, log).show());
}

class Remotes {
  constructor(
    private readonly vcs: VcsService,
    private readonly log: vscode.LogOutputChannel,
  ) {}

  /** Comes back to the list after each change, like the dialog. */
  async show(): Promise<void> {
    if (!this.vcs.repository) {
      void vscode.window.showWarningMessage(t('No Git repository in this workspace.'));
      return;
    }
    for (;;) {
      const remotes = parseRemotes(await this.vcs.git(['config', '--list', '--local', '-z'], false));
      const choice = await this.choose(remotes);
      if (!choice) {
        return;
      }
      if (choice === 'add') {
        await this.add(remotes);
      } else if (choice.remove) {
        await this.remove(choice.remote);
      } else {
        await this.edit(choice.remote, remotes);
      }
    }
  }

  private choose(remotes: readonly RemoteInfo[]): Promise<{ remote: RemoteInfo; remove: boolean } | 'add' | undefined> {
    const remove: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('trash'), tooltip: t('Remove Remote…') };
    const quickPick = vscode.window.createQuickPick<Item>();
    quickPick.title = t('Git Remotes');
    quickPick.ignoreFocusOut = true; // Like a dialog; Git's progress would close it.
    quickPick.placeholder = t('Choose a remote to edit it');
    quickPick.items = [
      ...remotes.map((remote): Item => ({
        label: `$(cloud) ${remote.name}`,
        description: shownUrl(remote.url),
        detail: remote.pushUrl ? t('Push: {0}', shownUrl(remote.pushUrl)) : undefined,
        buttons: [remove],
        remote,
      })),
      { label: t('$(add) Add Remote…'), alwaysShow: true, add: true },
    ];
    return new Promise((resolve) => {
      quickPick.onDidAccept(() => {
        const item = quickPick.activeItems[0];
        resolve(item?.remote ? { remote: item.remote, remove: false } : item?.add && 'add');
        quickPick.hide();
      });
      quickPick.onDidTriggerItemButton(({ item }) => {
        resolve(item.remote && { remote: item.remote, remove: true });
        quickPick.hide();
      });
      quickPick.onDidHide(() => {
        resolve(undefined);
        quickPick.dispose();
      });
      quickPick.show();
    });
  }

  private askName(title: string, taken: readonly RemoteInfo[], value: string): Thenable<string | undefined> {
    return vscode.window.showInputBox({
      title,
      prompt: t('Name'),
      value,
      ignoreFocusOut: true,
      validateInput: (name) => (!isRemoteName(name) ? t('This is not a valid name.') : taken.some((r) => r.name === name) ? t('This name is already used.') : undefined),
    });
  }

  private async askUrl(title: string, value: string): Promise<string | undefined> {
    const url = await vscode.window.showInputBox({ title, prompt: t('URL'), value, ignoreFocusOut: true, placeHolder: 'git@host:group/project.git', validateInput: (v) => (v.trim() ? undefined : t('The URL is required.')) });
    return url?.trim();
  }

  private async add(remotes: readonly RemoteInfo[]): Promise<void> {
    const title = t('Add Remote');
    const name = await this.askName(title, remotes, remotes.length === 0 ? 'origin' : '');
    const url = name && (await this.askUrl(title, ''));
    if (name && url && (await this.run(title, () => this.vcs.git(['remote', 'add', '--', name, url])))) {
      // Its branches show up; the remote stays if it cannot be reached now.
      await this.run(t('Fetching'), () => this.vcs.repository!.fetch({ remote: name }));
    }
  }

  private async edit(remote: RemoteInfo, remotes: readonly RemoteInfo[]): Promise<void> {
    const title = t('Edit Remote \'{0}\'', remote.name);
    const name = await this.askName(title, remotes.filter((r) => r !== remote), remote.name);
    const url = name && (await this.askUrl(title, remote.url));
    if (!name || !url) {
      return;
    }
    if (name !== remote.name && !(await this.run(title, () => this.vcs.git(['remote', 'rename', remote.name, name])))) {
      return;
    }
    if (url !== remote.url) {
      await this.run(title, () => this.vcs.git(['remote', 'set-url', '--', name, url]));
    }
  }

  private async remove(remote: RemoteInfo): Promise<void> {
    const answer = await vscode.window.showWarningMessage(
      t('Remove remote \'{0}\'?', remote.name),
      { modal: true, detail: t('Its branches ({0}/…) are no longer shown here. Nothing changes on the server.', remote.name) },
      t('Remove'),
    );
    if (answer) {
      await this.run(t('Remove Remote…'), () => this.vcs.git(['remote', 'remove', remote.name]));
    }
  }

  private async run(title: string, action: () => Thenable<unknown>): Promise<boolean> {
    try {
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, action);
      return true;
    } catch (error) {
      void showGitError(error, this.log, title);
      return false;
    }
  }
}
