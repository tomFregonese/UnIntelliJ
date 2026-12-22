import * as assert from 'node:assert';
import * as vscode from 'vscode';

suite('Method Hierarchy', () => {
  test('from a method to the one it overrides', async () => {
    await vscode.extensions.getExtension('TomFregonese.UnIntelliJ')!.activate();
    const document = await vscode.workspace.openTextDocument({ language: 'plaintext', content: 'Shape\narea\nCircle\narea\n' });
    const symbol = (name: string, line: number, kind: vscode.SymbolKind, lines = 1) => {
      const range = new vscode.Range(line, 0, line, name.length);
      return new vscode.DocumentSymbol(name, '', kind, new vscode.Range(line, 0, line + lines, 0), range);
    };
    const types = [0, 2].map((line) => {
      const type = symbol(line ? 'Circle' : 'Shape', line, vscode.SymbolKind.Class, 2);
      type.children = [symbol('area', line + 1, vscode.SymbolKind.Method)];
      return type;
    });
    const items = types.map((type) => new vscode.TypeHierarchyItem(type.kind, type.name, '', document.uri, type.range, type.selectionRange));
    const isCircle = (item: vscode.TypeHierarchyItem) => item.name === 'Circle';
    const language = [
      vscode.languages.registerDocumentSymbolProvider({ language: 'plaintext' }, { provideDocumentSymbols: () => types }),
      vscode.languages.registerTypeHierarchyProvider(
        { language: 'plaintext' },
        {
          prepareTypeHierarchy: (_, position) => items[position.line ? 1 : 0],
          provideTypeHierarchySupertypes: (item) => (isCircle(item) ? [items[0]] : []),
          provideTypeHierarchySubtypes: (item) => (isCircle(item) ? [] : [items[1]]),
        },
      ),
    ];
    const editor = await vscode.window.showTextDocument(document);
    editor.selection = new vscode.Selection(3, 1, 3, 1);
    await vscode.commands.executeCommand('unintellij.methodHierarchy');
    await new Promise((resolve) => setTimeout(resolve, 500));
    // Shape is above Circle, which is selected first.
    await vscode.commands.executeCommand('workbench.action.quickOpenSelectPrevious');
    await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.strictEqual(vscode.window.activeTextEditor?.selection.active.line, 1);
    language.forEach((l) => l.dispose());
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });
});
