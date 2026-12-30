import { randomBytes } from 'node:crypto';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { writeFilesToClipboard } from './fileClipboard';
import { VcsService } from '../vcs/vcsService';
import { compareEntries, displayPath, folderIcon, groupPackages, isHiddenPath, MODULE_MARKERS, oneAtATime, pathSegments, PROJECT_MODES, ProjectMode, rootKind, RootKind, rowAfterCollapse, sameName, stemRange, topLeftOpen, validateFileName } from './projectLogic';
import { FromProjectView, GitDecorations, GitStatus, ProjectContext, ProjectNode, ProjectSnapshot, ToProjectView } from './projectProtocol';
import { fileIcons, folderIcons, IconPair } from '../search/fileIconTheme';
import { isTestPath } from '../navigation/usagesLogic';
import { confirm } from '../dialog/confirm';
import { askText } from '../dialog/dialog';
import { t } from '../i18n/i18n';
import type { ModalWindows } from '../window/modalWindows';
import { rememberSideView } from '../appearance/sideView';
import { folderLabel, workspaceFolderAt } from './workspaceFolder';

export const PROJECT_VIEW = 'unintellij.project';
const MODE_KEY = 'project.mode';
const SHOW_HIDDEN_KEY = 'project.showHidden';
/** The open folders of a mode, by URI: VS Code's own tree remembered them too. */
const OPEN_KEY = 'project.open.';
/** Expand All stops there: a whole dependency tree would take minutes and be unreadable. */
const EXPAND_LIMIT = 2000;
/** Folders Expand All reads at the same time, then shows. */
const EXPAND_BATCH = 32;
const EXPANDING_CONTEXT = 'unintellij.project.expanding';
/** Dependencies and build output: Expand All shows them but does not open them. */
const NOT_EXPANDED = new Set(['node_modules', '.git', 'target', 'build', 'dist', 'out', '.angular', '.gradle', 'bin']);
const canExpand = (folder: Entry) => !NOT_EXPANDED.has(path.posix.basename(folder.uri.path));

/** A file or folder of the tree, as the host knows it (the webview only gets {@link ProjectNode}s). */
interface Entry {
  id: string;
  uri: vscode.Uri;
  directory: boolean;
  module: boolean;
  kind: RootKind;
  parent?: string;
  workspaceRoot?: boolean;
}

/**
 * IntelliJ's Project tool window: the "Project ▾" selector switches between Project (modules and
 * source roots), Packages, Project Files, Open Files and Changed Files. File operations (new,
 * rename with reference updates, delete to trash, drag and drop, copy path) work in every mode.
 *
 * It is a webview, not a tree view: VS Code gives every name the selection color when a row of a tree
 * is selected, so a file that Git shows in red or green turned black. The webview draws the rows itself
 * (see `webview/project.ts`) and keeps the Git colors; this class reads the disk and the Git state and
 * does the file operations.
 */
