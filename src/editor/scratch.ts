import { mkdir, readdir, stat, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { fileIconPath } from '../search/fileIcons';
import { scratchLanguages, scratchName } from './scratchLogic';

/** Next to the data sources: the same scratch files in every project. */
const FOLDER = path.join(process.env.UNINTELLIJ_DATA_DIR ?? path.join(os.homedir(), '.unintellij'), 'scratches');

const DELETE: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('trash'), tooltip: t('Delete') };

const names = (): Promise<string[]> => readdir(FOLDER).catch(() => []);

/** IntelliJ's New Scratch File: a real file outside the project, in the chosen language, holding the selection if any. */
async function newScratchFile(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const languages = scratchLanguages(vscode.extensions.all.flatMap((extension) => extension.packageJSON.contributes?.languages ?? []));
  const items = languages.map((language) => ({ label: language.name, description: language.extension, language }));
  // The language of the open file first.
  const current = items.findIndex(({ language }) => language.id === editor?.document.languageId);
  const picked = await vscode.window.showQuickPick(current > 0 ? [items[current], ...items.filter((_, i) => i !== current)] : items, {
    title: t('New Scratch File'),
    placeHolder: t('Language'),
    matchOnDescription: true,
  });
  if (!picked) {
    return;
  }
  await mkdir(FOLDER, { recursive: true });
  const file = path.join(FOLDER, scratchName(await names(), picked.language.extension));
  await writeFile(file, editor?.document.getText(editor.selection) ?? '', { flag: 'wx' });
  await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: false });
}

/** The scratch files, last changed first: Enter opens, the button sends to the trash. */
async function showScratchFiles(extensionUri: vscode.Uri): Promise<void> {
  type Item = vscode.QuickPickItem & { file?: string };
  const list = async (): Promise<Item[]> => {
    const files = await Promise.all((await names()).map(async (name) => ({ name, info: await stat(path.join(FOLDER, name)).catch(() => undefined) })));
    const items: Item[] = files
      .filter(({ info }) => info?.isFile())
      .sort((a, b) => b.info!.mtimeMs - a.info!.mtimeMs)
      .map(({ name, info }) => ({ label: name, description: info!.mtime.toLocaleString(), iconPath: fileIconPath(extensionUri, name), buttons: [DELETE], file: path.join(FOLDER, name) }));
    return [...items, { label: t('New Scratch File…'), iconPath: new vscode.ThemeIcon('add'), alwaysShow: true }];
  };
  const quickPick = vscode.window.createQuickPick<Item>();
  quickPick.title = t('Scratch Files');
  quickPick.items = await list();
  quickPick.onDidTriggerItemButton(async ({ item }) => {
    try {
      await vscode.workspace.fs.delete(vscode.Uri.file(item.file!), { useTrash: true });
    } catch (error) {
      void vscode.window.showErrorMessage(t('Cannot delete {0}: {1}', item.label, String(error)));
    }
    quickPick.items = await list();
  });
  quickPick.onDidAccept(() => {
    const [item] = quickPick.activeItems;
    if (item) {
      quickPick.hide();
      void (item.file ? vscode.commands.executeCommand('vscode.open', vscode.Uri.file(item.file), { preview: false }) : newScratchFile());
    }
  });
  quickPick.onDidHide(() => quickPick.dispose());
  quickPick.show();
}

export function registerScratchFiles(extensionUri: vscode.Uri): vscode.Disposable {
  return vscode.Disposable.from(
    vscode.commands.registerCommand('unintellij.newScratchFile', newScratchFile),
    vscode.commands.registerCommand('unintellij.scratchFiles', () => showScratchFiles(extensionUri)),
  );
}
