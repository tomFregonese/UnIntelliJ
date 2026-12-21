import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { fileIconPath } from '../search/fileIcons';
import { excludedGlobs, toExcludeGlob } from '../search/excludes';
import { candidatesGlob, counterparts, newTest, subject } from './testLogic';

/**
 * IntelliJ's Go to Test (Ctrl+Shift+T): from a class to its tests, or from a test to what it tests.
 * One result opens at once; several, or the creation of a missing test, are offered in a popup.
 */
export async function goToTest(extensionUri: vscode.Uri): Promise<void> {
  const document = vscode.window.activeTextEditor?.document;
  const from = document && subject(document.uri.path);
  if (!document || !from) {
    void vscode.window.showInformationMessage(t('No test or tested class for this file.'));
    return;
  }
  const exclude = toExcludeGlob(excludedGlobs(false));
  const byPath = new Map((await vscode.workspace.findFiles(candidatesGlob(from), exclude)).map((uri) => [uri.path, uri]));
  const found = counterparts(document.uri.path, byPath.keys()).map((path) => byPath.get(path)!);
  if (found.length === 1) {
    await vscode.window.showTextDocument(found[0]);
    return;
  }
  const created = newTest(document.uri.path, document.getText(), from.family === 'script' ? await scriptSuffix(exclude) : 'spec');
  if (found.length === 0 && !created) {
    void vscode.window.showInformationMessage(from.isTest ? t('No tested class found for {0}.', from.name) : t('No test found for {0}.', from.name));
    return;
  }
  type Item = vscode.QuickPickItem & { uri?: vscode.Uri };
  const items: Item[] = found.map((uri) => {
    const relative = vscode.workspace.asRelativePath(uri);
    const slash = relative.lastIndexOf('/');
    return { label: relative.slice(slash + 1), description: relative.slice(0, Math.max(slash, 0)), iconPath: fileIconPath(extensionUri, relative.slice(slash + 1)), uri };
  });
  if (created) {
    items.push({ label: t('Create New Test…'), description: created.path.slice(created.path.lastIndexOf('/') + 1), iconPath: new vscode.ThemeIcon('add'), alwaysShow: true });
  }
  const picked = await vscode.window.showQuickPick(items, { placeHolder: from.isTest ? t('Choose Tested Class for {0}', from.name) : t('Choose Test for {0} ({1} found)', from.name, found.length) });
  if (picked?.uri) {
    await vscode.window.showTextDocument(picked.uri);
  } else if (picked && created) {
    await create(document.uri.with({ path: created.path }), created.body);
  }
}

/** `.spec` or `.test`: what the project already uses, `.spec` (Angular) when it has none. */
async function scriptSuffix(exclude: string | undefined): Promise<'spec' | 'test'> {
  const [spec, test] = await Promise.all(['spec', 'test'].map((kind) => vscode.workspace.findFiles(`**/*.${kind}.{ts,tsx,js,jsx,mts,cts,mjs,cjs}`, exclude, 1)));
  return test.length > 0 && spec.length === 0 ? 'test' : 'spec';
}

async function create(uri: vscode.Uri, body: string): Promise<void> {
  const exists = await vscode.workspace.fs.stat(uri).then(
    () => true,
    () => false,
  );
  if (!exists) {
    await vscode.workspace.fs.writeFile(uri, new Uint8Array());
  }
  const editor = await vscode.window.showTextDocument(uri);
  if (!exists) {
    await editor.insertSnippet(new vscode.SnippetString(body));
  }
}
