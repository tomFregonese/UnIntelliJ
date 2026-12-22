import * as assert from 'node:assert';
import * as vscode from 'vscode';
import type { UnIntelliJApi } from '../../src/extension';

suite('Bookmarks', () => {
  test('follow the edits, go to a digit, removed by a second toggle', async () => {
    const { bookmarks } = await vscode.extensions.getExtension<UnIntelliJApi>('TomFregonese.UnIntelliJ')!.activate();
    const uri = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, 'src/app/user/user.service.ts');
    const editor = await vscode.window.showTextDocument(uri);
    const at = (line: number) => (editor.selection = new vscode.Selection(line, 0, line, 0));
    const lines = () => bookmarks.list().map((b) => `${b.line}${b.mnemonic ?? ''}`);
    at(2);
    await vscode.commands.executeCommand('unintellij.bookmarks.toggle');
    at(4);
    await vscode.commands.executeCommand('unintellij.bookmarks.toggleDigit', '1');
    assert.deepStrictEqual(lines(), ['2', '41']);
    await editor.edit((edit) => edit.insert(new vscode.Position(0, 0), '// one\n// two\n'));
    assert.deepStrictEqual(lines(), ['4', '61']);
    await vscode.commands.executeCommand('undo');
    assert.deepStrictEqual(lines(), ['2', '41']);
    at(0);
    await vscode.commands.executeCommand('unintellij.bookmarks.goToDigit', '1');
    assert.strictEqual(vscode.window.activeTextEditor?.selection.active.line, 4);
    await vscode.commands.executeCommand('unintellij.bookmarks.toggle');
    at(2);
    await vscode.commands.executeCommand('unintellij.bookmarks.toggle');
    assert.deepStrictEqual(lines(), []);
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
  });
});
