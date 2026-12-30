import * as os from 'node:os';
import * as vscode from 'vscode';
import { choose } from '../dialog/confirm';
import { chooseInMenu, MenuGroup, MenuItem } from '../menu/menu';
import type { ModalWindows } from '../window/modalWindows';
import { getSetting } from '../config/settings';
import { t } from '../i18n/i18n';
import { projectAvatar } from './avatar';
import { otherWindows, registerWindow } from './openWindows';
import { RecentEntry, recentProjects, shortPath } from './recentProjects';

/** The project widget: where its menu opens. */
const PROJECT_ENTRY = 'unintellij.project';

/**
 * IntelliJ's project widget: the project name next to the branch widget (title bar with Islands+,
 * status bar otherwise). Its menu lists VS Code's recent projects; choosing one opens it as set in
 * `unintellij.appearance.openProjectIn` (a new window by default; a project already open in a
 * window brings that window to the front instead of opening it twice).
 */
export class ProjectWidget implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly windows: ModalWindows) {
    // Same id as before 0.5 (Islands+ places it in the title bar); priority just left of the branch widget.
    this.item = vscode.window.createStatusBarItem(PROJECT_ENTRY, vscode.StatusBarAlignment.Left, 105);
    this.item.name = t('Project');
    this.item.command = 'unintellij.project.switch';
    this.disposables.push(
      this.item,
      vscode.commands.registerCommand('unintellij.project.switch', () => this.show()),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.update()),
    );
    this.update();
  }

  private update(): void {
    const name = vscode.workspace.name;
    const uri = projectUri();
    void registerWindow(uri && name ? { uri: uri.toString(), label: name.replace(/ \(Workspace\)$/, '') } : undefined).catch(() => undefined);
    if (!name) {
      this.item.hide();
      return;
    }
    this.item.text = `$(folder) ${name.replace(/ \(Workspace\)$/, '')} $(chevron-down)`;
    this.item.show();
  }

  private async show(): Promise<void> {
    const item = await chooseInMenu(this.windows, {
      id: 'project',
      title: t('Projects'),
      placeholder: t('Type to search projects and actions'),
      groups: await this.groups(),
      entry: PROJECT_ENTRY,
    });
    await item?.run?.();
  }

  private async groups(): Promise<MenuGroup[]> {
    const current = currentUris();
    const recent = await vscode.commands.executeCommand<{ workspaces: RecentEntry<vscode.Uri>[] }>('_workbench.getRecentlyOpened');
    const windows = (await otherWindows().catch(() => [])).filter((w, i, all) => !current.has(w.uri) && all.findIndex((x) => x.uri === w.uri) === i);
    const open = new Set(windows.map((w) => w.uri));
    const projects = recentProjects(recent.workspaces.map(revive), os.homedir()).filter((p) => !open.has(p.uri.toString()));
    return [
      {
        items: [
          { label: t('Open…'), icon: 'symbol-folder', run: () => this.openDialog() },
          { label: t('Clone Repository…'), icon: 'source-control', run: () => vscode.commands.executeCommand('git.clone') },
        ],
      },
      {
        label: t('Open Projects'),
        items: windows.map((w): MenuItem => {
          const uri = vscode.Uri.parse(w.uri);
          return {
            label: w.label,
            icon: 'window',
            avatar: projectAvatar(w.label, w.uri),
            detail: shortPath(uri.scheme === 'file' ? uri.fsPath : uri.path, os.homedir()),
            // Already open: VS Code brings its window to the front instead of opening it again.
            run: () => vscode.commands.executeCommand('vscode.openFolder', uri, { forceNewWindow: true }),
          };
        }),
      },
      {
        label: t('Recent Projects'),
        items: projects.map(({ uri, label, path, workspace }): MenuItem => {
          const row = { label, icon: workspace ? 'layers' : 'folder', avatar: projectAvatar(label, uri.toString()), detail: path };
          if (current.has(uri.toString())) {
            return { ...row, badges: [{ text: '✓', color: 'foreground' }] };
          }
          const remove = async () => {
            await vscode.commands.executeCommand('_workbench.removeFromRecentlyOpened', uri);
            return this.groups();
          };
          return { ...row, run: () => openProject(this.windows, uri), buttons: [{ icon: 'close', label: t('Remove from Recent Projects'), key: 'Delete', update: remove }] };
        }),
      },
    ];
  }

  private async openDialog(): Promise<void> {
    const [uri] = (await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel: t('Open') })) ?? [];
    if (uri) {
      await openProject(this.windows, uri);
    }
  }

  dispose(): void {
    void registerWindow(undefined).catch(() => undefined);
    this.disposables.forEach((d) => d.dispose());
  }
}

/** The .code-workspace file of this window, else its first folder. */
function projectUri(): vscode.Uri | undefined {
  const file = vscode.workspace.workspaceFile;
  return file && file.scheme !== 'untitled' ? file : vscode.workspace.workspaceFolders?.[0]?.uri;
}

/** Makes sure the entry holds real `Uri`s (results of internal commands may be plain objects). */
function revive(entry: RecentEntry<vscode.Uri>): RecentEntry<vscode.Uri> {
  const uri = (u: vscode.Uri) => (u instanceof vscode.Uri ? u : vscode.Uri.from(u));
  return 'workspace' in entry ? { ...entry, workspace: { configPath: uri(entry.workspace.configPath) } } : { ...entry, folderUri: uri(entry.folderUri) };
}

/** URIs of what this window has open: its folders and its .code-workspace file. */
function currentUris(): Set<string> {
  const uris = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.toString());
  if (vscode.workspace.workspaceFile && vscode.workspace.workspaceFile.scheme !== 'untitled') {
    return new Set([vscode.workspace.workspaceFile.toString()]);
  }
  return new Set(uris);
}

/** Opens a folder or .code-workspace as set in Settings (IntelliJ: Open project in New window / This window / Ask). */
export async function openProject(windows: ModalWindows, uri: vscode.Uri): Promise<void> {
  let where = getSetting('appearance.openProjectIn');
  if (where === 'ask') {
    const newWindow = t('New Window');
    const thisWindow = t('This Window');
    const answer = await choose(windows, { title: t('Open Project'), question: t('Where do you want to open the project?'), icon: 'question', buttons: [newWindow, thisWindow] });
    if (!answer) {
      return;
    }
    where = answer === newWindow ? 'newWindow' : 'currentWindow';
  }
  await vscode.commands.executeCommand('vscode.openFolder', uri, where === 'newWindow' ? { forceNewWindow: true } : { forceReuseWindow: true });
}
