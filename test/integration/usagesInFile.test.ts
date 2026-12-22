import * as assert from 'node:assert';
import * as vscode from 'vscode';

suite('Find Usages in File', () => {
  test('goes to the usage after the caret, without the declaration', async () => {
    await vscode.extensions.getExtension('TomFregonese.UnIntelliJ')!.activate();
    const languages = [
      vscode.languages.registerDefinitionProvider({ language: 'plaintext' }, { provideDefinition: (d) => new vscode.Location(d.uri, new vscode.Range(0, 0, 0, 5)) }),
      vscode.languages.registerDocumentHighlightProvider({ language: 'plaintext' }, { provideDocumentHighlights: () => [2, 0, 1].map((line) => new vscode.DocumentHighlight(new vscode.Range(line, 0, line, 5))) }),
    ];
    const document = await vscode.workspace.openTextDocument({ language: 'plaintext', content: 'price\nprice + 1\nprice + 2\n' });
    const editor = await vscode.window.showTextDocument(document);
    editor.selection = new vscode.Selection(0, 2, 0, 2);
    await vscode.commands.executeCommand('unintellij.findUsagesInFile');
    await new Promise((resolve) => setTimeout(resolve, 500));
    await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.deepStrictEqual([editor.selection.start.line, editor.selection.end.character], [1, 5]);
    languages.forEach((l) => l.dispose());
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });
});