export class ProjectView implements vscode.WebviewViewProvider, vscode.Disposable {
  private view: vscode.WebviewView | undefined;
  private readonly disposables: vscode.Disposable[] = [];
  private known = new Map<string, Entry>();
  private readonly packages = new Map<string, vscode.Uri[]>();
  private refreshTimer: NodeJS.Timeout | undefined;
  private gitTimer: NodeJS.Timeout | undefined;
  private mode: ProjectMode;
  /** Open folders of the current mode (their children are sent with every snapshot). */
  private open = new Set<string>();
  /** The Expand All under way. */
  private expanding: { stopped: boolean } | undefined;
  /** IntelliJ's eye: files and folders hidden by `files.exclude` shown too. */
  private showHidden: boolean;
  /** The rows selected in the webview: what the commands act on when they are not given the rows. */
  private selection: string[] = [];
  /**
   * Files copied (Ctrl+C) or cut (Ctrl+X) in the view, for Ctrl+V. Their paths also go to the system
   * clipboard as text (pasted in an editor, like IntelliJ): once something else is copied, Ctrl+V in
   * the view no longer pastes these files.
   */
  private clipboard: { uris: vscode.Uri[]; cut: boolean; text: string } | undefined;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly vcs: VcsService,
    private readonly log: vscode.LogOutputChannel,
    private readonly windows: ModalWindows,
  ) {
    this.mode = context.workspaceState.get<ProjectMode>(MODE_KEY, 'project');
    this.showHidden = context.workspaceState.get<boolean>(SHOW_HIDDEN_KEY, false);
    this.loadOpen();
    void vscode.commands.executeCommand('setContext', 'unintellij.project.showHidden', this.showHidden);
    const watcher = vscode.workspace.createFileSystemWatcher('**/*');
    this.disposables.push(
      vscode.window.registerWebviewViewProvider(PROJECT_VIEW, this, { webviewOptions: { retainContextWhenHidden: true } }),
      watcher,
      watcher.onDidCreate(() => this.refreshSoon()),
      watcher.onDidDelete(() => this.refreshSoon()),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.refreshSoon()),
      vscode.window.tabGroups.onDidChangeTabs(() => this.mode === 'openFiles' && this.refreshSoon()),
      vcs.onDidChange(() => {
        this.gitSoon();
        if (this.mode === 'changedFiles') {
          this.refreshSoon();
        }
      }),
      vscode.commands.registerCommand('unintellij.project.selectMode', () => this.selectMode()),
      vscode.commands.registerCommand('unintellij.project.selectOpenedFile', () => this.selectOpenedFile()),
      vscode.commands.registerCommand('unintellij.project.newFile', (ctx?: ProjectContext) => this.create(ctx, false)),
      vscode.commands.registerCommand('unintellij.project.newFolder', (ctx?: ProjectContext) => this.create(ctx, true)),
      vscode.commands.registerCommand('unintellij.project.rename', (ctx?: ProjectContext) => this.rename(ctx)),
      vscode.commands.registerCommand('unintellij.project.delete', (ctx?: ProjectContext) => this.delete(ctx)),
      vscode.commands.registerCommand('unintellij.project.copy', (ctx?: ProjectContext) => this.toClipboard(ctx, false)),
      vscode.commands.registerCommand('unintellij.project.cut', (ctx?: ProjectContext) => this.toClipboard(ctx, true)),
      vscode.commands.registerCommand('unintellij.project.paste', (ctx?: ProjectContext) => this.paste(ctx)),
      vscode.commands.registerCommand('unintellij.project.copyPath', (ctx?: ProjectContext) => this.copyPaths(ctx, false)),
      vscode.commands.registerCommand('unintellij.project.copyRelativePath', (ctx?: ProjectContext) => this.copyPaths(ctx, true)),
      vscode.commands.registerCommand('unintellij.project.revealInOs', (ctx?: ProjectContext) => this.withUri(ctx, (uri) => vscode.commands.executeCommand('revealFileInOS', uri))),
      vscode.commands.registerCommand('unintellij.project.openInTerminal', (ctx?: ProjectContext) => this.withUri(ctx, (uri, dir) => vscode.window.createTerminal({ cwd: dir ? uri : vscode.Uri.joinPath(uri, '..') }).show())),
      vscode.commands.registerCommand('unintellij.project.addToGit', (ctx?: ProjectContext) => vscode.commands.executeCommand('unintellij.vcs.addNew', this.selected(ctx).map((x) => x.uri))),
      vscode.commands.registerCommand('unintellij.project.refresh', () => this.refresh()),
      vscode.commands.registerCommand('unintellij.project.collapseAll', () => this.collapseAll()),
      vscode.commands.registerCommand('unintellij.project.expandAll', () => this.expandAll()),
      vscode.commands.registerCommand('unintellij.project.stopExpanding', () => this.stopExpanding()),
      vscode.commands.registerCommand('unintellij.project.showHiddenFiles', () => this.setShowHidden(true)),
      vscode.commands.registerCommand('unintellij.project.hideHiddenFiles', () => this.setShowHidden(false)),
      vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('files.exclude') && this.refreshSoon()),
    );
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    this.disposables.push(rememberSideView(this.context.workspaceState, PROJECT_VIEW, view));
    const dist = vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview');
    const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
    const icons = vscode.Uri.joinPath(this.context.extensionUri, 'icons');
    view.webview.options = { enableScripts: true, localResourceRoots: [dist, media, icons] };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage((message: FromProjectView) => void this.onMessage(message));
    view.onDidDispose(() => {
      this.view = undefined;
      void vscode.commands.executeCommand('setContext', 'unintellij.project.focused', false);
    });
    this.updateTitle();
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
<link rel="stylesheet" href="${uri('media', 'project.css')}">
</head>
<body data-vscode-context='{"preventDefaultContextMenuItems": true}'>
<div id="app"></div>
<script nonce="${nonce}" src="${uri('dist', 'webview', 'project.js')}"></script>
</body>
</html>`;
  }

  private post(message: ToProjectView): void {
    void this.view?.webview.postMessage(message);
  }

  private async onMessage(message: FromProjectView): Promise<void> {
    switch (message.type) {
      case 'error':
        this.log.error(`Project view page: ${message.message}`);
        break;
      case 'ready':
        await this.postSnapshot();
        this.gitSoon(0);
        break;
      case 'open': {
        const entry = this.known.get(message.id);
        if (entry && !entry.directory) {
          await vscode.commands.executeCommand('vscode.open', entry.uri);
        }
        break;
      }
      case 'expand':
        await this.setOpen(message.id, message.open);
        break;
      case 'select':
        this.selection = message.ids;
        break;
      case 'move':
        await this.move(message.ids, message.target);
        break;
      case 'focus':
        await vscode.commands.executeCommand('setContext', 'unintellij.project.focused', message.focused);
        break;
    }
  }

  // --- Snapshot -------------------------------------------------------------------------------------

  private refreshSoon(): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => this.refresh(), 300);
  }

  private refresh(): void {
    clearTimeout(this.refreshTimer);
    void this.postSnapshot();
  }

  private updateTitle(): void {
    if (this.view) {
      this.view.title = PROJECT_MODES.find((m) => m.id === this.mode)!.label;
    }
  }

  private loadOpen(): void {
    const stored = this.context.workspaceState.get<string[]>(OPEN_KEY + this.mode);
    const roots = this.mode === 'project' || this.mode === 'files' ? (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.toString()) : [];
    this.open = new Set(stored ?? roots);
  }

  private saveOpen(): void {
    void this.context.workspaceState.update(OPEN_KEY + this.mode, [...this.open]);
  }

  private async setOpen(id: string, open: boolean): Promise<void> {
    if (open) {
      this.open.add(id);
      const children: Record<string, ProjectNode[]> = {};
      await this.loadChildren([id], children);
      this.post({ type: 'children', children });
    } else {
      this.stopExpanding();
      this.open.delete(id);
    }
    this.saveOpen();
  }

  /** Children of these folders and, down the tree, of the folders that were left open inside them. */
  private async loadChildren(ids: string[], out: Record<string, ProjectNode[]>): Promise<void> {
    let level = ids;
    while (level.length > 0) {
      const lists = await Promise.all(level.map(async (id) => [id, await this.childrenOf(id)] as const));
      level = [];
      for (const [id, nodes] of lists) {
        out[id] = nodes;
        level.push(...nodes.filter((n) => n.dir && this.open.has(n.id)).map((n) => n.id));
      }
    }
  }

  /** What the tree shows now: the rows of the current mode, with the children of every open folder. */
  async snapshot(): Promise<ProjectSnapshot> {
    // The entries of the last read are kept: a click or an expand that comes while this one runs must find them.
    const roots = await this.roots();
    const children: Record<string, ProjectNode[]> = {};
    await this.loadChildren(roots.filter((n) => n.dir && this.open.has(n.id)).map((n) => n.id), children);
    return { mode: this.mode, roots, children, open: [...this.open] };
  }

  /** Sends the tree. Requests that come while one is being read share the next one, so the view never gets an older tree last. */
  private readonly postSnapshot = oneAtATime(async () => {
    const view = this.view;
    if (!view) {
      return;
    }
    try {
      const snapshot = await this.snapshot();
      this.post({ type: 'snapshot', snapshot, iconBase: view.webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'icons')).toString() });
    } catch (error) {
      this.log.error(`Project view: cannot read the tree: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
      this.post({ type: 'failed', message: t('The project could not be read. See the UnIntelliJ output.') });
    }
  });

  // --- Tree data -----------------------------------------------------------------------------------

  private remember(entry: Entry): Entry {
    this.known.set(entry.id, entry);
    return entry;
  }

  private fsEntry(uri: vscode.Uri, directory: boolean, extra: Partial<Entry> = {}): Entry {
    return this.remember({ id: uri.toString(), uri, directory, module: false, kind: undefined, ...extra });
  }

  private async roots(): Promise<ProjectNode[]> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    switch (this.mode) {
      case 'project':
      case 'files':
        return Promise.all(folders.map(async (f) => this.node(this.fsEntry(f.uri, true, { module: this.mode === 'project' && (await this.isModule(f.uri)), workspaceRoot: true }))));
      case 'packages':
        return this.packageNodes();
      case 'openFiles': {
        const uris = new Map<string, vscode.Uri>();
        for (const tab of vscode.window.tabGroups.all.flatMap((g) => g.tabs)) {
          if (tab.input instanceof vscode.TabInputText) {
            uris.set(tab.input.uri.toString(), tab.input.uri);
          }
        }
        return this.flatFiles([...uris.values()], t('No open files'));
      }
      case 'changedFiles': {
        const uris = this.vcs.changes().filter((c) => c.status !== 'D').map((c) => vscode.Uri.file(c.path));
        return this.flatFiles(uris, t('No local changes'));
      }
    }
  }

  private flatFiles(uris: vscode.Uri[], empty: string): ProjectNode[] {
    if (uris.length === 0) {
      return [{ id: `message:${empty}`, name: empty, kind: 'message', dir: false }];
    }
    return uris
      .sort((a, b) => path.basename(a.fsPath).localeCompare(path.basename(b.fsPath)))
      .map((uri) => this.node(this.fsEntry(uri, false)));
  }

  private async packageNodes(): Promise<ProjectNode[]> {
    const files = await vscode.workspace.findFiles('**/src/{main,test}/{java,kotlin}/**/*.{java,kt}', '**/{node_modules,target,build}/**', 20000);
    this.packages.clear();
    if (files.length === 0) {
      const empty = t('No Java packages in this project');
      return [{ id: `message:${empty}`, name: empty, kind: 'message', dir: false }];
    }
    const relative = new Map<string, vscode.Uri>();
    for (const uri of files) {
      const match = /\/src\/(?:main|test)\/(?:java|kotlin)\/(.+)$/.exec(uri.path);
      if (match) {
        relative.set(`${match[1]}\u0000${uri.toString()}`, uri);
      }
    }
    const grouped = groupPackages([...relative.keys()].map((k) => k.split('\u0000')[0]));
    const byPath = new Map<string, vscode.Uri[]>();
    for (const [key, uri] of relative) {
      const rel = key.split('\u0000')[0];
      byPath.set(rel, [...(byPath.get(rel) ?? []), uri]);
    }
    return [...grouped.entries()].map(([name, rels]) => {
      const id = `package:${name}`;
      this.packages.set(id, [...new Set(rels)].flatMap((r) => byPath.get(r) ?? []).sort((a, b) => path.basename(a.path).localeCompare(path.basename(b.path))));
      return { id, name: name || '<default package>', kind: 'package' as const, dir: true, icon: { dark: 'symbols/package.svg', light: 'symbols/package_light.svg' } };
    });
  }

  private async isModule(uri: vscode.Uri): Promise<boolean> {
    for (const marker of MODULE_MARKERS) {
      try {
        await vscode.workspace.fs.stat(vscode.Uri.joinPath(uri, marker));
        return true;
      } catch {
        // Not this marker.
      }
    }
    return false;
  }

  private moduleOf(entry: Entry | undefined): vscode.Uri | undefined {
    for (let e = entry; e; e = e.parent ? this.known.get(e.parent) : undefined) {
      if (e.module) {
        return e.uri;
      }
    }
    return undefined;
  }

  private async childrenOf(id: string): Promise<ProjectNode[]> {
    const files = this.packages.get(id);
    if (files) {
      return files.map((uri) => this.node(this.fsEntry(uri, false)));
    }
    const entry = this.known.get(id);
    return entry?.directory ? (await this.readDirectory(entry)).map((e) => this.node(e)) : [];
  }

  private async readDirectory(parent: Entry): Promise<Entry[]> {
    let entries: [string, vscode.FileType][];
    try {
      entries = await vscode.workspace.fs.readDirectory(parent.uri);
    } catch {
      return [];
    }
    const folder = vscode.workspace.getWorkspaceFolder(parent.uri);
    const patterns = this.showHidden ? [] : hiddenPatterns(parent.uri);
    const hidden = (name: string) => patterns.length > 0 && isHiddenPath(folder ? path.posix.relative(folder.uri.path, vscode.Uri.joinPath(parent.uri, name).path) : name, patterns);
    const module = this.moduleOf(parent);
    const items = entries
      .filter(([name]) => !hidden(name))
      .map(([name, type]) => ({ name, directory: (type & vscode.FileType.Directory) !== 0 }))
      .sort(compareEntries);
    return Promise.all(
      items.map(async ({ name, directory }) => {
        const uri = vscode.Uri.joinPath(parent.uri, name);
        const relative = module ? path.posix.relative(module.path, uri.path) : name;
        const isModule = this.mode === 'project' && directory && (await this.isModule(uri));
        return this.fsEntry(uri, directory, { module: isModule, kind: this.mode === 'project' && directory ? rootKind(relative, name) : undefined, parent: parent.id });
      }),
    );
  }

  /** The row of the webview for a file or folder. */
  private node(entry: Entry): ProjectNode {
    const name = path.basename(entry.uri.fsPath);
    let description: string | undefined;
    if (entry.workspaceRoot) {
      description = displayPath(entry.uri.fsPath, os.homedir());
    } else if (entry.module && this.mode === 'project') {
      description = vscode.workspace.asRelativePath(entry.uri, false);
    }
    if (this.mode === 'openFiles' || this.mode === 'changedFiles') {
      const folder = vscode.Uri.joinPath(entry.uri, '..');
      const atRoot = workspaceFolderAt(folder) && (vscode.workspace.workspaceFolders?.length ?? 0) === 1;
      description = atRoot ? undefined : folderLabel(folder);
    }
    let icon: IconPair;
    if (entry.directory) {
      const special = this.mode === 'project' ? folderIcon(entry.kind, entry.module) : undefined;
      icon = special ? { dark: `files/${special}.svg`, light: `files/${special}_light.svg` } : folderIcons(name, entry.workspaceRoot === true);
    } else {
      icon = fileIcons(name);
    }
    // Within the project only: a project that is itself in a `test` folder is not all test code.
    const test = !entry.workspaceRoot && isTestPath(`/${vscode.workspace.asRelativePath(entry.uri, false)}${entry.directory ? '/' : ''}`);
    return { id: entry.id, name, kind: entry.directory ? 'folder' : 'file', dir: entry.directory, description, icon, root: entry.workspaceRoot, test };
  }

  // --- Git colors -----------------------------------------------------------------------------------

  private gitSoon(delay = 300): void {
    clearTimeout(this.gitTimer);
    this.gitTimer = setTimeout(() => void this.postGit(), delay);
  }

  /** The changed and ignored files, by URI, for the colors of the rows. */
  async gitDecorations(): Promise<GitDecorations> {
    const statuses: Record<string, GitStatus> = {};
    for (const change of this.vcs.changes()) {
      statuses[vscode.Uri.file(change.path).toString()] = change.status;
    }
    const ignored = (await this.vcs.ignoredPaths()).map((p) => vscode.Uri.file(p).toString());
    return { statuses, ignored };
  }

  private async postGit(): Promise<void> {
    this.post({ type: 'git', git: await this.gitDecorations() });
  }

  // --- Mode selector and navigation ----------------------------------------------------------------

  async setMode(mode: ProjectMode): Promise<void> {
    this.stopExpanding();
    this.mode = mode;
    this.selection = [];
    this.known.clear();
    this.packages.clear();
    await this.context.workspaceState.update(MODE_KEY, mode);
    this.loadOpen();
    this.updateTitle();
    await this.postSnapshot();
  }

  private async selectMode(): Promise<void> {
    const picked = await vscode.window.showQuickPick(
      PROJECT_MODES.map((m) => ({ ...m, label: m.id === this.mode ? `$(check) ${m.label}` : `      ${m.label}` })),
      { title: t('Project View'), placeHolder: t('Show the project as…') },
    );
    if (picked) {
      await this.setMode(picked.id);
    }
  }

  private async setShowHidden(show: boolean): Promise<void> {
    this.showHidden = show;
    await this.context.workspaceState.update(SHOW_HIDDEN_KEY, show);
    await vscode.commands.executeCommand('setContext', 'unintellij.project.showHidden', show);
    this.refresh();
  }

  /** IntelliJ's "Select Opened File" (Alt+F1 › Project View). */
  private async selectOpenedFile(): Promise<void> {
    const uri = vscode.window.activeTextEditor?.document.uri;
    if (!uri) {
      return;
    }
    if (this.mode !== 'project' && this.mode !== 'files') {
      await this.setMode('project');
    }
    await vscode.commands.executeCommand(`${PROJECT_VIEW}.focus`);
    // Load the ancestors so that the row can be shown.
    const ignoreCase = process.platform === 'win32';
    const roots = await Promise.all((vscode.workspace.workspaceFolders ?? []).map(async (f) => this.fsEntry(f.uri, true, { workspaceRoot: true, module: this.mode === 'project' && (await this.isModule(f.uri)) })));
    for (const root of roots) {
      const segments = pathSegments(root.uri.fsPath, uri.fsPath, ignoreCase);
      if (!segments) {
        continue;
      }
      const chain: Entry[] = [root];
      for (const segment of segments) {
        const children = await this.readDirectory(chain[chain.length - 1]);
        const next = children.find((c) => sameName(path.posix.basename(c.uri.path), segment, ignoreCase));
        if (!next) {
          break;
        }
        chain.push(next);
      }
      if (chain.length === segments.length + 1) {
        chain.slice(0, -1).forEach((e) => this.open.add(e.id));
        this.saveOpen();
        await this.postSnapshot();
        this.post({ type: 'select', ids: [chain[chain.length - 1].id], center: true });
        return;
      }
    }
    // Hidden by files.exclude: IntelliJ's eye shows it.
    const isHidden = (root: Entry) => {
      const segments = pathSegments(root.uri.fsPath, uri.fsPath, ignoreCase) ?? [];
      return segments.some((_, i) => isHiddenPath(segments.slice(0, i + 1).join('/'), hiddenPatterns(root.uri)));
    };
    if (!this.showHidden && roots.some(isHidden)) {
      const show = t('Show Hidden Files');
      if ((await vscode.window.showInformationMessage(t('{0} is hidden in the Project view.', path.basename(uri.fsPath)), show)) === show) {
        await this.setShowHidden(true);
        await this.selectOpenedFile();
      }
    }
  }

  // --- Collapse / Expand All -----------------------------------------------------------------------

  /** The folders Expand All acts on: the selected ones (a file's folder), else the whole tree. */
  private scope(): Entry[] {
    const folders = this.selection
      .map((id) => this.known.get(id))
      .map((e) => (e?.directory ? e : e?.parent ? this.known.get(e.parent) : undefined))
      .filter((e): e is Entry => e !== undefined);
    if (folders.length > 0) {
      return folders;
    }
    return [...this.known.values()].filter((e) => e.workspaceRoot);
  }

  /** IntelliJ's Collapse All: closes every folder of the tree, whatever is selected, but not a single top row. */
  private async collapseAll(): Promise<void> {
    this.stopExpanding();
    const top = topLeftOpen(this.topRows(), this.open);
    this.open = new Set(top === undefined ? [] : [top]);
    this.saveOpen();
    // The selected rows may no longer be shown: the rows they are closed in take the selection.
    const selection = [...new Set(this.selection.map((id) => rowAfterCollapse(this.pathTo(id), top)))];
    await this.postSnapshot();
    if (selection.length > 0) {
      this.selection = selection;
      this.post({ type: 'select', ids: selection });
    }
  }

  /** The folders at the top of the tree: the project folders, or the packages. */
  private topRows(): string[] {
    return this.mode === 'packages' ? [...this.packages.keys()] : (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.toString());
  }

  /** The rows from the top of the tree down to this one. */
  private pathTo(id: string): string[] {
    const parent = this.mode === 'packages' ? [...this.packages].find(([, files]) => files.some((uri) => uri.toString() === id))?.[0] : this.known.get(id)?.parent;
    return parent ? [...this.pathTo(parent), id] : [id];
  }

  /**
   * IntelliJ's Expand All: the selected folder and everything in it, else the whole tree. Not into
   * dependencies and build output (node_modules, target…), and at most {@link EXPAND_LIMIT} folders.
   * The folders show as they are read, until the end or {@link stopExpanding}.
   */
  private async expandAll(): Promise<void> {
    this.stopExpanding();
    const run = { stopped: false };
    this.expanding = run;
    void vscode.commands.executeCommand('setContext', EXPANDING_CONTEXT, true);
    const queue = this.scope();
    let expanded = 0;
    await vscode.window.withProgress({ location: { viewId: PROJECT_VIEW } }, async () => {
      while (queue.length > 0 && expanded < EXPAND_LIMIT) {
        const batch = queue.splice(0, Math.min(EXPAND_BATCH, EXPAND_LIMIT - expanded));
        const lists = await Promise.all(batch.map((folder) => this.readDirectory(folder)));
        if (run.stopped) {
          break;
        }
        expanded += batch.length;
        const children: Record<string, ProjectNode[]> = {};
        batch.forEach((folder, i) => {
          this.open.add(folder.id);
          children[folder.id] = lists[i].map((e) => this.node(e));
          if (canExpand(folder)) {
            queue.push(...lists[i].filter((c) => c.directory && canExpand(c)));
          }
        });
        this.post({ type: 'children', children, open: batch.map((f) => f.id) });
      }
      if (this.expanding === run) {
        this.stopExpanding();
      }
      await this.postSnapshot();
    });
  }

  /** Stop, Collapse All or a folder closed by hand: what is open stays open, the rest is not read. */
  private stopExpanding(): void {
    if (this.expanding) {
      this.expanding.stopped = true;
      this.expanding = undefined;
      this.saveOpen();
      void vscode.commands.executeCommand('setContext', EXPANDING_CONTEXT, false);
    }
  }

  // --- File operations -----------------------------------------------------------------------------

  /** The files and folders a command acts on: the rows of the menu, else the selection. */
  private entries(ctx?: ProjectContext): Entry[] {
    const ids = ctx?.ids?.length ? ctx.ids : this.selection;
    return ids.map((id) => this.known.get(id)).filter((e): e is Entry => e !== undefined);
  }

  /** What Run Tests applies to: the rows, a package row being the folders of its files. */
  testTargets(ctx?: ProjectContext): vscode.Uri[] {
    const ids = ctx?.ids?.length ? ctx.ids : this.selection;
    const uris = ids.flatMap((id) => {
      const entry = this.known.get(id);
      return entry ? [entry.uri] : (this.packages.get(id) ?? []).map((file) => vscode.Uri.joinPath(file, '..'));
    });
    return [...new Map(uris.map((uri) => [uri.toString(), uri])).values()];
  }

  private target(ctx?: ProjectContext): Entry | undefined {
    return this.entries(ctx)[0];
  }

  private async withUri(ctx: ProjectContext | undefined, run: (uri: vscode.Uri, directory: boolean) => unknown): Promise<void> {
    const target = this.target(ctx);
    if (target) {
      await run(target.uri, target.directory);
    }
  }

  private async create(ctx: ProjectContext | undefined, directory: boolean): Promise<void> {
    const target = this.target(ctx);
    const dir = target ? (target.directory ? target.uri : vscode.Uri.joinPath(target.uri, '..')) : vscode.workspace.workspaceFolders?.[0]?.uri;
    if (!dir) {
      return;
    }
    const answer = await askText(this.windows, {
      title: directory ? t('New Directory') : t('New File'),
      label: directory ? t('Name (a/b/c creates nested directories)') : t('Name (with extension; a/b.ts creates directories)'),
      validate: validateFileName,
      button: t('Create'),
    });
    if (!answer) {
      return;
    }
    const name = answer.text;
    const uri = vscode.Uri.joinPath(dir, name);
    if (directory) {
      await vscode.workspace.fs.createDirectory(uri);
    } else {
      const edit = new vscode.WorkspaceEdit();
      edit.createFile(uri, { ignoreIfExists: true });
      await vscode.workspace.applyEdit(edit);
      await vscode.window.showTextDocument(uri);
    }
    this.refresh();
  }

  private async rename(ctx?: ProjectContext): Promise<void> {
    const target = this.target(ctx);
    if (!target) {
      return;
    }
    const old = path.posix.basename(target.uri.path);
    const answer = await askText(this.windows, {
      title: target.directory ? t('Rename Directory') : t('Rename File'),
      label: t('New name'),
      value: old,
      selection: target.directory ? undefined : stemRange(old),
      validate: validateFileName,
      button: t('Rename'),
    });
    const name = answer?.text;
    if (!name || name === old) {
      return;
    }
    // A workspace edit lets language servers update imports and references, like IntelliJ's refactoring.
    const parent = vscode.Uri.joinPath(target.uri, '..');
    if (await this.isCaseChange(parent, old, name)) {
      // A workspace edit would do nothing: VS Code takes both names for the same file and drops the edit.
      await vscode.workspace.fs.rename(target.uri, vscode.Uri.joinPath(parent, name), { overwrite: true });
      this.refresh();
      return;
    }
    const edit = new vscode.WorkspaceEdit();
    edit.renameFile(target.uri, vscode.Uri.joinPath(parent, name));
    await vscode.workspace.applyEdit(edit);
    this.refresh();
  }

  /**
   * Whether renaming `old` to `name` only changes the case on a file system that ignores it (Windows,
   * macOS): the new name then "exists" (it is the same file), which VS Code's file service moves safely.
   * Not when another entry has exactly that name (case-sensitive file system).
   */
  private async isCaseChange(parent: vscode.Uri, old: string, name: string): Promise<boolean> {
    if (old === name || old.toLowerCase() !== name.toLowerCase()) {
      return false;
    }
    try {
      const entries = await vscode.workspace.fs.readDirectory(parent);
      return !entries.some(([entry]) => entry === name);
    } catch {
      return false;
    }
  }

  /** The rows a command acts on, without the workspace folders (which cannot be deleted, cut or moved). */
  private selected(ctx?: ProjectContext): Entry[] {
    return this.entries(ctx).filter((e) => !e.workspaceRoot);
  }

  private async delete(ctx?: ProjectContext): Promise<void> {
    const targets = this.selected(ctx);
    if (targets.length === 0) {
      return;
    }
    if (!(await confirm(this.windows, { title: t('Delete'), question: deleteQuestion(targets), detail: t('Items are moved to the trash.'), button: t('Delete') }))) {
      return;
    }
    const edit = new vscode.WorkspaceEdit();
    targets.forEach((x) => edit.deleteFile(x.uri, { recursive: true, ignoreIfNotExists: true }));
    await vscode.workspace.applyEdit(edit);
    this.refresh();
  }

  private async copyPaths(ctx: ProjectContext | undefined, relative: boolean): Promise<void> {
    const targets = this.selected(ctx);
    const text = targets.map((x) => (relative ? vscode.workspace.asRelativePath(x.uri, false) : x.uri.fsPath)).join('\n');
    if (text) {
      await vscode.env.clipboard.writeText(text);
    }
  }

  // --- Copy, cut and paste -------------------------------------------------------------------------

  private async toClipboard(ctx: ProjectContext | undefined, cut: boolean): Promise<void> {
    const targets = this.selected(ctx);
    if (targets.length === 0) {
      return;
    }
    const text = targets.map((x) => x.uri.fsPath).join('\n');
    this.clipboard = { uris: targets.map((x) => x.uri), cut, text };
    await vscode.env.clipboard.writeText(text);
    // As files too, for Finder / File Explorer (same text, so pasting here still works). Text only
    // where the system has no way to do it (Linux, remote files).
    if (targets.every((x) => x.uri.scheme === 'file')) {
      void writeFilesToClipboard(targets.map((x) => x.uri.fsPath), cut).catch(() => undefined);
    }
  }

  /**
   * IntelliJ's Paste: into the selected folder (a file's folder). Copies ask for the name when there
   * is one file, like IntelliJ's Copy dialog, so that pasting next to the original duplicates it;
   * cut files are moved with reference updates.
   */
  private async paste(ctx?: ProjectContext): Promise<void> {
    const clip = this.clipboard;
    const current = (await vscode.env.clipboard.readText()).replace(/\r\n/g, '\n');
    if (!clip || current !== clip.text) {
      return;
    }
    const target = this.target(ctx);
    const dest = target ? (target.directory ? target.uri : vscode.Uri.joinPath(target.uri, '..')) : vscode.workspace.workspaceFolders?.[0]?.uri;
    if (!dest) {
      return;
    }
    const sources = clip.uris.filter((uri) => !(clip.cut && vscode.Uri.joinPath(uri, '..').toString() === dest.toString()));
    if (sources.some((uri) => dest.toString() === uri.toString() || dest.path.startsWith(`${uri.path}/`))) {
      void vscode.window.showErrorMessage(t('A directory cannot be pasted into itself.'));
      return;
    }
    const edit = new vscode.WorkspaceEdit();
    const copies: vscode.Uri[] = [];
    let opened: vscode.Uri | undefined;
    for (const uri of sources) {
      const name = await this.pasteName(uri, dest, !clip.cut && clip.uris.length === 1);
      if (!name) {
        continue;
      }
      const to = vscode.Uri.joinPath(dest, name);
      if (clip.cut) {
        // A workspace edit lets language servers update imports, like IntelliJ's Move refactoring.
        edit.renameFile(uri, to);
      } else {
        await vscode.workspace.fs.copy(uri, to, { overwrite: false });
        copies.push(to);
        opened = clip.uris.length === 1 && (await vscode.workspace.fs.stat(to)).type & vscode.FileType.File ? to : undefined;
      }
    }
    if (clip.cut) {
      await vscode.workspace.applyEdit(edit);
      this.clipboard = undefined;
    }
    this.refresh();
    if (opened) {
      await vscode.window.showTextDocument(opened);
    }
    void vscode.commands.executeCommand('unintellij.vcs.warnIgnored', copies);
  }

  /** The name in `dest`: asked for a single copy and when the name is taken there, else kept. */
  private async pasteName(uri: vscode.Uri, dest: vscode.Uri, ask: boolean): Promise<string | undefined> {
    const name = path.posix.basename(uri.path);
    const taken = async (n: string) => {
      try {
        await vscode.workspace.fs.stat(vscode.Uri.joinPath(dest, n));
        return true;
      } catch {
        return false;
      }
    };
    if (!ask && !(await taken(name))) {
      return name;
    }
    const answer = await askText(this.windows, {
      title: t('Copy {0}', name),
      label: t('New name in {0}', folderLabel(dest)),
      value: name,
      selection: stemRange(name),
      validate: async (value) => {
        const invalid = validateFileName(value);
        return invalid ?? ((await taken(value)) ? t('{0} already exists.', value) : undefined);
      },
      button: t('Copy'),
    });
    return answer?.text;
  }

  // --- Drag and drop -------------------------------------------------------------------------------

  /** Rows dragged onto a folder (or onto a file: its folder) of the view. */
  private async move(ids: string[], targetId: string): Promise<void> {
    const target = this.known.get(targetId);
    const dest = target ? (target.directory ? target.uri : vscode.Uri.joinPath(target.uri, '..')) : undefined;
    if (!dest) {
      return;
    }
    const moves = ids
      .map((id) => this.known.get(id))
      .filter((e): e is Entry => e !== undefined && !e.workspaceRoot && !dest.path.startsWith(`${e.uri.path}/`) && dest.toString() !== e.uri.toString() && vscode.Uri.joinPath(e.uri, '..').toString() !== dest.toString());
    if (moves.length === 0) {
      return;
    }
    const names = moves.map((m) => path.posix.basename(m.uri.path)).join(', ');
    const question = t('Move {0} to \'{1}\'?', names, folderLabel(dest));
    if (!(await confirm(this.windows, { title: t('Move'), question, detail: t('References are updated when the language supports it.'), icon: 'question', button: t('Refactor') }))) {
      return;
    }
    const edit = new vscode.WorkspaceEdit();
    moves.forEach((m) => edit.renameFile(m.uri, vscode.Uri.joinPath(dest, path.posix.basename(m.uri.path))));
    await vscode.workspace.applyEdit(edit);
    this.refresh();
  }

  dispose(): void {
    clearTimeout(this.refreshTimer);
    clearTimeout(this.gitTimer);
    this.disposables.forEach((d) => d.dispose());
  }
}

/** The `files.exclude` globs on (what the Project view hides). */
function hiddenPatterns(uri: vscode.Uri): string[] {
  const excluded = vscode.workspace.getConfiguration('files', uri).get<Record<string, unknown>>('exclude') ?? {};
  return Object.entries(excluded)
    .filter(([, on]) => on === true)
    .map(([glob]) => glob);
}

/** IntelliJ's Delete question: names one item, counts several ("Delete 2 directories and 3 files?"). */
function deleteQuestion(targets: readonly { uri: vscode.Uri; directory: boolean }[]): string {
  if (targets.length === 1) {
    const name = path.posix.basename(targets[0].uri.path);
    return targets[0].directory ? t('Delete directory "{0}"?', name) : t('Delete file "{0}"?', name);
  }
  const directories = targets.filter((x) => x.directory).length;
  const files = targets.length - directories;
  if (directories === 0) {
    return t('Delete {0} files?', files);
  }
  if (files === 0) {
    return t('Delete {0} directories?', directories);
  }
  return t('Delete {0} directories and {1} files?', directories, files);
}
