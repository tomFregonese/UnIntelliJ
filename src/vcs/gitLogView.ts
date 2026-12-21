import { randomBytes } from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { showGitError } from './gitErrors';
import { language, t } from '../i18n/i18n';
import { CommitContext, CommitDetails, CommitRow, classifyRef, DEFAULT_FILTERS, FromGitLog, LogFilters, ToGitLog } from './gitLogProtocol';
import { validateBranchName } from './branchesLogic';
import { ChangedFile, committedLines, layoutGraph, logArgs, LogCommit, parseLog, parseNameStatus } from './logLogic';
import { VcsService } from './vcsService';
import { fileIconPath } from '../search/fileIcons';

export const GIT_LOG_VIEW = 'unintellij.gitLog';
const PAGE = 500;

function formatDate(seconds: number): string {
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

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly vcs: VcsService,
    private readonly log: vscode.LogOutputChannel,
  ) {
    this.disposables.push(
      vscode.window.registerWebviewViewProvider(GIT_LOG_VIEW, this, { webviewOptions: { retainContextWhenHidden: true } }),
      vcs.onDidChange(() => {
        // Reload when HEAD moves (commit, checkout, pull), not on every file change.
        const head = vcs.repository?.state.HEAD?.commit;
        if (head !== this.lastHead) {
          this.lastHead = head;
          this.scheduleRefresh();
        }
      }),
      vscode.commands.registerCommand('unintellij.git.showFileHistory', (uri?: vscode.Uri) => this.showFileHistory(uri)),
      vscode.commands.registerCommand('unintellij.git.showSelectionHistory', () => this.showSelectionHistory()),
      vscode.commands.registerCommand('unintellij.git.showLog', () => this.show({ ...DEFAULT_FILTERS })),
      vscode.commands.registerCommand('unintellij.git.copyRevision', (ctx: CommitContext) => vscode.env.clipboard.writeText(ctx.hash)),
      vscode.commands.registerCommand('unintellij.git.checkoutRevision', (ctx: CommitContext) => this.run(`Checking out ${short(ctx.hash)}`, ['checkout', ctx.hash])),
      vscode.commands.registerCommand('unintellij.git.newBranchHere', (ctx: CommitContext) => this.newBranch(ctx.hash)),
      vscode.commands.registerCommand('unintellij.git.newTag', (ctx: CommitContext) => this.newTag(ctx.hash)),
      vscode.commands.registerCommand('unintellij.git.cherryPick', (ctx: CommitContext) => this.run(`Cherry-picking ${short(ctx.hash)}`, ['cherry-pick', ctx.hash])),
      vscode.commands.registerCommand('unintellij.git.revertCommit', (ctx: CommitContext) => this.run(`Reverting ${short(ctx.hash)}`, ['revert', '--no-edit', ctx.hash])),
      vscode.commands.registerCommand('unintellij.git.resetToHere', (ctx: CommitContext) => this.reset(ctx.hash)),
      vscode.commands.registerCommand('unintellij.git.dropCommit', (ctx: CommitContext) => this.dropCommit(ctx.hash)),
    );
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const roots = ['dist/webview', 'media', 'icons'].map((p) => vscode.Uri.joinPath(this.context.extensionUri, ...p.split('/')));
    view.webview.options = { enableScripts: true, localResourceRoots: roots };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage((message: FromGitLog) => void this.onMessage(message));
    view.onDidDispose(() => (this.view = undefined));
  }

  /** Opens the Git tool window with the given filters. */
  async show(filters: LogFilters): Promise<void> {
    this.filters = filters;
    this.limit = PAGE;
    await vscode.commands.executeCommand(`${GIT_LOG_VIEW}.focus`);
    await this.refresh();
  }

  private async showFileHistory(uri?: vscode.Uri): Promise<void> {
    const target = uri ?? vscode.window.activeTextEditor?.document.uri;
    const root = this.vcs.repository?.rootUri.fsPath;
    if (!target || !root) {
      return;
    }
    await this.show({ ...DEFAULT_FILTERS, branch: 'HEAD', path: path.relative(root, target.fsPath).split(path.sep).join('/') });
  }

  /** IntelliJ's Show History for Selection: the commits that changed the selected lines. */
  private async showSelectionHistory(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    const root = this.vcs.repository?.rootUri.fsPath;
    if (!editor || editor.document.uri.scheme !== 'file' || !root) {
      return;
    }
    const { start, end } = editor.selection;
    const last = end.character === 0 && end.line > start.line ? end.line : end.line + 1;
    const file = path.relative(root, editor.document.uri.fsPath).split(path.sep).join('/');
    // The history is about committed lines: find them again under the local changes.
    await editor.document.save();
    try {
      const tracked = (await this.vcs.git(['ls-tree', 'HEAD', '--', file], false)).trim();
      const lines = tracked && committedLines(await this.vcs.git(['diff', '--no-ext-diff', '--unified=0', 'HEAD', '--', file], false), start.line + 1, last);
      if (!lines) {
        void vscode.window.showInformationMessage(t('These lines are not committed yet.'));
        return;
      }
      await this.show({ ...DEFAULT_FILTERS, path: file, lines });
    } catch (error) {
      void showGitError(error, this.log);
    }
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
      current: repository.state.HEAD?.name,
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

  private async onMessage(message: FromGitLog): Promise<void> {
    try {
      switch (message.type) {
        case 'ready':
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
        case 'openDiff':
          await this.openDiff(message.hash, message.file);
          break;
      }
    } catch (error) {
      void showGitError(error, this.log);
    }
  }

  private async openDiff(hash: string, file: ChangedFile): Promise<void> {
    const api = this.vcs.gitApi;
    const root = this.vcs.repository?.rootUri;
    if (!api || !root) {
      return;
    }
    const after = vscode.Uri.joinPath(root, file.path);
    const before = vscode.Uri.joinPath(root, file.oldPath ?? file.path);
    const title = `${path.basename(file.path)} (${short(hash)}^ ↔ ${short(hash)})`;
    if (file.status === 'A') {
      await vscode.window.showTextDocument(api.toGitUri(after, hash), { preview: true });
    } else if (file.status === 'D') {
      await vscode.window.showTextDocument(api.toGitUri(before, `${hash}^`), { preview: true });
    } else {
      await vscode.commands.executeCommand('vscode.diff', api.toGitUri(before, `${hash}^`), api.toGitUri(after, hash), title, { preview: true });
    }
  }

  private async run(title: string, args: string[]): Promise<void> {
    try {
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, () => this.vcs.git(args));
    } catch (error) {
      // Stopped on conflicts: the conflicts warning and the Commit tool window take it from here.
      if (!(await this.vcs.stoppedOnConflicts())) {
        void showGitError(error, this.log, title);
      }
    }
    await this.refresh();
  }

  private async newBranch(hash: string): Promise<void> {
    const name = await vscode.window.showInputBox({ title: t('New Branch from {0}', short(hash)), prompt: t('Branch name'), validateInput: validateBranchName });
    if (name) {
      await this.run(t('Creating branch {0}', name), ['checkout', '-b', name, hash]);
    }
  }

  private async newTag(hash: string): Promise<void> {
    const name = await vscode.window.showInputBox({ title: t('New Tag on {0}', short(hash)), prompt: t('Tag name'), validateInput: (v) => (/^[^\s~^:?*[\\]+$/.test(v) ? undefined : 'Invalid tag name') });
    if (name) {
      await this.run(t('Creating tag {0}', name), ['tag', name, hash]);
    }
  }

  /**
   * IntelliJ's Drop Commit: removes the commit from the current branch, its changes back in the
   * local changes, the commits after it kept. Refused for a commit outside the branch, the first
   * commit, and with merges on the way, which a rebase would flatten.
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
    const subject = (await git(['log', '-1', '--format=%s', hash])).trim();
    const pushed = (await git(['branch', '-r', '--contains', hash])).trim() !== '';
    const drop = t('Drop');
    const answer = await vscode.window.showWarningMessage(
      t('Drop commit {0} "{1}"?', short(hash), subject),
      {
        modal: true,
        detail: [t('Its changes go back to your local changes; the commits after it are kept.'), pushed && t('It is already pushed: the branch will then need a force push.')].filter(Boolean).join('\n\n'),
      },
      drop,
    );
    if (answer === drop) {
      try {
        const conflict = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Dropping {0}', short(hash)) }, () => this.vcs.dropCommit(hash));
        if (conflict !== undefined) {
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
    const branch = this.vcs.repository?.state.HEAD?.name ?? 'HEAD';
    const modes = [
      { label: t('Soft'), description: t('Files are not changed, differences are staged for commit'), mode: '--soft' },
      { label: t('Mixed'), description: t('Files are not changed, differences are not staged'), mode: '--mixed' },
      { label: t('Hard'), description: t('Files are reverted, local changes are lost'), mode: '--hard' },
      { label: t('Keep'), description: t('Files are reverted, local changes are kept'), mode: '--keep' },
    ];
    const picked = await vscode.window.showQuickPick(modes, { title: t('Reset \'{0}\' to {1}', branch, short(hash)) });
    if (!picked) {
      return;
    }
    if (picked.mode === '--hard') {
      const confirm = await vscode.window.showWarningMessage(t('Hard reset \'{0}\' to {1}? Local changes will be lost.', branch, short(hash)), { modal: true }, t('Reset'));
      if (confirm !== t('Reset')) {
        return;
      }
    }
    await this.run(t('Resetting {0}', branch), ['reset', picked.mode, hash]);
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
</head>
<body data-vscode-context='{"preventDefaultContextMenuItems": true}' data-lang="${language()}">
<div id="app"></div>
<script nonce="${nonce}" src="${uri('dist', 'webview', 'gitLog.js')}"></script>
</body>
</html>`;
  }

  dispose(): void {
    clearTimeout(this.refreshTimer);
    this.disposables.forEach((d) => d.dispose());
  }
}

function short(hash: string): string {
  return hash.slice(0, 8);
}
