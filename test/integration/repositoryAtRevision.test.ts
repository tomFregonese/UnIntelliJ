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

suite('Show Repository at Revision', function () {
  this.timeout(60000);
  const root = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, `.tmp-repo-revision-${Date.now()}`).fsPath;
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();

  suiteTeardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Windows: the Git extension may still hold files open; the folder is git-ignored anyway.
    }
  });

  test('opens a file since deleted, as it was at the commit', async () => {
    mkdirSync(root, { recursive: true });
    git('init', '-b', 'main');
    git('config', 'user.name', 'UnIntelliJ Tests');
    git('config', 'user.email', 'tests@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    git('config', 'core.autocrlf', 'false');
    writeFileSync(join(root, 'gone.txt'), 'before\n');
    git('add', '.');
    git('commit', '-m', 'First');
    const first = git('rev-parse', 'HEAD');
    git('rm', 'gone.txt');
    writeFileSync(join(root, 'kept.txt'), 'kept\n');
    git('add', '.');
    git('commit', '-m', 'Second');

    const api = await vscode.extensions.getExtension<UnIntelliJApi>('TomFregonese.UnIntelliJ')!.activate();
    await api.vcs.service.ready;
    assert.ok(await api.vcs.service.gitApi!.openRepository!(vscode.Uri.file(root)));
    await vscode.window.showTextDocument(vscode.Uri.file(join(root, 'kept.txt')));
    await eventually('temporary repository active', () => api.vcs.service.repository?.rootUri.fsPath === vscode.Uri.file(root).fsPath);

    void vscode.commands.executeCommand('unintellij.git.showAtRevision', { hash: first });
    await eventually('gone.txt open at the first commit', async () => {
      await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
      const document = vscode.window.activeTextEditor?.document;
      return document?.uri.scheme === 'git' && document.uri.path.endsWith('gone.txt') && document.getText() === 'before\n';
    });
  });
});
