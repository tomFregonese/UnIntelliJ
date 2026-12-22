import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { fileIconPath } from '../search/fileIcons';
import { pathSteps } from './filePathLogic';

/** IntelliJ's File Path popup: the file and the folders above it, the chosen one opens in the file manager. */
export async function showFilePath(extensionUri: vscode.Uri): Promise<void> {
  const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
  // The tab first: images and PDFs have no text editor.
  const uri = tab instanceof vscode.TabInputText || tab instanceof vscode.TabInputCustom || tab instanceof vscode.TabInputNotebook ? tab.uri : vscode.window.activeTextEditor?.document.uri;
  if (uri?.scheme !== 'file') {
    void vscode.window.showInformationMessage(t('No file is open in the editor.'));
    return;
  }
  const picked = await vscode.window.showQuickPick(
    pathSteps(uri.fsPath, path).map((step, i) => ({
      label: step.name,
      description: i === 0 ? '' : step.path,
      iconPath: i === 0 ? fileIconPath(extensionUri, step.name) : new vscode.ThemeIcon('folder'),
      path: step.path,
    })),
    { title: t('File Path'), placeHolder: t('Choose what to show in the file manager') },
  );
  if (picked) {
    await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(picked.path));
  }
}
