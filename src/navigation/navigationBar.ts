import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { compareEntries, isHiddenPath } from '../project/projectLogic';
import { fileIconPath, folderIconPath } from '../search/fileIcons';

interface Entry extends vscode.QuickPickItem {
  uri: vscode.Uri;
  directory: boolean;
}

/**
 * IntelliJ's Jump to Navigation Bar. The bar itself is in the status bar, which an extension cannot focus:
 * a popup lists the folder of the file being edited; folders open in place, `..` goes up to the project.
 */
export async function jumpToNavigationBar(extensionUri: vscode.Uri): Promise<void> {
  const file = vscode.window.activeTextEditor?.document.uri;
  const root = (file && vscode.workspace.getWorkspaceFolder(file)) ?? vscode.workspace.workspaceFolders?.[0];
  if (!root) {
    return;
  }
  const hidden = Object.entries(vscode.workspace.getConfiguration('files', root.uri).get<Record<string, unknown>>('exclude') ?? {})
    .filter(([, on]) => on === true)
    .map(([glob]) => glob);
  const inRoot = (uri: vscode.Uri) => path.posix.relative(root.uri.path, uri.path);
  const pick = vscode.window.createQuickPick<Entry>();
  let folder = root.uri;

  const show = async (uri: vscode.Uri, from?: vscode.Uri): Promise<void> => {
    folder = uri;
    const found = (await vscode.workspace.fs.readDirectory(uri))
      .map(([name, type]) => ({ name, directory: (type & vscode.FileType.Directory) !== 0, uri: vscode.Uri.joinPath(uri, name) }))
      .filter((e) => !isHiddenPath(inRoot(e.uri), hidden))
      .sort(compareEntries);
    const entries: Entry[] = found.map((e) => ({ label: e.name, uri: e.uri, directory: e.directory, iconPath: e.directory ? folderIconPath(extensionUri, e.name) : fileIconPath(extensionUri, e.name) }));
    const up: Entry[] = inRoot(uri) ? [{ label: '..', uri: vscode.Uri.joinPath(uri, '..'), directory: true, iconPath: folderIconPath(extensionUri, '') }] : [];
    pick.title = [root.name, ...inRoot(uri).split('/').filter(Boolean)].join(' › ');
    pick.value = '';
    pick.items = [...up, ...entries];
    pick.activeItems = pick.items.filter((e) => e.uri.toString() === from?.toString());
  };

  pick.placeholder = t('Choose a file, or a folder to open it here');
  pick.onDidAccept(async () => {
    const [entry] = pick.selectedItems;
    if (!entry) {
      return;
    }
    if (entry.directory) {
      // Going up, the folder left is the one selected.
      await show(entry.uri, folder);
    } else {
      pick.hide();
      await vscode.commands.executeCommand('vscode.open', entry.uri);
    }
  });
  pick.onDidHide(() => pick.dispose());
  await show(file && vscode.workspace.getWorkspaceFolder(file) ? vscode.Uri.joinPath(file, '..') : root.uri, file);
  pick.show();
}
