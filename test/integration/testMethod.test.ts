import * as assert from 'node:assert';
import * as vscode from 'vscode';

suite('Generate Test Method', () => {
  test('offered in the Generate menu of a test file, and inserted with its import', async () => {
    await vscode.extensions.getExtension('TomFregonese.UnIntelliJ')!.activate();
    const document = await vscode.workspace.openTextDocument(vscode.Uri.parse('untitled:/project/CartTest.java'));
    const editor = await vscode.window.showTextDocument(document);
    await vscode.languages.setTextDocumentLanguage(document, 'java');
    await editor.edit((edit) => edit.insert(new vscode.Position(0, 0), 'class CartTest {\n}\n'), { undoStopBefore: true, undoStopAfter: true });
    editor.selection = new vscode.Selection(0, 16, 0, 16);
    const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider', document.uri, editor.selection, vscode.CodeActionKind.Source.value);
    const command = actions.find((a) => a.kind?.value === 'source.generate.testMethod')?.command?.command;
    assert.strictEqual(command, 'unintellij.generateTestMethod');
    await vscode.commands.executeCommand(command);
    const text = document.getText().replace(/\r\n/g, '\n');
    assert.match(text, /^import org\.junit\.jupiter\.api\.Test;\n\nclass CartTest \{\n( {4}|\t)@Test\n\1void testName\(\) \{\n\1\1\n\1\}\n\}\n$/);
    assert.strictEqual(document.getText(editor.selection), 'testName');
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  });
});
