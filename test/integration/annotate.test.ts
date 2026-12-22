import * as assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { UnIntelliJApi } from '../../src/extension';

async function eventually(description: string, check: () => boolean | Promise<boolean>): Promise<void> {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > 15000) {
      assert.fail(`Timed out waiting for: ${description}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

suite('Annotate', function () {
  this.timeout(60000);
  const root = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, `.tmp-repo-annotate-${Date.now()}`).fsPath;
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

  suiteTeardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Windows: the Git extension may still hold files open; the folder is git-ignored anyway.
    }
  });

  test('gives the commit of each line, follows edits and new commits, and the log finds a commit by its hash', async () => {
    const file = join(root, 'a.txt');
    mkdirSync(root, { recursive: true });
    git('init', '-b', 'main');
    git('config', 'user.name', 'UnIntelliJ Tests');
    git('config', 'user.email', 'tests@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    git('config', 'core.autocrlf', 'false');
    writeFileSync(file, 'one\ntwo\n');
    git('add', '.');
    git('commit', '-m', 'First');
    writeFileSync(file, 'one\ntwo\nthrée\n');
    git('commit', '-am', 'Second');

    const api = await vscode.extensions.getExtension<UnIntelliJApi>('TomFregonese.UnIntelliJ')!.activate();
    await api.vcs.service.ready;
    assert.ok(await api.vcs.service.gitApi!.openRepository!(vscode.Uri.file(root)));
    const editor = await vscode.window.showTextDocument(vscode.Uri.file(file));
    await eventually('temporary repository active', () => api.vcs.service.repository?.rootUri.fsPath === vscode.Uri.file(root).fsPath);
    const subjects = () => api.annotate.annotated(editor.document.uri)?.map((c) => c?.subject);

    // Not saved yet: the text of the editor is annotated, not the file.
    await editor.edit((e) => e.insert(new vscode.Position(0, 0), 'zero\n'));
    await vscode.commands.executeCommand('unintellij.annotate');
    assert.deepStrictEqual(subjects(), [undefined, 'First', 'First', 'Second']);

    await editor.edit((e) => e.insert(new vscode.Position(2, 3), ' changed'));
    assert.deepStrictEqual(subjects()?.slice(0, 4), [undefined, 'First', undefined, 'Second']);

    await editor.document.save();
    git('commit', '-am', 'Third');
    await api.vcs.service.repository!.status();
    await eventually('annotations of the new commit', () => subjects()?.join() === 'Third,First,Third,Second');

    const log = await api.vcs.gitLog.load({ text: git('rev-parse', '--short=10', 'HEAD~1'), branch: 'main', author: 'all', since: 'all', path: '' });
    assert.ok(log.type === 'log');
    assert.deepStrictEqual(log.commits.map((c) => c.subject), ['Second']);

    await vscode.commands.executeCommand('unintellij.closeAnnotations');
    assert.strictEqual(subjects(), undefined);
  });
});
