import * as assert from 'node:assert';
import * as vscode from 'vscode';

suite('Recent Changes', () => {
  const uri = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, 'recent-change.txt');

  suiteSetup(async () => {
    await vscode.extensions.getExtension('TomFregonese.UnIntelliJ')!.activate();
    await vscode.workspace.fs.writeFile(uri, Buffer.from('one\n'));
  });

  suiteTeardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.workspace.fs.delete(uri);
  });

  // The local history of VS Code has no API: this fails if the way it is stored changes.
  test('finds a file that was just saved in the local history of VS Code', async () => {
    const editor = await vscode.window.showTextDocument(uri);
    await editor.edit((edit) => edit.insert(new vscode.Position(1, 0), 'two\n'));
    await editor.document.save();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const done = vscode.commands.executeCommand('unintellij.recentChanges');
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
    await done;
    assert.match(vscode.window.tabGroups.activeTabGroup.activeTab?.label ?? '', /^recent-change\.txt/);
  });
});
