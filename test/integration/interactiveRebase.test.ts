import * as assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { UnIntelliJApi } from '../../src/extension';
import type { RebaseAction } from '../../src/vcs/historyRewriteLogic';

suite('Interactive rebase', function () {
  this.timeout(60000);
  const root = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, `.tmp-repo-rebase-${Date.now()}`).fsPath;
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
  const file = (name: string) => join(root, name);
  const subjects = () => git('log', '--reverse', '--format=%s').split('\n');
  let service: UnIntelliJApi['vcs']['service'];
  let first: string;

  const commit = (name: string, content: string, message: string) => {
    writeFileSync(file(name), content);
    git('add', name);
    git('commit', '-m', message);
    return git('rev-parse', 'HEAD');
  };

  suiteSetup(async () => {
    mkdirSync(root, { recursive: true });
    git('init', '-b', 'main');
    git('config', 'user.name', 'UnIntelliJ Tests');
    git('config', 'user.email', 'tests@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    git('config', 'core.autocrlf', 'false');
    first = commit('base.txt', 'base\n', 'Base');
    const api = await vscode.extensions.getExtension<UnIntelliJApi>('TomFregonese.UnIntelliJ')!.activate();
    service = api.vcs.service;
    await service.ready;
    assert.ok(await service.gitApi!.openRepository!(vscode.Uri.file(root)));
    await vscode.window.showTextDocument(vscode.Uri.file(file('base.txt')));
    for (let i = 0; service.repository?.rootUri.fsPath !== vscode.Uri.file(root).fsPath; i++) {
      assert.ok(i < 75, 'the temporary repository should be active');
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  });

  setup(() => {
    assert.strictEqual(service.repository?.rootUri.fsPath, vscode.Uri.file(root).fsPath);
    git('reset', '--hard', first);
  });

  suiteTeardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Windows: the Git extension may still hold files open; the folder is git-ignored anyway.
    }
  });

  const entry = (hash: string, action: RebaseAction, message: string) => ({ hash, action, message });

  test('reorders, squashes, rewords and drops, local changes kept', async () => {
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((name) => commit(`${name}.txt`, `${name}\n`, `Add ${name}`));
    writeFileSync(file('base.txt'), 'local change\n');
    await service.interactiveRebase(a, [entry(c, 'reword', 'Add c first\n\nWhy'), entry(a, 'pick', 'Add a'), entry(b, 'squash', 'Add b'), entry(d, 'drop', 'Add d')]);
    assert.deepStrictEqual(subjects(), ['Base', 'Add c first', 'Add a']);
    assert.strictEqual(git('log', '-1', '--format=%B'), 'Add a\n\nAdd b');
    assert.strictEqual(git('log', '-1', '--format=%b', 'HEAD~1'), 'Why');
    assert.strictEqual(git('ls-files'), 'a.txt\nb.txt\nbase.txt\nc.txt');
    assert.strictEqual(readFileSync(file('base.txt'), 'utf8'), 'local change\n');
    assert.strictEqual(service.operation, undefined);
  });

  test('from the first commit of the repository', async () => {
    const a = commit('a.txt', 'a\n', 'Add a');
    await service.interactiveRebase(first, [entry(a, 'pick', 'Add a'), entry(first, 'pick', 'Base')]);
    assert.deepStrictEqual(subjects(), ['Add a', 'Base']);
  });

  test('stops on conflicts, resolved then continued', async () => {
    const one = commit('a.txt', 'one\n', 'One');
    const two = commit('a.txt', 'two\n', 'Two');
    await service.interactiveRebase(one, [entry(two, 'pick', 'Two'), entry(one, 'pick', 'One')]);
    assert.strictEqual(service.operation, 'rebase');
    assert.strictEqual(service.conflicts().length, 1);
    for (let i = 0; service.operation && i < 3; i++) {
      await service.acceptSide('theirs', [file('a.txt')]);
      await service.runOperation('continue').catch(() => undefined);
    }
    assert.strictEqual(service.operation, undefined);
    assert.deepStrictEqual(subjects(), ['Base', 'Two', 'One']);
  });
});
