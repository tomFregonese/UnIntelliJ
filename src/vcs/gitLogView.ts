import { randomBytes } from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { showGitError } from './gitErrors';
import { language, t } from '../i18n/i18n';
import { CommitContext, CommitDetails, CommitRow, classifyRef, DEFAULT_FILTERS, FromGitLog, LogFilters, ToGitLog } from './gitLogProtocol';
import { confirm } from '../dialog/confirm';
import { askText, showDialog } from '../dialog/dialog';
import { askNewBranch } from './newBranch';
import { chooseInMenu } from '../menu/menu';
import type { ModalWindows } from '../window/modalWindows';
import { layoutGraph, logArgs, LogCommit, parseLog, parseNameStatus } from './logLogic';
import type { BranchSwitch } from './branchSwitch';
import { openCommitDiff } from './commitDiff';
import type { ShownDiff } from './shownDiff';
import { VcsService } from './vcsService';
import { squashMessage } from './historyRewriteLogic';
import { fileIconPath } from '../search/fileIcons';

export const GIT_LOG_VIEW = 'unintellij.gitLog';
const PAGE = 500;

/** `Today 14:05`, `Yesterday 09:30`, or the date and time. */
export function formatDate(seconds: number): string {
  const date = new Date(seconds * 1000);
  const now = new Date();
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  if (date.toDateString() === now.toDateString()) {
    return t('Today {0}', time);
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) {
    return t('Yesterday {0}', time);
  }
  return `${date.toLocaleDateString()} ${time}`;
}

