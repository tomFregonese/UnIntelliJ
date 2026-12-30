import { randomBytes } from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { showGitError } from './gitErrors';
import { language, t } from '../i18n/i18n';
import { getSetting } from '../config/settings';
import { shortcutFor } from '../search/actions';
import { fileIconPath } from '../search/fileIcons';
import { isTestPath } from '../navigation/usagesLogic';
import { FileChange } from './changesLogic';
import { analyze, hasFindings, Problem } from './commitAnalysis';
import { CommitViewState, FileItem, FromCommitView, RowContext, ToCommitView } from './commitProtocol';
import { isUnusedImportIn, removeUnusedImports } from './unusedImports';
import { VcsService } from './vcsService';
import { rememberSideView } from '../appearance/sideView';
import { choose, confirm } from '../dialog/confirm';
import { askText, showDialog } from '../dialog/dialog';
import type { ModalWindows } from '../window/modalWindows';

export const COMMIT_VIEW = 'unintellij.commit';

const nameError = (name: string): string | undefined => (name.trim() ? undefined : t('Name is required'));

/** IntelliJ's Commit tool window (Alt+0 / Ctrl+K). */
export class CommitView implements vscode.WebviewViewProvider, vscode.Disposable {
  private view: vscode.WebviewView | undefined;
  private readonly disposables: vscode.Disposable[] = [];
  private pendingFocus = false;
  /** Message to put in the box once the view is there. */
  private pendingMessage: string | undefined;
  private lastHead: string | undefined;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly vcs: VcsService,
    private readonly log: vscode.LogOutputChannel,
    /** Called each time the tool window becomes visible. */
    private readonly onVisible: () => void,
    private readonly windows: ModalWindows,
  ) {
    this.disposables.push(
      vscode.window.registerWebviewViewProvider(COMMIT_VIEW, this, { webviewOptions: { retainContextWhenHidden: true } }),
      vcs.onDidChange(() => {
        this.postState();
        // The Amend list follows HEAD (commit, checkout, pull).
        const head = vcs.repository?.state.HEAD?.commit;
        if (head !== this.lastHead) {
          this.lastHead = head;
          void this.postAmendTargets();
        }
      }),
      vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('unintellij') && this.postState()),
      vscode.commands.registerCommand('unintellij.commit.showDiff', (ctx: RowContext) => this.forPaths(ctx, (p) => Promise.all(p.map((x) => this.showDiff(x, false))))),
      vscode.commands.registerCommand('unintellij.commit.jumpToSource', (ctx: RowContext) => this.forPaths(ctx, (p) => Promise.all(p.map((x) => vscode.window.showTextDocument(vscode.Uri.file(x), { preview: false }))))),
      vscode.commands.registerCommand('unintellij.commit.rollback', (ctx: RowContext) => this.forPaths(ctx, (p) => this.rollback(p))),
      vscode.commands.registerCommand('unintellij.commit.addToVcs', (ctx: RowContext) => this.forPaths(ctx, (p) => this.vcs.addToVcs(p))),
      vscode.commands.registerCommand('unintellij.commit.moveToChangelist', (ctx: RowContext) => this.forPaths(ctx, (p) => this.moveToChangelist(p))),
      vscode.commands.registerCommand('unintellij.commit.newChangelist', () => this.newChangelist()),
      vscode.commands.registerCommand('unintellij.commit.setActiveChangelist', (ctx: RowContext) => ctx.changelistId && this.vcs.setActiveChangelist(ctx.changelistId)),
      vscode.commands.registerCommand('unintellij.commit.renameChangelist', (ctx: RowContext) => this.renameChangelist(ctx.changelistId)),
      vscode.commands.registerCommand('unintellij.commit.deleteChangelist', (ctx: RowContext) => ctx.changelistId && this.vcs.deleteChangelist(ctx.changelistId)),
    );
  }

  /** Shows the tool window and focuses the commit message (Ctrl+K). */
  async focus(): Promise<void> {
    this.pendingFocus = true;
    await vscode.commands.executeCommand(`${COMMIT_VIEW}.focus`);
    if (this.view) {
      this.post({ type: 'focusMessage' });
      this.pendingFocus = false;
    }
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    this.disposables.push(rememberSideView(this.context.workspaceState, COMMIT_VIEW, view));
    const dist = vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview');
    const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    const icons = vscode.Uri.joinPath(this.context.extensionUri, 'icons');
    view.webview.options = { enableScripts: true, localResourceRoots: [dist, media, icons] };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage((message: FromCommitView) => void this.onMessage(message));
    view.onDidDispose(() => (this.view = undefined));
    view.onDidChangeVisibility(() => view.visible && this.onVisible());
    if (view.visible) {
      this.onVisible();
    }
  }

  state(): CommitViewState {
    if (!this.vcs.available) {
      return { available: false, reason: t('The built-in Git extension is disabled.'), changelistsEnabled: false, lists: [], unversioned: [], conflicts: [] };
    }
    const repository = this.vcs.repository;
    if (!repository) {
      return { available: false, reason: t('No Git repository in this workspace.'), changelistsEnabled: false, lists: [], unversioned: [], conflicts: [] };
    }
    const root = repository.rootUri.fsPath;
    const webview = this.view?.webview;
    const icon = (name: string): FileItem['icon'] => {
      if (!webview) {
        return undefined;
      }
      const { dark, light } = fileIconPath(this.context.extensionUri, name);
      return { dark: webview.asWebviewUri(dark).toString(), light: webview.asWebviewUri(light).toString() };
    };
    const item = (c: FileChange): FileItem => {
      const name = path.basename(c.path);
      const dir = path.relative(root, path.dirname(c.path)).split(path.sep).join('/');
      return { path: c.path, name, dir, status: c.status, icon: icon(name), test: isTestPath(`/${dir}/${name}`) };
    };
    const { lists, unversioned } = this.vcs.groupedChanges();
    // Conflicted files leave the changelists: they cannot be committed before they are resolved.
    const conflicted = (c: FileChange): boolean => c.status === 'C';
    const conflicts = lists.flatMap((l) => l.files.filter(conflicted));
    return {
      available: true,
      repository: path.basename(root),
      branch: repository.state.HEAD?.name ?? repository.state.HEAD?.commit?.slice(0, 8),
      changelistsEnabled: getSetting('vcs.changelists.enabled'),
      lists: lists.map((l) => ({ id: l.id, name: l.name, active: l.active, files: l.files.filter((c) => !conflicted(c)).map(item) })),
      unversioned: unversioned.map(item),
      conflicts: conflicts.map(item),
      commitShortcut: shortcutFor('unintellij.commit'),
    };
  }

  private post(message: ToCommitView): void {
    void this.view?.webview.postMessage(message);
  }

  /** Puts back the message of an undone commit, unless another one is being written. */
  offerMessage(message: string): void {
    if (this.view) {
      this.post({ type: 'setMessage', message, onlyIfEmpty: true });
    } else {
      this.pendingMessage = message;
    }
  }

  private postState(): void {
    this.post({ type: 'state', state: this.state() });
  }

  private async onMessage(message: FromCommitView): Promise<void> {
    try {
      switch (message.type) {
        case 'ready':
          this.postState();
          if (this.pendingMessage !== undefined) {
            this.offerMessage(this.pendingMessage);
            this.pendingMessage = undefined;
          }
          if (this.pendingFocus) {
            this.post({ type: 'focusMessage' });
            this.pendingFocus = false;
          }
          break;
        case 'refresh':
          await this.vcs.repository?.status();
          this.postState();
          break;
        case 'amend':
          if (message.enabled && message.message.trim() === '') {
            this.post({ type: 'setMessage', message: await this.vcs.lastCommitMessage() });
          }
          if (message.enabled) {
            await this.postAmendTargets();
          }
          break;
        case 'diff':
          await this.oneByOne(() => this.showDiff(message.path, false));
          break;
        case 'preview':
          await this.followSelection(message.path);
          break;
        case 'rollback':
          await this.rollback(message.paths);
          break;
        case 'newChangelist':
          await this.newChangelist();
          break;
        case 'resolve':
          await vscode.commands.executeCommand('unintellij.git.resolveConflicts', message.path);
          break;
        case 'commit':
          await this.commit(message);
          break;
      }
    } catch (error) {
      void showGitError(error, this.log);
    }
  }

  private async postAmendTargets(): Promise<void> {
    if (this.view) {
      this.post({ type: 'amendTargets', targets: await this.vcs.amendTargets().catch(() => []) });
    }
  }

  private async commit({ paths, message, amend, amendTarget, optimizeImports, push }: Extract<FromCommitView, { type: 'commit' }>): Promise<void> {
    const head = this.vcs.repository?.state.HEAD?.commit;
    if (amend && amendTarget && amendTarget !== head) {
      await this.amendOlder(amendTarget, paths, message, push, optimizeImports);
      return;
    }
    if (paths.length === 0 && !amend) {
      void vscode.window.showWarningMessage(t('No changes selected for commit.'));
      return;
    }
    if (message.trim() === '') {
      void vscode.window.showWarningMessage(t('Commit message is empty.'));
      return;
    }
    if (!(await this.analysisAccepted(paths, optimizeImports))) {
      return;
    }
    this.post({ type: 'busy', busy: true });
    try {
      if (optimizeImports) {
        await this.optimizeImports(paths);
      }
      await this.vcs.commit(paths, message, amend);
      this.post({ type: 'committed' });
      void vscode.window.setStatusBarMessage(t('$(check) {0} file{1} committed: {2}', paths.length, paths.length === 1 ? '' : 's', message.split('\n')[0]), 5000);
      if (push) {
        await vscode.commands.executeCommand('unintellij.push');
      }
    } finally {
      this.post({ type: 'busy', busy: false });
    }
  }

  /** Removes the unused imports of the files to commit, just before they are committed. */
  private async optimizeImports(paths: string[]): Promise<void> {
    const files = this.existing(paths);
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: t('Optimizing imports…') }, () => removeUnusedImports(files, this.log));
  }

  private existing(paths: string[]): string[] {
    const deleted = new Set(this.vcs.changes().filter((c) => c.status === 'D').map((c) => c.path));
    return paths.filter((p) => !deleted.has(p));
  }

  /**
   * IntelliJ's "Analyze code" before commit: errors, warnings and unused code (imports…) in the files to
   * commit, as the language servers already reported them (nothing is analyzed here). Whether the commit goes on.
   * A language server only reports the files it has open (TypeScript, Angular): those are the ones checked.
   * The unused imports are left out when they are about to be removed.
   */
  private async analysisAccepted(paths: string[], optimizeImports: boolean): Promise<boolean> {
    if (!getSetting('vcs.commit.analyzeCode')) {
      return true;
    }
    const files = this.existing(paths).map((p) => {
      const uri = vscode.Uri.file(p);
      const diagnostics = vscode.languages.getDiagnostics(uri);
      const removed = isUnusedImportIn(uri);
      return { uri, diagnostics: optimizeImports ? diagnostics.filter((d) => !removed(d)) : diagnostics };
    });
    const toProblem = (d: vscode.Diagnostic): Problem => ({
      severity: d.severity === vscode.DiagnosticSeverity.Error ? 'error' : d.severity === vscode.DiagnosticSeverity.Warning ? 'warning' : 'other',
      unused: d.tags?.includes(vscode.DiagnosticTag.Unnecessary) ?? false,
    });
    const found = analyze(files.map((f) => ({ path: f.uri.fsPath, problems: f.diagnostics.map(toProblem) })));
    if (!hasFindings(found)) {
      return true;
    }
    const details = [
      found.errors > 0 ? t('errors: {0}', found.errors) : '',
      found.warnings > 0 ? t('warnings: {0}', found.warnings) : '',
      found.unused > 0 ? t('unused code: {0}', found.unused) : '',
    ].filter(Boolean);
    const review = t('Review');
    const anyway = t('Commit Anyway');
    const answer = await choose(this.windows, { title: t('Code Analysis'), question: t('Code analysis found problems in {0} of the files to commit.', found.files), detail: details.join(', '), buttons: [review, anyway] });
    if (answer === review) {
      await this.reviewProblems(files);
    }
    return answer === anyway;
  }

  /** Opens the first file with an error (else a warning, else unused code) at its first problem, and the Problems view when it has something to list. */
  private async reviewProblems(files: { uri: vscode.Uri; diagnostics: vscode.Diagnostic[] }[]): Promise<void> {
    const rank = (d: vscode.Diagnostic): number => (d.severity === vscode.DiagnosticSeverity.Error ? 0 : d.severity === vscode.DiagnosticSeverity.Warning ? 1 : 2);
    const counted = (d: vscode.Diagnostic): boolean => rank(d) < 2 || (d.tags?.includes(vscode.DiagnosticTag.Unnecessary) ?? false);
    const first = files
      .flatMap((f) => f.diagnostics.filter(counted).map((d) => ({ uri: f.uri, d })))
      .sort((a, b) => rank(a.d) - rank(b.d))[0];
    if (first) {
      await vscode.window.showTextDocument(first.uri, { selection: first.d.range });
    }
    // The Problems view lists errors and warnings, not the faded unused code of TypeScript.
    if (files.some((f) => f.diagnostics.some((d) => rank(d) < 2))) {
      await vscode.commands.executeCommand('workbench.actions.view.problems');
    }
  }

  /** Amend of an older commit: confirmed when it is pushed, undone if a later commit conflicts. */
  private async amendOlder(target: string, paths: string[], message: string, push: boolean, optimizeImports: boolean): Promise<void> {
    if (message.trim() === '') {
      void vscode.window.showWarningMessage(t('Commit message is empty.'));
      return;
    }
    if (!(await this.analysisAccepted(paths, optimizeImports))) {
      return;
    }
    const short = target.slice(0, 8);
    const problem = await this.vcs.rewriteProblem(target);
    if (problem) {
      void vscode.window.showWarningMessage(t('{0} cannot be amended: {1}', short, problem));
      return;
    }
    const pushed = (await this.vcs.git(['branch', '-r', '--contains', target], false)).trim() !== '';
    if (pushed) {
      if (!(await confirm(this.windows, { title: t('Amend'), question: t('Amend {0}?', short), detail: t('It is already pushed: the branch will then need a force push.'), button: t('Amend') }))) {
        return;
      }
    }
    this.post({ type: 'busy', busy: true });
    try {
      if (optimizeImports) {
        await this.optimizeImports(paths);
      }
      const conflict = await this.vcs.amendOlder(target, paths, message);
      if (conflict !== undefined) {
        this.log.warn(`Amend of ${target} undone:\n${conflict}`);
        void vscode.window.showWarningMessage(t('{0} was not amended: these changes conflict with a later commit. Nothing was changed; your changes are still here.', short));
        return;
      }
      this.post({ type: 'committed' });
      void vscode.window.setStatusBarMessage(t('$(check) {0} amended: {1}', short, message.split('\n')[0]), 5000);
      if (push) {
        await vscode.commands.executeCommand('unintellij.push');
      }
    } finally {
      this.post({ type: 'busy', busy: false });
    }
  }

  /** A diff already on screen changes to the file selected in the list; over anything else, only a double click or Enter opens one. */
  private followSelection(filePath: string): Promise<void> {
    return this.oneByOne(async () => {
      const active = vscode.window.tabGroups.activeTabGroup.activeTab;
      if (active && (active === this.diffTab || active.input instanceof vscode.TabInputTextDiff)) {
        await this.showDiff(filePath, true);
      }
    });
  }

  /** Each diff waits for the one before: what is on screen is only known once it is open. */
  private oneByOne(task: () => Promise<void>): Promise<void> {
    const run = this.lastDiff.then(task);
    this.lastDiff = run.catch(() => undefined);
    return run;
  }

  private lastDiff: Promise<void> = Promise.resolve();

  /**
   * Shows a file's changes. As a preview (single click, arrow keys) the focus stays in the Commit
   * tool window and the previous preview tab is replaced, even with preview editors turned off;
   * otherwise (double click, Enter) the editor gets the focus and the tab is kept.
   */
  private async showDiff(filePath: string, asPreview: boolean): Promise<void> {
    const change = this.vcs.changes().find((c) => c.path === filePath);
    const uri = vscode.Uri.file(filePath);
    const api = this.vcs.gitApi;
    const options = { preview: true, preserveFocus: asPreview };
    const previous = this.previewTab;
    if (!change || !api || change.status === 'A' || change.status === 'U') {
      await vscode.window.showTextDocument(uri, options);
    } else if (change.status === 'D') {
      await vscode.window.showTextDocument(api.toGitUri(uri, 'HEAD'), options);
    } else {
      await vscode.commands.executeCommand('vscode.diff', api.toGitUri(uri, 'HEAD'), uri, `${path.basename(filePath)} (${this.headLabel()} ↔ ${t('Your version')})`, options);
    }
    const active = vscode.window.tabGroups.activeTabGroup.activeTab;
    if (previous && previous !== active && !previous.isDirty && !previous.isPinned && vscode.window.tabGroups.all.some((g) => g.tabs.includes(previous))) {
      await vscode.window.tabGroups.close(previous, true);
    }
    this.previewTab = asPreview ? active : undefined;
    this.diffTab = active;
  }

  /** IntelliJ's left diff header: the base revision. */
  private headLabel(): string {
    const commit = this.vcs.repository?.state.HEAD?.commit;
    return commit ? `HEAD ${commit.slice(0, 8)}` : 'HEAD';
  }

  /** Tab opened by the last diff preview, replaced by the next one. */
  private previewTab: vscode.Tab | undefined;

  /** Tab of the last file shown: a new or deleted file opens in a plain editor, not in a diff. */
  private diffTab: vscode.Tab | undefined;

  private async rollback(paths: readonly string[]): Promise<void> {
    if (paths.length === 0) {
      return;
    }
    const changes = this.vcs.changes().filter((c) => paths.includes(c.path));
    const deletes = changes.filter((c) => c.status === 'A' || c.status === 'U');
    const detail = deletes.length > 0 ? t('{0} new file(s) will be deleted.', deletes.length) : undefined;
    const question = paths.length === 1 ? t('Rollback changes in {0}?', path.basename(paths[0])) : t('Rollback changes in {0} files?', paths.length);
    if (await confirm(this.windows, { title: t('Rollback'), question, detail, button: t('Rollback') })) {
      await this.vcs.rollback(paths);
    }
  }

  private async newChangelist(): Promise<void> {
    const answer = await askText(this.windows, {
      title: t('New Changelist'),
      label: t('Name'),
      validate: nameError,
      button: t('Create'),
      checkbox: { label: t('Set active'), checked: false, question: t('Set as active changelist?') },
    });
    if (answer) {
      await this.vcs.newChangelist(answer.text.trim(), answer.checked);
    }
  }

  private async renameChangelist(id: string | undefined): Promise<void> {
    const list = this.vcs.changelistNames().find((l) => l.id === id);
    if (!list) {
      return;
    }
    const name = (await askText(this.windows, { title: t('Rename Changelist'), label: t('New name'), value: list.name, validate: nameError, button: t('Rename') }))?.text;
    if (name) {
      await this.vcs.renameChangelist(list.id, name.trim());
    }
  }

  private async moveToChangelist(paths: string[]): Promise<void> {
    const target = await this.askChangelist(paths);
    if (!target) {
      return;
    }
    if ('name' in target) {
      await this.vcs.newChangelist(target.name.trim(), false);
    }
    const id = 'id' in target ? target.id : this.vcs.changelistNames().at(-1)!.id;
    await this.vcs.moveToChangelist(paths, id);
  }

  /** An existing changelist, or the name of a new one. */
  private async askChangelist(paths: string[]): Promise<{ id: string } | { name: string } | undefined> {
    const title = t('Move to Another Changelist');
    const others = this.vcs.otherChangelists(paths);
    if (others.length === 0) {
      const answer = await askText(this.windows, { title, label: t('New changelist'), validate: nameError, button: t('Move') });
      return answer && { name: answer.text };
    }
    const NEW = '';
    const answer = await showDialog(
      this.windows,
      {
        title,
        fields: [{ type: 'radio', name: 'id', value: others[0].id, choices: [...others.map(({ id, name }) => ({ value: id, label: name })), { value: NEW, label: t('New changelist'), text: 'name' }] }],
        validate: { name: (name, { id }) => (id === NEW ? nameError(name) : undefined) },
        buttons: [t('Move')],
      },
      async (values) => {
        const picked = await vscode.window.showQuickPick([...others.map(({ id, name }) => ({ label: name, id })), { label: t('$(add) New Changelist…'), id: NEW }], { title });
        const name = picked?.id === NEW ? await vscode.window.showInputBox({ title: t('New Changelist'), prompt: t('Name'), validateInput: nameError }) : '';
        return picked && name !== undefined ? { button: 0, values: { ...values, id: picked.id, name } } : undefined;
      },
    );
    if (!answer) {
      return undefined;
    }
    const { id, name } = answer.values;
    return id === NEW ? { name: String(name) } : { id: String(id) };
  }

  private async forPaths(ctx: RowContext | undefined, action: (paths: string[]) => Thenable<unknown>): Promise<void> {
    try {
      if (ctx?.paths && ctx.paths.length > 0) {
        await action(ctx.paths);
      }
    } catch (error) {
      void showGitError(error, this.log);
    }
  }

  private html(webview: vscode.Webview): string {
    const nonce = randomBytes(16).toString('base64');
    const script = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview', 'commit.js'));
    const style = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'commit.css'));
    const controls = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'controls.css'));
    const iconStyle = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'media', 'product-icons.css'));
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; font-src ${webview.cspSource}; img-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${iconStyle}">
<link rel="stylesheet" href="${controls}">
<link rel="stylesheet" href="${style}">
</head>
<body data-vscode-context='{"preventDefaultContextMenuItems": true}' data-lang="${language()}">
<div id="app"></div>
<script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
