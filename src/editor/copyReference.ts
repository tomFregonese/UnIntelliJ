import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { shortcutFor } from '../search/actions';
import { referenceAt } from './referenceLogic';

const pathWithLine = (editor: vscode.TextEditor): string => `${vscode.workspace.asRelativePath(editor.document.uri, false)}:${editor.selection.active.line + 1}`;

/** The declaration at the caret, or the one the name at the caret refers to; else the file and line. */
async function reference(editor: vscode.TextEditor): Promise<string> {
  const { document, selection } = editor;
  const position = selection.active;
  const at = (d: vscode.TextDocument, p: vscode.Position) => referenceAt(vscode.workspace.asRelativePath(d.uri, false), d.getText(), p.line, p.character);
  const here = at(document, position);
  if (here || !document.getWordRangeAtPosition(position)) {
    return here ?? pathWithLine(editor);
  }
  const definitions = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', document.uri, position);
  for (const definition of definitions) {
    const uri = 'targetUri' in definition ? definition.targetUri : definition.uri;
    const range = 'targetUri' in definition ? (definition.targetSelectionRange ?? definition.targetRange) : definition.range;
    const found = at(await vscode.workspace.openTextDocument(uri), range.start);
    if (found) {
      return found;
    }
  }
  return pathWithLine(editor);
}

async function copy(text: string): Promise<string> {
  await vscode.env.clipboard.writeText(text);
  vscode.window.setStatusBarMessage(t('{0} has been copied.', text), 4000);
  return text;
}

/** IntelliJ's Copy Reference (Ctrl+Alt+Shift+C) and Copy Path/Reference… (the popup with every form). */
export function registerCopyReference(): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand('unintellij.copyReference', async () => {
      const editor = vscode.window.activeTextEditor;
      return editor && copy(await reference(editor));
    }),
    vscode.commands.registerCommand('unintellij.copyPathReference', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        return;
      }
      const { uri } = editor.document;
      const relative = vscode.workspace.asRelativePath(uri, false);
      const withShortcut = (label: string, command: string) => [label, shortcutFor(command)].filter(Boolean).join('  ');
      const items = [
        { label: withShortcut(t('Absolute Path'), 'copyFilePath'), description: uri.fsPath },
        { label: t('File Name'), description: relative.slice(relative.lastIndexOf('/') + 1) },
        { label: t('Path From Content Root'), description: relative },
        { label: t('Path with Line Number'), description: pathWithLine(editor) },
        { label: withShortcut(t('Copy Reference'), 'unintellij.copyReference'), description: await reference(editor) },
      ];
      const picked = await vscode.window.showQuickPick(items, { placeHolder: t('Copy Path/Reference…'), matchOnDescription: true });
      if (picked) {
        await copy(picked.description);
      }
    }),
  ];
}
