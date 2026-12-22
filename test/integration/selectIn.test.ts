import * as assert from 'node:assert';
import * as vscode from 'vscode';

suite('Jump to Navigation Bar', function () {
  this.timeout(30000);
  const dir = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, `.tmp-navbar-${Date.now()}`);
  const active = () => vscode.window.activeTextEditor?.document.uri.path.split('/').pop();
  const run = (command: string) => vscode.commands.executeCommand(command);

  suiteTeardown(async () => {
    await run('workbench.action.closeAllEditors');
    await vscode.workspace.fs.delete(dir, { recursive: true });
  });

  test('starts on the file edited and opens folders in place', async () => {
    for (const name of ['sub/inside.txt', 'one.txt', 'two.txt']) {
      await vscode.workspace.fs.writeFile(vscode.Uri.joinPath(dir, name), new TextEncoder().encode(name));
    }
    await vscode.window.showTextDocument(vscode.Uri.joinPath(dir, 'one.txt'));
    await run('unintellij.jumpToNavigationBar');
    // .., sub, one.txt (selected), two.txt
    await run('workbench.action.quickOpenSelectNext');
    await run('workbench.action.acceptSelectedQuickOpenItem');
    await waitFor('two.txt');

    await run('unintellij.jumpToNavigationBar');
    await run('workbench.action.quickOpenSelectPrevious');
    await run('workbench.action.quickOpenSelectPrevious');
    await run('workbench.action.acceptSelectedQuickOpenItem');
    await new Promise((resolve) => setTimeout(resolve, 500));
    // Inside sub: .. then inside.txt
    await run('workbench.action.quickOpenSelectNext');
    await run('workbench.action.acceptSelectedQuickOpenItem');
    await waitFor('inside.txt');
  });

  async function waitFor(name: string): Promise<void> {
    const start = Date.now();
    while (active() !== name) {
      assert.ok(Date.now() - start < 10000, `Timed out waiting for ${name}, open: ${active()}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
});
