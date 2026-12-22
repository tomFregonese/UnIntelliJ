import * as assert from 'node:assert';
import * as vscode from 'vscode';

suite('Cyclic Expand Word', () => {
  suiteSetup(async () => {
    await vscode.extensions.getExtension('TomFregonese.UnIntelliJ')!.activate();
  });

  teardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('goes through the words, back to what was typed, and the other way', async () => {
    const document = await vscode.workspace.openTextDocument({ language: 'plaintext', content: 'zqOne zqTwo zq' });
    const editor = await vscode.window.showTextDocument(document);
    editor.selection = new vscode.Selection(0, 14, 0, 14);
    const seen: string[] = [];
    for (const command of ['expandWord', 'expandWord', 'expandWord', 'expandWordBackward']) {
      await vscode.commands.executeCommand(`unintellij.${command}`);
      seen.push(document.getText().slice('zqOne zqTwo '.length));
    }
    assert.deepStrictEqual(seen, ['zqTwo', 'zqOne', 'zq', 'zqOne']);
    assert.strictEqual(editor.selection.active.character, 17);
  });
});
