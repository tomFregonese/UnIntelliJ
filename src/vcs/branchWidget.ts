import * as vscode from 'vscode';
import { getSetting, onSettingsChanged } from '../config/settings';
import { shortcutFor } from '../search/actions';
import { BRANCH_ENTRY, type Branches } from './branches';
import type { BranchSwitch } from './branchSwitch';
import { operationLabel } from './conflicts';
import type { Branch } from './gitApi';
import { widgetBranchName } from './branchesLogic';
import { VcsService } from './vcsService';
import { t } from '../i18n/i18n';

/**
 * IntelliJ's branch widget, in the status bar (bottom left): the branch name, then ↙ incoming and ↗ outgoing
 * commit counts, shown only when there are some. Like IntelliJ, the whole block is a single button that
 * opens the Git popup (update, commit, push, fetch, branches). A status bar entry has a single color, so
 * the counts are one color there; Islands+ moves the block to the title bar and colors them (blue incoming,
 * green outgoing).
 * Also runs the periodic background fetch that keeps the incoming count up to date.
 */
export class BranchWidget implements vscode.Disposable {
  private readonly branch: vscode.StatusBarItem;
  /** Continue (green) and Abort (red) of a merge, rebase, cherry-pick or revert under way, like IntelliJ's. */
  private readonly continue: vscode.StatusBarItem;
  private readonly abort: vscode.StatusBarItem;
  private readonly disposables: vscode.Disposable[] = [];
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly vcs: VcsService,
    private readonly branches: Branches,
    private readonly log: vscode.LogOutputChannel,
    private readonly branchSwitch: BranchSwitch,
  ) {
    this.branch = vscode.window.createStatusBarItem(BRANCH_ENTRY, vscode.StatusBarAlignment.Left, 104.9);
    this.branch.name = t('Git Branch');
    this.branch.command = 'unintellij.branches';
    this.continue = vscode.window.createStatusBarItem('unintellij.branch.continue', vscode.StatusBarAlignment.Left, 104.6);
    this.continue.name = t('Git Continue');
    this.continue.color = new vscode.ThemeColor('unintellij.operationContinue');
    this.continue.command = 'unintellij.git.continueOperation';
    this.abort = vscode.window.createStatusBarItem('unintellij.branch.abort', vscode.StatusBarAlignment.Left, 104.5);
    this.abort.name = t('Git Abort');
    this.abort.color = new vscode.ThemeColor('unintellij.operationAbort');
    this.abort.command = 'unintellij.git.abortOperation';
    this.disposables.push(
      this.branch,
      this.continue,
      this.abort,
      vcs.onDidChange(() => this.update()),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.update()),
      // Safety net: the Commit and Git Log views read the repository state when shown; the widget
      // must not stay on an old state if an event was missed.
      vscode.window.onDidChangeWindowState((state) => state.focused && this.update()),
      vscode.commands.registerCommand('unintellij.vcs.noRepository', () => this.noRepository()),
      onSettingsChanged(['vcs.backgroundFetchMinutes'], () => this.schedule()),
      vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('git.autofetch') && this.schedule()),
    );
    this.update();
    void vcs.ready.then(() => this.update());
    // Retries while the repositories load after startup.
    for (const delay of [2000, 5000, 15000]) {
      const timer = setTimeout(() => this.update(), delay);
      this.disposables.push({ dispose: () => clearTimeout(timer) });
    }
    this.schedule();
  }

  private lastLogged: string | undefined;

  private update(): void {
    this.continue.hide();
    this.abort.hide();
    const head = this.vcs.repository?.state.HEAD;
    if (!head) {
      // IntelliJ shows "Version control" when the project has no repository: the widget stays findable.
      if (!vscode.workspace.workspaceFolders?.length) {
        this.branch.hide();
        return;
      }
      const state = this.vcs.describe();
      if (state !== this.lastLogged) {
        this.lastLogged = state;
        this.log.info(`Branch widget: no branch to show. ${state}`);
      }
      this.branch.text = `$(git-branch) ${t('Version Control')}`;
      this.branch.tooltip = this.vcs.available ? t('No Git repository found in this project. Click to open or create one.') : t('Git is not available (Git extension disabled or Git not installed).');
      this.branch.command = 'unintellij.vcs.noRepository';
      this.branch.show();
      return;
    }
    this.branch.command = 'unintellij.branches';
    const name = head.name ?? head.commit?.slice(0, 8) ?? '';
    const detached = this.vcs.isDetached;
    const upstream = head.upstream ? `${head.upstream.remote}/${head.upstream.name}` : undefined;
    const shortcut = (command: string) => {
      const keys = shortcutFor(command);
      return keys ? ` (${keys})` : '';
    };
    const lines = [
      detached ? t('No branch is checked out: you are on {0}. To go back to a branch, click and choose it.', name) : t('Git Branch: {0}{1}', name, upstream ? ` → ${upstream}` : ` ${t('(no upstream)')}`),
      head.behind ? (head.behind === 1 ? t('1 incoming commit from {0}', upstream) : t('{0} incoming commits from {1}', head.behind, upstream)) : '',
      head.ahead ? (head.ahead === 1 ? t('1 commit to push') : t('{0} commits to push', head.ahead)) : '',
      '',
      t('Click for Update Project{0}, Commit{1}, Push{2}, Fetch and branches{3}', shortcut('unintellij.updateProject'), shortcut('unintellij.commit'), shortcut('unintellij.push'), shortcut('unintellij.branches')),
    ];
    const counts = [head.behind ? `↙${head.behind}` : '', head.ahead ? `↗${head.ahead}` : ''].filter(Boolean).join(' ');
    this.branch.text = detached ? detachedText(head) : `$(git-branch) ${widgetBranchName(name)}${counts ? ` ${counts}` : ''}`;
    this.branch.tooltip = lines.filter((line, index) => line || index === 3).join('\n');
    this.branch.show();
    this.showOperation(name);
  }

  /**
   * IntelliJ's widget while a merge, rebase, cherry-pick or revert is under way: "Cherry-picking in <branch>"
   * with a green Continue and a red Abort next to it (Skip stays in the VCS Operations popup).
   */
  private showOperation(name: string): void {
    const kind = this.vcs.operation;
    if (!kind) {
      if (this.branchSwitch.canAbort) {
        this.abort.text = '$(unintellij-abort)';
        this.abort.tooltip = t('Abort the checkout: your changes are in conflict');
        this.abort.show();
      }
      return;
    }
    const branch = widgetBranchName(this.vcs.rebasedBranch ?? name);
    const label = {
      merge: t('Merging in {0}', branch),
      rebase: t('Rebasing in {0}', branch),
      'cherry-pick': t('Cherry-picking in {0}', branch),
      revert: t('Reverting in {0}', branch),
    }[kind];
    this.branch.text = `$(warning) ${label}`;
    const operation = operationLabel(kind).toLowerCase();
    this.continue.text = '$(unintellij-continue)';
    this.continue.tooltip = t('Continue the {0}', operation);
    this.abort.text = '$(unintellij-abort)';
    this.abort.tooltip = t('Abort the {0}', operation);
    this.continue.show();
    this.abort.show();
  }

  /** Popup of the widget when the project has no repository (or Git is not available). */
  private async noRepository(): Promise<void> {
    if (!this.vcs.available) {
      const settings = t('Open Settings');
      const answer = await vscode.window.showWarningMessage(t('Git is not available: VS Code\'s Git extension is disabled or Git is not installed (see the git.path setting).'), settings);
      if (answer === settings) {
        await vscode.commands.executeCommand('workbench.action.openSettings', '@ext:vscode.git git.enabled git.path');
      }
      return;
    }
    const items: (vscode.QuickPickItem & { command: string })[] = [
      { label: `$(folder-opened) ${t('Open Git Repository…')}`, detail: t('A repository in a parent folder or deeper in the project'), command: 'git.openRepository' },
      { label: `$(repo) ${t('Create Git Repository…')}`, command: 'git.init' },
      { label: `$(repo-clone) ${t('Clone Repository…')}`, command: 'git.clone' },
      { label: `$(output) ${t('Show Git Output')}`, detail: t('Why VS Code found no repository'), command: 'git.showOutput' },
    ];
    const choice = await vscode.window.showQuickPick(items, { placeHolder: t('No Git repository found in this project') });
    if (choice) {
      await vscode.commands.executeCommand(choice.command);
    }
  }

  /** (Re)starts the background fetch timer. */
  private schedule(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    const minutes = getSetting('vcs.backgroundFetchMinutes');
    // VS Code's own autofetch already keeps the counts current.
    if (minutes <= 0 || vscode.workspace.getConfiguration('git').get<boolean | string>('autofetch')) {
      return;
    }
    this.timer = setInterval(() => {
      if (vscode.window.state.focused) {
        this.branches.fetch(true).catch((error) => this.log.info(`Background fetch failed: ${String(error)}`));
      }
    }, minutes * 60_000);
  }

  dispose(): void {
    clearInterval(this.timer);
    this.disposables.forEach((d) => d.dispose());
  }
}

/** HEAD on a tag or a commit: not to be taken for a branch. */
function detachedText(head: Branch): string {
  return head.name ? `$(tag) ${t('On tag {0}', widgetBranchName(head.name))}` : `$(git-commit) ${t('On commit {0}', head.commit?.slice(0, 8))}`;
}
