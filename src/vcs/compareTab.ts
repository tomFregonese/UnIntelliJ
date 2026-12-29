import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { isSupported, pageHtml, pageOptions } from '../window/modalWindows';
import { openCommitDiff } from './commitDiff';
import { changedFiles, commitDetails } from './commitFiles';
import type { PaneCommit } from './commitPaneProtocol';
import type { CompareState, FromComparePage, ToComparePage } from './compareProtocol';
import { runGit } from './gitCli';
import { formatDate } from './gitLogView';
import { LOG_FORMAT, parseLog, type ChangedFile } from './logLogic';
import type { VcsService } from './vcsService';

const PAGE = 200;

export interface ComparedBranch {
  name: string;
  /** What Git finds it with. */
  ref: string;
}

/** IntelliJ's Compare Branches, in an editor tab: it stays open while its diffs are read. */
export class CompareTab implements vscode.Disposable {
  private readonly panel: vscode.WebviewPanel;
  private readonly disposables: vscode.Disposable[] = [];
  /** The commits compared, the branches of which may move. */
  private heads: [string, string] | undefined;
  private state: CompareState | undefined;
  /** A diff covers the tab. */
  private covered = false;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly vcs: VcsService,
    extensionUri: vscode.Uri,
    /** Of the repository: another one may become the current one while the tab is open. */
    private readonly root: vscode.Uri,
    /** The branch chosen, then the current one. */
    private readonly branches: readonly [ComparedBranch, ComparedBranch],
    private readonly onError: (error: unknown) => void,
  ) {
    const title = t('Compare \'{0}\' with \'{1}\'', branches[0].name, branches[1].name);
    this.panel = vscode.window.createWebviewPanel('unintellij.compareBranches', title, vscode.ViewColumn.Active, { ...pageOptions(extensionUri), retainContextWhenHidden: true });
    this.disposables.push(
      this.panel.webview.onDidReceiveMessage((message: FromComparePage) => void this.receive(message).catch(onError)),
      this.panel.onDidChangeViewState(() => this.onViewState()),
      this.panel.onDidDispose(() => this.dispose()),
      vcs.onDidChange(() => this.scheduleRefresh()),
    );
    this.panel.webview.html = pageHtml(this.panel.webview, extensionUri, { title: t('Compare Branches'), page: 'compare' });
  }

  get onDidClose(): vscode.Event<void> {
    return this.panel.onDidDispose;
  }

  reveal(): void {
    this.panel.reveal();
  }

  private readonly git = async (args: readonly string[]): Promise<string> => (await runGit(this.vcs.gitApi!.git.path, this.root.fsPath, args)).stdout;

  private post(message: ToComparePage): void {
    void this.panel.webview.postMessage(message);
  }

  private async receive(message: FromComparePage): Promise<void> {
    switch (message.type) {
      case 'ready':
        await this.load(await this.currentHeads());
        break;
      case 'more':
        await this.more(message.side);
        break;
      case 'select':
        if (message.hash) {
          this.post(await commitDetails(this.git, message.hash));
        } else if (this.heads) {
          const [branch, current] = this.heads;
          this.post({ type: 'details', files: await changedFiles(this.git, ['diff', current, branch]) });
        }
        break;
      case 'openDiff':
        await this.openDiff(message.hash, message.file);
        break;
    }
  }

  private async currentHeads(): Promise<[string, string]> {
    const [branch, current] = await Promise.all(this.branches.map(async ({ ref }) => (await this.git(['rev-parse', '--verify', `${ref}^{commit}`])).trim()));
    return [branch, current];
  }

  /** VS Code activates the tab again when a diff over it closes, but does not give the keyboard back to its page. */
  private onViewState(): void {
    if (this.panel.active && this.covered) {
      this.covered = false;
      this.reveal();
    }
    this.scheduleRefresh();
  }

  /** A commit, a fetch or a rebase moves the branches. One that is gone keeps the last comparison. */
  private scheduleRefresh(): void {
    clearTimeout(this.refreshTimer);
    if (this.panel.visible) {
      this.refreshTimer = setTimeout(() => {
        void this.currentHeads().then(
          (heads) => (this.heads && heads.join() !== this.heads.join() ? this.load(heads).catch(this.onError) : undefined),
          () => undefined,
        );
      }, 300);
    }
  }

  private async load(heads: [string, string]): Promise<void> {
    this.heads = heads;
    const [branch, current] = heads;
    const counts = this.git(['rev-list', '--left-right', '--count', `${branch}...${current}`]);
    const commits = await Promise.all(([0, 1] as const).map((side) => this.commits(heads, side, 0, Math.max(PAGE, this.state?.sides[side].commits.length ?? 0))));
    const totals = (await counts).trim().split('\t').map(Number);
    if (this.heads === heads) {
      const side = (i: 0 | 1) => ({ branch: this.branches[i].name, commits: commits[i], total: totals[i] });
      this.state = { type: 'state', sides: [side(0), side(1)] };
      this.post(this.state);
    }
  }

  private async more(side: 0 | 1): Promise<void> {
    const { heads, state } = this;
    if (heads && state) {
      const commits = await this.commits(heads, side, state.sides[side].commits.length, PAGE);
      if (this.state === state) {
        state.sides[side].commits.push(...commits);
        this.post({ type: 'commits', side, commits });
      }
    }
  }

  private async commits(heads: readonly [string, string], side: 0 | 1, skip: number, limit: number): Promise<PaneCommit[]> {
    const output = await this.git(['log', `--format=${LOG_FORMAT}`, `--skip=${skip}`, '-n', String(limit), `${heads[1 - side]}..${heads[side]}`]);
    return parseLog(output).map(({ hash, subject, author, date }) => ({ hash, subject, author, date: formatDate(date) }));
  }

  /** Over the tab where VS Code has such windows, in a tab of its own otherwise. */
  private async openDiff(hash: string | undefined, file: ChangedFile): Promise<void> {
    const options = { modal: isSupported(), root: this.root };
    this.covered = options.modal;
    if (hash) {
      await openCommitDiff(this.vcs, `${hash}^`, hash, file, options);
    } else if (this.heads) {
      const [branch, current] = this.heads;
      await openCommitDiff(this.vcs, current, branch, file, { ...options, names: [this.branches[1].name, this.branches[0].name] });
    }
  }

  dispose(): void {
    clearTimeout(this.refreshTimer);
    this.disposables.splice(0).forEach((d) => d.dispose());
    this.panel.dispose();
  }
}