/** IntelliJ's Git tool window (Alt+9): log with graph, filters and commit details. */
export class GitLogView implements vscode.WebviewViewProvider, vscode.Disposable {
  private view: vscode.WebviewView | undefined;
  private filters: LogFilters = { ...DEFAULT_FILTERS };
  private limit = PAGE;
  private readonly disposables: vscode.Disposable[] = [];
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private lastHead: string | undefined;
  private consoleOpen = false;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly vcs: VcsService,
    private readonly log: vscode.LogOutputChannel,
    /** Puts a message in the Commit box. */
    private readonly offerMessage: (message: string) => void,
    private readonly windows: ModalWindows,
    private readonly shownDiff: ShownDiff,
    private readonly branchSwitch: BranchSwitch,
  ) {
    this.disposables.push(
      vscode.window.registerWebviewViewProvider(GIT_LOG_VIEW, this, { webviewOptions: { retainContextWhenHidden: true } }),
      vcs.onDidChange(() => {
        // Reload when HEAD moves (commit, checkout, pull) or its remote branch does (push, fetch), not on every file change.
        const { commit, ahead, behind } = vcs.repository?.state.HEAD ?? {};
        const head = [vcs.branch, commit, ahead, behind].join(' ');
        if (head !== this.lastHead) {
          this.lastHead = head;
          this.scheduleRefresh();
        }
      }),
      vscode.commands.registerCommand('unintellij.git.showFileHistory', (uri?: vscode.Uri) => this.showFileHistory(uri)),
      vscode.commands.registerCommand('unintellij.git.showLog', () => this.show({ ...DEFAULT_FILTERS })),
      vscode.commands.registerCommand('unintellij.git.showConsole', () => this.showConsole()),
      vcs.console.onDidChange(() => this.consoleOpen && this.postConsole()),
      vscode.commands.registerCommand('unintellij.git.copyRevision', (ctx: CommitContext) => vscode.env.clipboard.writeText(ctx.hash)),
      vscode.commands.registerCommand('unintellij.git.checkoutRevision', (ctx: CommitContext) => this.checkoutRevision(ctx.hash)),
      vscode.commands.registerCommand('unintellij.git.checkoutThisRevision', (ctx: CommitContext) => this.checkoutRevision(ctx.hash)),
      vscode.commands.registerCommand('unintellij.git.checkoutBranch', (ctx: CommitContext) => this.checkoutBranch(ctx.branches)),
      vscode.commands.registerCommand('unintellij.git.newBranchHere', (ctx: CommitContext) => this.newBranch(ctx.hash)),
      vscode.commands.registerCommand('unintellij.git.newTag', (ctx: CommitContext) => this.newTag(ctx.hash)),
      vscode.commands.registerCommand('unintellij.git.cherryPick', (ctx: CommitContext) => this.run(`Cherry-picking ${short(ctx.hash)}`, ['cherry-pick', ...[...ctx.hashes].reverse()])),
      vscode.commands.registerCommand('unintellij.git.revertCommit', (ctx: CommitContext) => this.run(`Reverting ${short(ctx.hash)}`, ['revert', '--no-edit', ctx.hash])),
      vscode.commands.registerCommand('unintellij.git.resetToHere', (ctx: CommitContext) => this.reset(ctx.hash)),
      vscode.commands.registerCommand('unintellij.git.dropCommit', (ctx: CommitContext) => this.dropCommit(ctx.hash)),
      vscode.commands.registerCommand('unintellij.git.undoCommit', (ctx?: CommitContext) => this.guard(async () => this.undoCommit(ctx?.hash ?? (await this.vcs.git(['rev-parse', 'HEAD'], false)).trim()))),
      vscode.commands.registerCommand('unintellij.git.editCommitMessage', (ctx: CommitContext) => this.guard(() => this.startEditMessage([ctx.hash]))),
      vscode.commands.registerCommand('unintellij.git.squashCommits', (ctx: CommitContext) => this.guard(() => this.startEditMessage(ctx.hashes))),
    );
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const roots = ['dist/webview', 'media', 'icons'].map((p) => vscode.Uri.joinPath(this.context.extensionUri, ...p.split('/')));
    view.webview.options = { enableScripts: true, localResourceRoots: roots };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage((message: FromGitLog) => void this.onMessage(message));
    view.onDidDispose(() => {
      this.view = undefined;
      this.consoleOpen = false;
    });
  }

  /** Opens the Git tool window with the given filters. */
  async show(filters: LogFilters): Promise<void> {
    this.filters = filters;
    this.limit = PAGE;
    await vscode.commands.executeCommand(`${GIT_LOG_VIEW}.focus`);
    await this.refresh();
  }

  /** The Console tab, only there while it is of use. */
  private async showConsole(): Promise<void> {
    this.consoleOpen = true;
    const ready = this.view !== undefined;
    await vscode.commands.executeCommand(`${GIT_LOG_VIEW}.focus`);
    if (ready) {
      this.postConsole(true); // else once the page is there
    }
  }

  private postConsole(open = false): void {
    this.post({ type: 'console', actions: this.vcs.console.take(open), open });
  }

  private async showFileHistory(uri?: vscode.Uri): Promise<void> {
    const target = uri ?? vscode.window.activeTextEditor?.document.uri;
    const root = this.vcs.repository?.rootUri.fsPath;
    if (!target || !root) {
      return;
    }
    await this.show({ ...DEFAULT_FILTERS, branch: 'HEAD', path: path.relative(root, target.fsPath).split(path.sep).join('/') });
  }

  private scheduleRefresh(): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void this.refresh(), 300);
  }

  private post(message: ToGitLog): void {
    void this.view?.webview.postMessage(message);
  }

  /** Loads the log for the current filters (exported state for tests through `load`). */
  async load(filters: LogFilters = this.filters, limit = this.limit): Promise<Extract<ToGitLog, { type: 'log' }> | Extract<ToGitLog, { type: 'unavailable' }>> {
    const repository = this.vcs.repository;
    if (!this.vcs.available || !repository) {
      return { type: 'unavailable', reason: this.vcs.available ? t('No Git repository in this workspace.') : t('The built-in Git extension is disabled.') };
    }
    let commits: LogCommit[];
    try {
      commits = parseLog(await this.vcs.git(logArgs(filters, limit + 1), false));
    } catch (error) {
      // An empty repository has no HEAD yet.
      this.log.warn(`Git log: ${String(error)}`);
      commits = [];
    }
    const hasMore = commits.length > limit;
    commits = commits.slice(0, limit);
    const remotes = repository.state.remotes.map((r) => r.name);
    const rows: CommitRow[] = commits.map((c) => ({
      hash: c.hash,
      subject: c.subject,
      author: c.author,
      date: formatDate(c.date),
      refs: c.refs.flatMap((r) => classifyRef(r, remotes)),
    }));
    const [branches, remoteBranches, authors] = await Promise.all([
      this.vcs.git(['for-each-ref', '--format=%(refname:short)', 'refs/heads'], false).catch(() => ''),
      // Remote branches as last fetched (origin/feature), to see a branch as it is on the remote.
      this.vcs.git(['for-each-ref', '--format=%(refname:short)', 'refs/remotes'], false).catch(() => ''),
      this.vcs.git(['log', '--all', '--format=%an', '-n', '2000'], false).catch(() => ''),
    ]);
    return {
      type: 'log',
      commits: rows,
      graph: layoutGraph(commits),
      branches: branches.split('\n').filter(Boolean),
      // origin/HEAD is shown as "origin" by refname:short: an alias, not a branch.
      remoteBranches: remoteBranches.split('\n').filter((b) => b && b.includes('/') && !b.endsWith('/HEAD')),
      current: this.vcs.branch,
      authors: [...new Set(authors.split('\n').filter(Boolean))].sort((a, b) => a.localeCompare(b)),
      filters,
      hasMore,
    };
  }

  private async refresh(): Promise<void> {
    if (!this.view) {
      return;
    }
    this.post(await this.load());
  }

  async details(hash: string): Promise<CommitDetails> {
    const output = await this.vcs.git(['show', '--no-patch', '--format=%H%x00%an%x00%ae%x00%at%x00%B', hash], false);
    const [full, author, email, date, ...message] = output.split('\0');
    const nameStatus = await this.vcs.git(['show', '--name-status', '--format=', '-M', '--first-parent', hash], false);
    const files = parseNameStatus(nameStatus);
    const webview = this.view?.webview;
    const icons: CommitDetails['icons'] = {};
    for (const name of new Set(files.map((f) => path.posix.basename(f.path)))) {
      if (webview) {
        const { dark, light } = fileIconPath(this.context.extensionUri, name);
        icons[name] = { dark: webview.asWebviewUri(dark).toString(), light: webview.asWebviewUri(light).toString() };
      }
    }
    return { hash: full.trim(), author, email, date: formatDate(Number(date)), message: message.join('\0').trim(), files, icons };
  }

  private async guard(action: () => Promise<void>): Promise<void> {
    try {
      await action();
    } catch (error) {
      void showGitError(error, this.log);
    }
  }

  private onMessage(message: FromGitLog): Promise<void> {
    return this.guard(async () => {
      switch (message.type) {
        case 'ready':
          if (this.consoleOpen) {
            this.postConsole(true);
          }
          await this.refresh();
          break;
        case 'refresh':
          await this.refresh();
          break;
        case 'filter':
          this.filters = message.filters;
          this.limit = PAGE;
          await this.refresh();
          break;
        case 'loadMore':
          this.limit += PAGE;
          await this.refresh();
          break;
        case 'select':
          this.post({ type: 'details', details: await this.details(message.hash) });
          break;
        case 'consoleClosed':
          this.consoleOpen = false;
          break;
        case 'cancelAction':
          this.vcs.console.cancelAction(message.id);
          break;
        case 'startEditMessage':
          await this.startEditMessage([message.hash]);
          break;
        case 'saveMessage':
          await this.saveMessage(message.hashes, message.message);
          break;
        case 'openDiff':
          await this.shownDiff[message.preview ? 'follow' : 'open']((preserveFocus) => openCommitDiff(this.vcs, `${message.hash}^`, message.hash, message.file, { preserveFocus }));
          break;
      }
    });
  }

  private async run(title: string, args: string[], action: () => Promise<unknown> = () => this.vcs.git(args)): Promise<void> {
    try {
      await this.vcs.console.action(title, action);
    } catch (error) {
      // Stopped on conflicts: the conflicts warning and the Commit tool window take it from here.
      if (!(await this.vcs.stoppedOnConflicts())) {
        void showGitError(error, this.log, title);
      }
    }
    await this.refresh();
  }

  private checkout(title: string, args: string[]): Promise<void> {
    return this.branchSwitch.checkout(args, (go) => this.run(title, args, go));
  }

  private checkoutRevision(hash: string): Promise<void> {
    return this.checkout(t('Checking out {0}', short(hash)), ['checkout', hash]);
  }

  /** Asks which one only when the commit has several. */
  private async checkoutBranch(branches: readonly string[]): Promise<void> {
    // `--`: a branch can have the name of a folder.
    const items = branches.map((name) => ({ label: name, icon: 'git-branch', run: () => this.checkout(t('Checking out {0}', name), ['checkout', name, '--']) }));
    const item = items.length === 1 ? items[0] : await chooseInMenu(this.windows, { title: t('Checkout'), placeholder: t('Type to filter'), groups: [{ items }] });
    await item?.run?.();
  }

  private async newBranch(hash: string): Promise<void> {
    const branch = await askNewBranch(this.windows, t('New Branch from {0}', short(hash)), hash);
    if (branch) {
      const title = t('Creating branch {0}', branch.name);
      await (branch.args[0] === 'checkout' ? this.checkout(title, branch.args) : this.run(title, branch.args));
    }
  }

  private async newTag(hash: string): Promise<void> {
    const name = (
      await askText(this.windows, { title: t('New Tag on {0}', short(hash)), label: t('Tag name'), validate: (v) => (/^[^\s~^:?*[\\]+$/.test(v) ? undefined : t('Invalid tag name')), button: t('Create') })
    )?.text;
    if (name) {
      await this.run(t('Creating tag {0}', name), ['tag', name, hash]);
    }
  }

  /**
   * Undo Commit, of any commit of the branch (IntelliJ: only the last one): its changes go back to the
   * local changes, its message to the Commit box.
   */
  private async undoCommit(hash: string): Promise<void> {
    const problem = await this.vcs.rewriteProblem(hash);
    if (problem) {
      void vscode.window.showWarningMessage(t('{0} cannot be undone: {1}', short(hash), problem));
      return;
    }
    const message = (await this.vcs.git(['show', '--no-patch', '--format=%B', hash], false)).trim();
    if (await this.vcs.isPushed(hash)) {
      const question = { title: t('Undo Commit'), question: t('Undo commit {0} "{1}"?', short(hash), message.split('\n')[0]), detail: t('It is already pushed: the branch will then need a force push.'), button: t('Undo Commit') };
      if (!(await confirm(this.windows, question))) {
        return;
      }
    }
    const conflict = await this.vcs.console.action(t('Undoing {0}', short(hash)), () => this.vcs.undoCommit(hash), { undone });
    if (conflict !== undefined) {
      this.log.warn(`Undo of ${hash} undone:\n${conflict}`);
      void vscode.window.showWarningMessage(t('{0} was not undone: later commits depend on it. Nothing was changed.', short(hash)));
    } else {
      this.offerMessage(message);
    }
    await this.refresh();
  }

  /** Opens the message editor for one commit (Edit Commit Message) or several (Squash Commits). */
  private async startEditMessage(hashes: readonly string[]): Promise<void> {
    const head = this.vcs.repository?.state.HEAD?.commit;
    for (const hash of hashes) {
      // The message of the last commit can always change, even a merge.
      const problem = hashes.length === 1 && hash === head ? undefined : await this.vcs.rewriteProblem(hash);
      if (problem) {
        void vscode.window.showWarningMessage(t('{0} cannot be changed: {1}', short(hash), problem));
        return;
      }
    }
    const messages = await Promise.all(hashes.map((hash) => this.vcs.git(['show', '--no-patch', '--format=%B', hash], false)));
    const pushed = (await Promise.all(hashes.map((hash) => this.vcs.isPushed(hash)))).includes(true);
    this.post({ type: 'editMessage', hashes: [...hashes], message: squashMessage(messages.reverse()), pushed });
  }

  private async saveMessage(hashes: readonly string[], message: string): Promise<void> {
    const title = hashes.length === 1 ? t('Editing the message of {0}', short(hashes[0])) : t('Squashing {0} commits', String(hashes.length));
    const conflict = await this.vcs.console.action(title, () => this.vcs.squash(hashes, message), { undone });
    if (conflict !== undefined) {
      this.log.warn(`Rewrite of ${hashes.join(' ')} undone:\n${conflict}`);
      void vscode.window.showWarningMessage(t('Commits that stay depend on the ones that would move. Nothing was changed.'));
      return;
    }
    this.post({ type: 'messageSaved' });
    await this.refresh();
  }

  /**
   * IntelliJ's Drop Commit: removes the commit from the current branch with its changes, the commits
   * after it kept. Refused for a commit outside the branch, the first commit, with merges on the way,
   * which a rebase would flatten, and when files of the commit have local changes.
   */
  private async dropCommit(hash: string): Promise<void> {
    const git = (args: string[]) => this.vcs.git(args, false);
    const problem = await this.vcs.rewriteProblem(hash);
    if (problem) {
      void vscode.window.showWarningMessage(t('{0} cannot be dropped: {1}', short(hash), problem));
      return;
    }
    if ((await git(['rev-list', '--parents', '-n', '1', hash])).trim().split(/\s+/).length === 1) {
      void vscode.window.showWarningMessage(t('The first commit of the repository cannot be dropped.'));
      return;
    }
    const local = await this.vcs.localChangesIn(hash);
    if (local.length > 0) {
      void vscode.window.showWarningMessage(t('{0} cannot be dropped: {1}', short(hash), t('you have local changes in its files ({0}). Commit them or roll them back first.', local.join(', '))));
      return;
    }
    const subject = (await git(['log', '-1', '--format=%s', hash])).trim();
    const pushed = await this.vcs.isPushed(hash);
    const dropped = await confirm(this.windows, {
      title: t('Drop Commit'),
      question: t('Drop commit {0} "{1}"?', short(hash), subject),
      detail: [t('Warning: its changes will be lost. To take the commit back but keep its changes, use Undo Commit instead.'), pushed && t('It is already pushed: the branch will then need a force push.')].filter(Boolean).join('\n\n'),
      button: t('Drop'),
      irreversible: true,
    });
    if (dropped) {
      try {
        const conflict = await this.vcs.console.action(t('Dropping {0}', short(hash)), () => this.vcs.dropCommit(hash), { undone });
        if (conflict === undefined) {
          this.log.info(`Dropped ${hash} "${subject}"`);
        } else {
          this.log.warn(`Drop of ${hash} undone:\n${conflict}`);
          void vscode.window.showWarningMessage(t('{0} was not dropped: later commits depend on it. Nothing was changed.', short(hash)));
        }
      } catch (error) {
        void showGitError(error, this.log, t('Dropping {0}', short(hash)));
      }
      await this.refresh();
    }
  }

  private async reset(hash: string): Promise<void> {
    const branch = this.vcs.branch ?? 'HEAD';
    const modes = [
      { label: t('Soft'), description: t('Files are not changed, differences are staged for commit'), mode: '--soft' },
      { label: t('Mixed'), description: t('Files are not changed, differences are not staged'), mode: '--mixed' },
      { label: t('Hard'), description: t('Files are reverted, local changes are lost'), mode: '--hard' },
      { label: t('Keep'), description: t('Files are reverted, local changes are kept'), mode: '--keep' },
    ];
    const title = t('Reset \'{0}\' to {1}', branch, short(hash));
    const fields = [{ type: 'radio' as const, name: 'mode', value: '--mixed', choices: modes.map(({ mode, label, description }) => ({ value: mode, label, detail: description })) }];
    // The dialog says what each mode loses: it is the confirmation.
    const answer = await showDialog(this.windows, { title: t('Reset'), message: { text: title }, fields, buttons: [t('Reset')] }, async () => {
      const picked = await vscode.window.showQuickPick(modes, { title });
      if (!picked) {
        return undefined;
      }
      const question = { title: t('Reset'), question: t('Hard reset \'{0}\' to {1}?', branch, short(hash)), detail: t('Local changes will be lost.'), button: t('Reset'), irreversible: true };
      return picked.mode !== '--hard' || (await confirm(this.windows, question)) ? { button: 0, values: { mode: picked.mode } } : undefined;
    });
    if (answer) {
      await this.run(t('Resetting {0}', branch), ['reset', String(answer.values.mode), hash]);
    }
  }

  private html(webview: vscode.Webview): string {
    const nonce = randomBytes(16).toString('base64');
    const uri = (...parts: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, ...parts));
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; font-src ${webview.cspSource}; img-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${uri('media', 'product-icons.css')}">
<link rel="stylesheet" href="${uri('media', 'controls.css')}">
<link rel="stylesheet" href="${uri('media', 'git-log.css')}">
<link rel="stylesheet" href="${uri('media', 'git-console.css')}">
</head>
<body data-vscode-context='{"preventDefaultContextMenuItems": true}' data-lang="${language()}">
<div id="tabs" hidden></div>
<div id="app"></div>
<div id="console" tabindex="0" hidden></div>
<script nonce="${nonce}" src="${uri('dist', 'webview', 'gitLog.js')}"></script>
</body>
</html>`;
  }

  dispose(): void {
    clearTimeout(this.refreshTimer);
    this.disposables.forEach((d) => d.dispose());
  }
}

/** The conflict for which a rewrite of the history was given up. */
const undone = (conflict: string | undefined): boolean => conflict !== undefined;

function short(hash: string): string {
  return hash.slice(0, 8);
}
