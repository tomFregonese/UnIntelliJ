import * as assert from 'node:assert';
import * as vscode from 'vscode';

suite('Custom folding regions', () => {
  test('go to the region around the caret', async () => {
    await vscode.extensions.getExtension('TomFregonese.UnIntelliJ')!.activate();
    const document = await vscode.workspace.openTextDocument({ language: 'java', content: '//region A\nint a;\n  //region B\n  int b;\n  //endregion\n//endregion\n' });
    const editor = await vscode.window.showTextDocument(document);
    editor.selection = new vscode.Selection(3, 4, 3, 4);
    await vscode.commands.executeCommand('unintellij.gotoRegion');
    await new Promise((resolve) => setTimeout(resolve, 500));
    await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.deepStrictEqual([editor.selection.active.line, editor.selection.active.character], [2, 2]);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });
});
