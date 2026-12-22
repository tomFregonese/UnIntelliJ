import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { fileIconPath } from '../search/fileIcons';
import { relatedFiles, RelatedKind } from './relatedLogic';

/** IntelliJ's Related Symbol: from a component to its template, styles or test, and back. */
export function registerRelatedSymbol(extensionUri: vscode.Uri): vscode.Disposable {
  return vscode.commands.registerCommand('unintellij.relatedSymbol', () => showRelated(extensionUri));
}

async function read(file: string): Promise<string | undefined> {
  try {
    return new TextDecoder().decode(await vscode.workspace.fs.readFile(vscode.Uri.file(file)));
  } catch {
    return undefined;
  }
}

async function showRelated(extensionUri: vscode.Uri): Promise<void> {
  const uri = vscode.window.activeTextEditor?.document.uri;
  if (uri?.scheme !== 'file') {
    return;
  }
  const siblings = await vscode.workspace.fs.readDirectory(vscode.Uri.joinPath(uri, '..'));
  const related = await relatedFiles(uri.fsPath, siblings.filter(([, type]) => type !== vscode.FileType.Directory).map(([name]) => name), read);
  if (related.length === 0) {
    void vscode.window.showInformationMessage(t('No related file found.'));
    return;
  }
  const kinds: Record<RelatedKind, string> = { class: t('Class'), component: t('Component'), template: t('Template'), styles: t('Styles'), test: t('Test') };
  const items = related.map((file) => ({ label: path.basename(file.path), description: kinds[file.kind], iconPath: fileIconPath(extensionUri, path.basename(file.path)), file: file.path }));
  const picked = items.length === 1 ? items[0] : await vscode.window.showQuickPick(items, { title: t('Related Files') });
  if (picked) {
    await vscode.window.showTextDocument(vscode.Uri.file(picked.file));
  }
}
