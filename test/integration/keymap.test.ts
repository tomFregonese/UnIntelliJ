import * as assert from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import * as vscode from 'vscode';
import type { UnIntelliJApi } from '../../src/extension';
import { KEYMAP } from '../../src/keymap/keymap';

const EXTENSION_ID = 'TomFregonese.UnIntelliJ';

suite('Keymap and commands', () => {
  suiteSetup(async () => {
    await vscode.extensions.getExtension(EXTENSION_ID)!.activate();
  });

  teardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('registers every contributed command', async () => {
    const registered = new Set(await vscode.commands.getCommands(true));
    const contributed = vscode.extensions.getExtension(EXTENSION_ID)!.packageJSON.contributes.commands as { command: string }[];
    const missing = contributed.map((c) => c.command).filter((c) => !registered.has(c));
    assert.deepStrictEqual(missing, []);
  });

  test('the VS Code commands behind the shortcuts exist', async () => {
    // Extensions register theirs when first used: the ones they declare count too.
    const known = new Set([
      ...(await vscode.commands.getCommands(true)),
      ...vscode.extensions.all.flatMap((e) => ((e.packageJSON.contributes?.commands ?? []) as { command: string }[]).map((c) => c.command)),
    ]);
    // The Java extension is not installed here.
    const missing = KEYMAP.flatMap((a) => [a.command, ...(a.variants ?? []).map((v) => v.command)]).filter((c) => !known.has(c) && !c.startsWith('java.'));
    assert.deepStrictEqual([...new Set(missing)], []);
  });

  test('Edit Breakpoint works with and without a breakpoint on the line', async () => {
    const uri = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, 'src/app/user/user.service.ts');
    const editor = await vscode.window.showTextDocument(uri);
    editor.selection = new vscode.Selection(8, 0, 8, 0);
    const breakpoint = new vscode.SourceBreakpoint(new vscode.Location(uri, new vscode.Position(8, 0)));
    vscode.debug.addBreakpoints([breakpoint]);
    try {
      await vscode.commands.executeCommand('unintellij.editBreakpoint');
      assert.strictEqual(vscode.debug.breakpoints.length, 1);
    } finally {
      vscode.debug.removeBreakpoints([breakpoint]);
    }
    await vscode.commands.executeCommand('unintellij.editBreakpoint');
    assert.strictEqual(vscode.debug.breakpoints.length, 0, 'none added');
  });

  test('reassigned shortcuts are written to the user keybindings.json and removed on reset', async () => {
    const api = await vscode.extensions.getExtension<UnIntelliJApi>(EXTENSION_ID)!.activate();
    const config = vscode.workspace.getConfiguration('unintellij');
    const read = () => (existsSync(api.keymap.file) ? readFileSync(api.keymap.file, 'utf8') : '');
    await config.update('keymap.customShortcuts', { ReformatCode: 'ctrl+shift+f9' }, vscode.ConfigurationTarget.Global);
    await api.keymap.sync();
    assert.match(read(), /"key":"ctrl\+shift\+f9","command":"editor\.action\.formatDocument"/);
    await config.update('keymap.customShortcuts', undefined, vscode.ConfigurationTarget.Global);
    await api.keymap.sync();
    assert.ok(!read().includes('ctrl+shift+f9'), read());
  });

  test('Toggle Case flips the word under the caret', async () => {
    const document = await vscode.workspace.openTextDocument({ language: 'typescript', content: 'const userName = 1;\n' });
    const editor = await vscode.window.showTextDocument(document);
    editor.selection = new vscode.Selection(0, 8, 0, 8);
    await vscode.commands.executeCommand('unintellij.toggleCase');
    assert.strictEqual(document.lineAt(0).text, 'const USERNAME = 1;');
    await vscode.commands.executeCommand('unintellij.toggleCase');
    assert.strictEqual(document.lineAt(0).text, 'const username = 1;');
  });

  test('Next/Previous Method move between methods', async () => {
    // A real file: untitled documents reuse URIs and the TypeScript server may answer for a previous one.
    const uri = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, 'src/app/user/user.service.ts');
    const editor = await vscode.window.showTextDocument(uri);
    for (let i = 0; i < 100; i++) {
      const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>('vscode.executeDocumentSymbolProvider', uri);
      if (symbols?.some((s) => s.name === 'UserService' && s.children.length > 0)) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    editor.selection = new vscode.Selection(0, 0, 0, 0);
    await vscode.commands.executeCommand('unintellij.nextMethod');
    assert.strictEqual(editor.selection.active.line, 8, 'findUser');
    await vscode.commands.executeCommand('unintellij.nextMethod');
    assert.strictEqual(editor.selection.active.line, 12, 'saveUser');
    await vscode.commands.executeCommand('unintellij.previousMethod');
    assert.strictEqual(editor.selection.active.line, 8, 'findUser again');
  });

  test('Complete Current Statement: the body, the semicolon, then a new line', async () => {
    const document = await vscode.workspace.openTextDocument({ language: 'java', content: 'class A {\r\n    void m() {\r\n        if (a\r\n    }\r\n}\r\n' });
    const editor = await vscode.window.showTextDocument(document, { preview: false });
    editor.options = { insertSpaces: true, tabSize: 4 };
    editor.selection = new vscode.Selection(2, 13, 2, 13);
    const complete = () => vscode.commands.executeCommand('unintellij.completeStatement');
    await complete();
    await editor.edit((edit) => edit.insert(editor.selection.active, 'run(b'));
    await complete();
    const text = document.getText().replace(/\r\n/g, '\n');
    assert.strictEqual(text, 'class A {\n    void m() {\n        if (a) {\n            run(b);\n        }\n    }\n}\n');
    assert.deepStrictEqual([editor.selection.active.line, editor.selection.active.character], [3, 19]);
    await complete();
    assert.strictEqual(editor.selection.active.line, 4);
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  });
});
