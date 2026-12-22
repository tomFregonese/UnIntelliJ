import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { remember, summary } from './clipboardLogic';

/**
 * IntelliJ's Paste from History. VS Code tells extensions nothing about copies: the copy and cut
 * shortcuts of the editor run its own command, then `record`. What other applications copied is seen
 * only when the popup opens. Kept in memory, never written to disk.
 */
export function registerClipboardHistory(): vscode.Disposable[] {
  let history: string[] = [];
  const record = async () => {
    history = remember(history, await vscode.env.clipboard.readText());
  };
  const paste = async () => {
    await record();
    if (history.length === 0) {
      void vscode.window.showInformationMessage(t('Nothing has been copied yet.'));
      return;
    }
    const items = history.map((text) => ({ ...summary(text, (lines) => t('{0} lines', String(lines))), text }));
    const picked = await vscode.window.showQuickPick(items, { title: t('Paste from History') });
    if (picked) {
      await vscode.env.clipboard.writeText(picked.text);
      await record();
      await vscode.commands.executeCommand('editor.action.clipboardPasteAction');
    }
  };
  return [vscode.commands.registerCommand('unintellij.clipboard.record', record), vscode.commands.registerCommand('unintellij.clipboard.pasteFromHistory', paste)];
}
