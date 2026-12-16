import * as vscode from 'vscode';
import { getSetting, onSettingsChanged } from '../config/settings';
import { shortcutFor } from '../search/actions';
import type { Branches } from './branches';
import { widgetBranchName } from './branchesLogic';
import { VcsService } from './vcsService';
import { t } from '../i18n/i18n';

/**
 * IntelliJ's branch widget, in the status bar (bottom left): the branch name, then ↙ incoming and ↗ outgoing
 * commit counts, shown only when there are some. Each count is its own status bar entry, colored blue
 * (incoming) / green (outgoing) even without Islands+ (a status bar entry has a single color). Like
 * IntelliJ, the three entries stay one block, each opening the Git popup (update, commit, push, fetch,
 * branches). Islands+ moves them together to the title bar.
 * Also runs the periodic background fetch that keeps the incoming count up to date.
 */
export class BranchWidget implements vscode.Disposable {
  private readonly branch: vscode.StatusBarItem;
  private readonly incoming: vscode.StatusBarItem;
  private readonly outgoing: vscode.StatusBarItem;
  private readonly disposables: vscode.Disposable[] = [];
  private timer: NodeJS.Timeout | undefined;

  constructor(
    private readonly vcs: VcsService,
    private readonly branches: Branches,
    private readonly log: vscode.LogOutputChannel,
  ) {
    // Three adjacent entries (priorities 104.9 / 104.8 / 104.7) so each count has its own color:
    // the branch name first, incoming then outgoing, as in the previous single text.
    this.branch = vscode.window.createStatusBarItem('unintellij.branch.name', vscode.StatusBarAlignment.Left, 104.9);
    this.incoming = vscode.window.createStatusBarItem('unintellij.branch.incoming', vscode.StatusBarAlignment.Left, 104.8);
    this.outgoing = vscode.window.createStatusBarItem('unintellij.branch.outgoing', vscode.StatusBarAlignment.Left, 104.7);
    this.branch.name = t('Git Branch');
    this.incoming.name = t('Git Incoming Commits');
    this.outgoing.name = t('Git Outgoing Commits');
    this.branch.command = 'unintellij.branches';
    this.incoming.command = 'unintellij.branches';
    this.outgoing.command = 'unintellij.branches';
    this.incoming.color = new vscode.ThemeColor('unintellij.incomingCommits');
    this.outgoing.color = new vscode.ThemeColor('unintellij.outgoingCommits');
    this.disposables.push(
      this.branch,
      this.incoming,
      this.outgoing,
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
    // The counts have their own entries: hide them first, then show only what the branch state asks for.
    this.incoming.hide();
    this.outgoing.hide();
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
    const upstream = head.upstream ? `${head.upstream.remote}/${head.upstream.name}` : undefined;
    const shortcut = (command: string) => {
      const keys = shortcutFor(command);
      return keys ? ` (${keys})` : '';
    };
    const lines = [
      t('Git Branch: {0}{1}', name, upstream ? ` → ${upstream}` : ` ${t('(no upstream)')}`),
      head.behind ? (head.behind === 1 ? t('1 incoming commit from {0}', upstream) : t('{0} incoming commits from {1}', head.behind, upstream)) : '',
      head.ahead ? (head.ahead === 1 ? t('1 commit to push') : t('{0} commits to push', head.ahead)) : '',
      '',
      t('Click for Update Project{0}, Commit{1}, Push{2}, Fetch and branches{3}', shortcut('unintellij.updateProject'), shortcut('unintellij.commit'), shortcut('unintellij.push'), shortcut('unintellij.branches')),
    ];
    const tooltip = lines.filter((line, index) => line || index === 3).join('\n');
    this.branch.text = `$(git-branch) ${widgetBranchName(name)}`;
    this.branch.tooltip = tooltip;
    this.branch.show();
    if (head.behind) {
      this.incoming.text = `↙${head.behind}`;
      this.incoming.tooltip = tooltip;
      this.incoming.show();
    }
    if (head.ahead) {
      this.outgoing.text = `↗${head.ahead}`;
      this.outgoing.tooltip = tooltip;
      this.outgoing.show();
    }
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
