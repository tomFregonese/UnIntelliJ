import * as assert from 'node:assert';
import * as vscode from 'vscode';

suite('Move Element', () => {
  suiteSetup(async () => {
    await vscode.extensions.getExtension('TomFregonese.UnIntelliJ')!.activate();
  });

  teardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('Move Element Right exchanges two arguments and the caret follows', async () => {
    const document = await vscode.workspace.openTextDocument({ language: 'java', content: 'foo(first, "b, c");\n' });
    const editor = await vscode.window.showTextDocument(document);
    editor.selection = new vscode.Selection(0, 6, 0, 6);
    await vscode.commands.executeCommand('unintellij.moveElementRight');
    assert.strictEqual(document.lineAt(0).text, 'foo("b, c", first);');
    assert.strictEqual(editor.selection.active.character, 14);
  });
});
