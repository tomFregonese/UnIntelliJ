import * as assert from 'node:assert';
import * as vscode from 'vscode';
import type { UnIntelliJApi } from '../../src/extension';

suite('TODO tool window', () => {
  test('lists the TODO comments of the project by file, not the strings nor the build output', async () => {
    const { todo } = await vscode.extensions.getExtension<UnIntelliJApi>('TomFregonese.UnIntelliJ')!.activate();
    const root = vscode.workspace.workspaceFolders![0].uri;
    const write = (file: string, text: string) => vscode.workspace.fs.writeFile(vscode.Uri.joinPath(root, file), Buffer.from(text));
    await write('todo-test/A.java', 'class A {\n  // TODO: first\n  String s = "TODO no";\n  /* fixme second */\n}\n');
    await write('todo-test/dist/b.js', '// TODO built\n');
    try {
      await todo.refresh();
      const files = todo.getChildren().filter((n) => n.uri.path.includes('/todo-test/'));
      assert.deepStrictEqual(files.map((f) => f.uri.path.split('/').pop()), ['A.java']);
      assert.deepStrictEqual(todo.getChildren(files[0]).map((n) => 'text' in n && `${n.range.start.line}:${n.range.start.character} ${n.text}`), ['1:5 TODO: first', '3:5 fixme second']);
    } finally {
      await vscode.workspace.fs.delete(vscode.Uri.joinPath(root, 'todo-test'), { recursive: true });
    }
  });
});
