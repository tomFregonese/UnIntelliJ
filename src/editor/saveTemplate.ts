import { mkdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { templateBody, templateNames, withTemplate } from './saveTemplateLogic';

/** IntelliJ's Save as Live Template: the selection becomes a snippet of the user, for the language of the file. */
export async function saveAsLiveTemplate(context: vscode.ExtensionContext): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor || !editor.document.getText(editor.selection).trim()) {
    void vscode.window.showInformationMessage(t('Select the code to save as a live template.'));
    return;
  }
  const { document, selection } = editor;
  const before = document.lineAt(selection.start.line).text.slice(0, selection.start.character);
  const body = templateBody(document.getText(selection), /^\s*/.exec(before)![0], Number(editor.options.tabSize) || 4);

  // The user's snippets, next to settings.json (`<user data>/User/`).
  const file = path.join(context.globalStorageUri.fsPath, '..', '..', 'snippets', `${document.languageId}.json`);
  const uri = vscode.Uri.file(file);
  await vscode.workspace.textDocuments.find((d) => d.uri.fsPath === uri.fsPath && d.isDirty)?.save();
  const content = await readFile(file, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return '';
    }
    throw error;
  });
  const names = templateNames(content);
  if (!names) {
    const open = t('Open File');
    if ((await vscode.window.showErrorMessage(t('The snippets file {0} has a syntax error: nothing was saved.', path.basename(file)), open)) === open) {
      await vscode.window.showTextDocument(uri);
    }
    return;
  }

  const title = t('Save as Live Template');
  const prefix = await vscode.window.showInputBox({
    title,
    prompt: t('Abbreviation to type in {0} files', document.languageId),
    ignoreFocusOut: true,
    validateInput: (value) =>
      !value || /\s/.test(value)
        ? t('An abbreviation without spaces.')
        : names.includes(value)
          ? { message: t('{0} already exists: it will be replaced.', value), severity: vscode.InputBoxValidationSeverity.Warning }
          : undefined,
  });
  if (!prefix) {
    return;
  }
  const description = await vscode.window.showInputBox({ title, prompt: t('Description (optional)'), ignoreFocusOut: true });
  if (description === undefined) {
    return;
  }
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, withTemplate(content, { prefix, body, ...(description && { description }) }));

  const edit = t('Edit');
  if ((await vscode.window.showInformationMessage(t('Live template {0} saved. Edit it to add variables: $1, $2…', prefix), edit)) === edit) {
    const saved = await vscode.workspace.openTextDocument(uri);
    const at = saved.positionAt(saved.getText().indexOf(JSON.stringify(prefix)));
    await vscode.window.showTextDocument(saved, { selection: new vscode.Range(at, at) });
  }
}
