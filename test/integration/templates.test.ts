import * as assert from 'node:assert';
import * as vscode from 'vscode';

const SOURCE = `package demo;

import java.util.Map;

class Demo {
    void run(Map<String, Integer> totals, java.util.List<User> users) {
        CARET
    }
}
`;

suite('Postfix completion', () => {
  teardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  async function apply(language: string, content: string, name: string, eol = '\n'): Promise<string> {
    const caret = content.indexOf('|');
    const document = await vscode.workspace.openTextDocument({ language, content: content.replace('|', '').replace(/\n/g, eol) });
    const editor = await vscode.window.showTextDocument(document);
    const lines = content.slice(0, caret).split('\n');
    const position = new vscode.Position(lines.length - 1, lines.at(-1)!.length);
    editor.selection = new vscode.Selection(position, position);
    const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, position, '.');
    const item = list.items.find((i) => typeof i.label === 'object' && i.label.label === name && i.kind === vscode.CompletionItemKind.Snippet);
    assert.ok(item, `${name} is offered`);
    // Same edits as when the item is accepted: the expression goes, the snippet takes the place of the word.
    await editor.edit((edit) => item.additionalTextEdits!.forEach((e) => edit.replace(e.range, e.newText)));
    await editor.insertSnippet(item.insertText as vscode.SnippetString, editor.document.getWordRangeAtPosition(editor.selection.active) ?? editor.selection);
    return document.getText().replace(/\r\n/g, '\n');
  }

  test('wraps the expression in Java, with its import', async () => {
    const text = await apply('java', 'package a;\n\nclass A {\n    void m(String name) {\n        int x = 1;\n        name.reqnonnull|\n    }\n}\n', 'reqnonnull', '\r\n');
    assert.match(text, /package a;\n\nimport java\.util\.Objects;\n/);
    assert.match(text, /\n {8}Objects\.requireNonNull\(name\)\n/);
  });

  test('declares a constant in TypeScript, from an expression on two lines', async () => {
    const text = await apply('typescript', 'function f() {\n    load(\n        1).const|\n}\n', 'const');
    assert.strictEqual(text, 'function f() {\n    const value = load(\n        1);\n}\n');
  });
});

suite('Java live templates', () => {
  teardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  async function open(typed: string): Promise<{ editor: vscode.TextEditor; items: vscode.CompletionItem[] }> {
    const document = await vscode.workspace.openTextDocument({ language: 'java', content: SOURCE.replace('CARET', typed) });
    const editor = await vscode.window.showTextDocument(document);
    const caret = document.positionAt(document.getText().indexOf(typed) + typed.length);
    editor.selection = new vscode.Selection(caret, caret);
    const list = await vscode.commands.executeCommand<vscode.CompletionList>('vscode.executeCompletionItemProvider', document.uri, caret);
    return { editor, items: list.items };
  }
  const find = (items: vscode.CompletionItem[], name: string) => items.find((i) => typeof i.label === 'object' && i.label.label === name);

  test('completion offers the templates that fit at the caret', async () => {
    const { items } = await open('iter');
    assert.match((find(items, 'iter')!.insertText as vscode.SnippetString).value, /^for \(User \$\{3:user\} : \$\{1:users\}\)/);
    assert.strictEqual(find(items, 'psvm'), undefined);
    assert.strictEqual(find(items, 'itm')!.additionalTextEdits?.length ?? 0, 0, 'Map is already imported');
    assert.match(find(items, 'itco')!.additionalTextEdits![0].newText, /import java\.util\.Iterator;/);
  });

  test('Insert Live Template replaces the word typed and adds the import', async () => {
    const { editor } = await open('itco');
    const original = vscode.window.showQuickPick;
    (vscode.window as { showQuickPick: unknown }).showQuickPick = (items: vscode.QuickPickItem[]) => Promise.resolve(items.find((i) => i.label === 'itco'));
    try {
      await vscode.commands.executeCommand('unintellij.insertLiveTemplate');
    } finally {
      (vscode.window as { showQuickPick: unknown }).showQuickPick = original;
    }
    const text = editor.document.getText().replace(/\r\n/g, '\n');
    assert.match(text, /import java\.util\.Map;\nimport java\.util\.Iterator;\n/);
    assert.match(text, /\n {8}for \(Iterator<User> iterator = users\.iterator\(\); iterator\.hasNext\(\); \) \{\n {12}User user = iterator\.next\(\);\n/);
    assert.ok(!text.includes('itco'), text);
  });
});
