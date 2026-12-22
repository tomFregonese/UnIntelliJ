import { randomBytes } from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { showGitError } from './gitErrors';
import { language, t } from '../i18n/i18n';
import { CommitContext, CommitDetails, CommitRow, classifyRef, Comparison, DEFAULT_FILTERS, FileIcons, FromGitLog, LogFilters, ToGitLog } from './gitLogProtocol';
import { validateBranchName } from './branchesLogic';
import { ChangedFile, hashArgs, layoutGraph, logArgs, LogCommit, parseLog, parseNameStatus } from './logLogic';
import { VcsService } from './vcsService';
import { RebaseEntry, rebaseEntries, squashMessage, subjectOf } from './historyRewriteLogic';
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
    /** Puts a message in the Commit box. */
    private readonly offerMessage: (message: string) => void,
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
      vscode.commands.registerCommand('unintellij.git.showCommit', (hash: string) => this.showCommit(hash)),
      vscode.commands.registerCommand('unintellij.git.showLog', () => this.show({ ...DEFAULT_FILTERS })),
      vscode.commands.registerCommand('unintellij.git.copyRevision', (ctx: CommitContext) => vscode.env.clipboard.writeText(ctx.hash)),
      vscode.commands.registerCommand('unintellij.git.checkoutRevision', (ctx: CommitContext) => this.run(`Checking out ${short(ctx.hash)}`, ['checkout', ctx.hash])),
      vscode.commands.registerCommand('unintellij.git.newBranchHere', (ctx: CommitContext) => this.newBranch(ctx.hash)),
      vscode.commands.registerCommand('unintellij.git.newTag', (ctx: CommitContext) => this.newTag(ctx.hash)),
      vscode.commands.registerCommand('unintellij.git.cherryPick', (ctx: CommitContext) => this.run(`Cherry-picking ${short(ctx.hash)}`, ['cherry-pick', ...[...ctx.hashes].reverse()])),
      vscode.commands.registerCommand('unintellij.git.revertCommit', (ctx: CommitContext) => this.run(`Reverting ${short(ctx.hash)}`, ['revert', '--no-edit', ctx.hash])),
      vscode.commands.registerCommand('unintellij.git.resetToHere', (ctx: CommitContext) => this.reset(ctx.hash)),
      vscode.commands.registerCommand('unintellij.git.dropCommit', (ctx: CommitContext) => this.dropCommit(ctx.hash)),
      vscode.commands.registerCommand('unintellij.git.undoCommit', () => this.guard(() => this.undoCommit())),
      vscode.commands.registerCommand('unintellij.git.editCommitMessage', (ctx: CommitContext) => this.guard(() => this.startEditMessage([ctx.hash]))),
      vscode.commands.registerCommand('unintellij.git.squashCommits', (ctx: CommitContext) => this.guard(() => this.startEditMessage(ctx.hashes))),
      vscode.commands.registerCommand('unintellij.git.compareVersions', (ctx: CommitContext) =>
        // Newest first in the log: the older one goes on the left of the diffs.
        this.guard(async () => this.post({ type: 'comparison', comparison: await this.compare(ctx.hashes[1], ctx.hashes[0]) })),
      ),
      vscode.commands.registerCommand('unintellij.git.fixupCommit', (ctx: CommitContext) => this.guard(() => this.prepareCommitFor('fixup', ctx.hash))),
      vscode.commands.registerCommand('unintellij.git.squashInto', (ctx: CommitContext) => this.guard(() => this.prepareCommitFor('squash', ctx.hash))),
      vscode.commands.registerCommand('unintellij.git.interactiveRebase', (ctx: CommitContext) => this.guard(() => this.startRebase(ctx.hash))),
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

  /** The log on one commit, with its details. */
  private async showCommit(hash: string): Promise<void> {
    await this.show({ ...DEFAULT_FILTERS, branch: 'all', text: hash.slice(0, 12) });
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
      const byHash = hashArgs(filters);
      // No commit of that hash: maybe a word of a message.
      const found = byHash && (await this.vcs.git(byHash, false).catch(() => undefined));
      commits = parseLog(found ?? (await this.vcs.git(logArgs(filters, limit + 1), false)));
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
    return { hash: full.trim(), author, email, date: formatDate(Number(date)), message: message.join('\0').trim(), files, icons: this.icons(files) };
  }

  /** The files that differ between two commits, whatever the commits between them. */
  async compare(from: string, to: string): Promise<Comparison> {
    const files = parseNameStatus(await this.vcs.git(['diff', '--name-status', '-M', from, to], false));
    return { from, to, files, icons: this.icons(files) };
  }

  private icons(files: readonly ChangedFile[]): FileIcons {
    const webview = this.view?.webview;
    const icons: FileIcons = {};
    for (const name of new Set(files.map((f) => path.posix.basename(f.path)))) {
      if (webview) {
        const { dark, light } = fileIconPath(this.context.extensionUri, name);
        icons[name] = { dark: webview.asWebviewUri(dark).toString(), light: webview.asWebviewUri(light).toString() };
      }
    }
    return icons;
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
        case 'startEditMessage':
          await this.startEditMessage([message.hash]);
          break;
        case 'saveMessage':
          await this.saveMessage(message.hashes, message.message);
          break;
        case 'rebase':
          await this.rebase(message.entries);
          break;
        case 'openDiff':
          await this.openDiff(message.from ?? `${message.hash}^`, message.hash, message.file);
          break;
      }
    });
  }

  private async openDiff(from: string, hash: string, file: ChangedFile): Promise<void> {
    const api = this.vcs.gitApi;
    const root = this.vcs.repository?.rootUri;
    if (!api || !root) {
      return;
    }
    const after = vscode.Uri.joinPath(root, file.path);
    const before = vscode.Uri.joinPath(root, file.oldPath ?? file.path);
    const title = `${path.basename(file.path)} (${from === `${hash}^` ? `${short(hash)}^` : short(from)} ↔ ${short(hash)})`;
    if (file.status === 'A') {
      await vscode.window.showTextDocument(api.toGitUri(after, hash), { preview: true });
    } else if (file.status === 'D') {
      await vscode.window.showTextDocument(api.toGitUri(before, from), { preview: true });
    } else {
      await vscode.commands.executeCommand('vscode.diff', api.toGitUri(before, from), api.toGitUri(after, hash), title, { preview: true });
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

  /** IntelliJ's Undo Commit: the last commit goes back to the local changes, its message to the Commit box. */
  private async undoCommit(): Promise<void> {
    const parents = (await this.vcs.git(['rev-list', '--parents', '-n', '1', 'HEAD'], false)).trim().split(/\s+/).length - 1;
    if (parents > 1) {
      void vscode.window.showWarningMessage(t('A merge commit cannot be undone.'));
      return;
    }
    if (await this.vcs.isPushed('HEAD')) {
      const undo = t('Undo Commit');
      const answer = await vscode.window.showWarningMessage(t('Undo the last commit?'), { modal: true, detail: t('It is already pushed: the branch will then need a force push.') }, undo);
      if (answer !== undo) {
        return;
      }
    }
    this.offerMessage(await this.vcs.undoLastCommit());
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
    const conflict = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, () => this.vcs.squash(hashes, message));
    if (conflict !== undefined) {
      this.log.warn(`Rewrite of ${hashes.join(' ')} undone:\n${conflict}`);
      void vscode.window.showWarningMessage(t('Commits that stay depend on the ones that would move. Nothing was changed.'));
      return;
    }
    this.post({ type: 'messageSaved' });
    await this.refresh();
  }

  /** IntelliJ's Fixup and Squash Into: a message for the next commit, which an interactive rebase then folds into this one. */
  private async prepareCommitFor(kind: 'fixup' | 'squash', hash: string): Promise<void> {
    if (await this.cannotRewrite(hash)) {
      return;
    }
    this.offerMessage(`${kind}! ${subjectOf(await this.vcs.git(['show', '--no-patch', '--format=%B', hash], false))}`);
    await vscode.commands.executeCommand('unintellij.commit');
  }

  private async cannotRewrite(hash: string): Promise<boolean> {
    const problem = await this.vcs.rewriteProblem(hash);
    if (problem) {
      void vscode.window.showWarningMessage(t('{0} cannot be changed: {1}', short(hash), problem));
    }
    return problem !== undefined;
  }

  /** IntelliJ's Interactively Rebase from Here: opens the list of the commits from this one to HEAD. */
  private async startRebase(hash: string): Promise<void> {
    if (await this.cannotRewrite(hash)) {
      return;
    }
    const format = '--format=%H%n%B%x00';
    const log = (await this.vcs.git(['show', '--no-patch', format, hash], false)) + (await this.vcs.git(['log', '--reverse', format, `${hash}..HEAD`], false));
    const commits = log
      .split('\0')
      .map((record) => record.trim())
      .filter(Boolean)
      .map((record) => ({ hash: record.split('\n', 1)[0], message: record.slice(record.indexOf('\n') + 1).trim() }));
    this.post({ type: 'editRebase', entries: rebaseEntries(commits), pushed: await this.vcs.isPushed(hash) });
  }

  private async rebase(entries: readonly RebaseEntry[]): Promise<void> {
    try {
      const hashes = entries.map((e) => e.hash);
      const branch = (await this.vcs.git(['rev-list', `-n${hashes.length}`, 'HEAD'], false)).split('\n').filter(Boolean);
      if (branch.length !== hashes.length || branch.some((hash) => !hashes.includes(hash))) {
        void vscode.window.showWarningMessage(t('The branch has changed since the list was opened. Nothing was changed.'));
        return;
      }
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Rebasing {0} commits', String(entries.length)) }, () => this.vcs.interactiveRebase(branch.at(-1)!, entries));
    } finally {
      this.post({ type: 'rebased' });
      await this.refresh();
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
    const pushed = await this.vcs.isPushed(hash);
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
