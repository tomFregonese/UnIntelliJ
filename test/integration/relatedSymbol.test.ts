import * as assert from 'node:assert';
import * as vscode from 'vscode';

suite('Related Symbol', function () {
  this.timeout(30000);
  const dir = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, `.tmp-related-${Date.now()}`);
  const write = (name: string, text: string) => vscode.workspace.fs.writeFile(vscode.Uri.joinPath(dir, name), new TextEncoder().encode(text));
  const active = () => vscode.window.activeTextEditor?.document.uri.path.split('/').pop();

  suiteTeardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await vscode.workspace.fs.delete(dir, { recursive: true });
  });

  test('goes from a component to the file chosen, and straight back when there is only one', async () => {
    await write('page.ts', `@Component({ selector: 'app-page', templateUrl: './page.html' })\nexport class Page {}\n`);
    await write('page.html', '<p>Page</p>\n');
    await vscode.window.showTextDocument(vscode.Uri.joinPath(dir, 'page.html'));
    await vscode.commands.executeCommand('unintellij.relatedSymbol');
    assert.strictEqual(active(), 'page.ts');

    await write('page.spec.ts', '');
    const shown = vscode.commands.executeCommand('unintellij.relatedSymbol');
    const start = Date.now();
    while (active() === 'page.ts' && Date.now() - start < 15000) {
      await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
    await shown;
    assert.strictEqual(active(), 'page.html');
  });
});
