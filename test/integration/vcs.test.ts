import * as assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { UnIntelliJApi } from '../../src/extension';
import { chooseInMenu } from '../../src/menu/menu';
import { Branches } from '../../src/vcs/branches';
import { BranchSwitch } from '../../src/vcs/branchSwitch';
import { CommitView } from '../../src/vcs/commitView';
import { CompareTab } from '../../src/vcs/compareTab';
import type { ToComparePage } from '../../src/vcs/compareProtocol';
import { GitLogView } from '../../src/vcs/gitLogView';
import { withoutLabels } from '../../src/vcs/mergeLogic';
import { MergeWindow } from '../../src/vcs/mergeWindow';
import { PushWindow, pushContent } from '../../src/vcs/pushWindow';
import { isSupported, ModalPage, type ModalWindows } from '../../src/window/modalWindows';

const EXTENSION_ID = 'TomFregonese.UnIntelliJ';

async function eventually(description: string, check: () => boolean | Promise<boolean>, timeoutMs = 15000): Promise<void> {
  const start = Date.now();
  while (!(await check())) {
    if (Date.now() - start > timeoutMs) {
      assert.fail(`Timed out waiting for: ${description}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

suite('Version control', function () {
  this.timeout(60000);
  let api: UnIntelliJApi;
  // A throwaway repository: tests must never touch the UnIntelliJ repository itself. It lives in
  // the (git-ignored) workspace because older VS Code versions only open repositories inside it.
  const root = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, `.tmp-repo-${Date.now()}`).fsPath;
  // Uri.fsPath normalizes the drive letter case on Windows, like the Git extension does.
  const same = (a: string | undefined, b: string) => a !== undefined && vscode.Uri.file(a).fsPath === vscode.Uri.file(b).fsPath;
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  const file = (name: string) => join(root, name);
  const state = () => api.vcs.commitState();
  const names = (files: { name: string }[]) => files.map((f) => f.name).sort();

  suiteSetup(async () => {
    mkdirSync(root, { recursive: true });
    git('init', '-b', 'main');
    git('config', 'user.name', 'UnIntelliJ Tests');
    git('config', 'user.email', 'tests@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    git('config', 'core.autocrlf', 'false'); // Windows runners default to CRLF checkouts
    writeFileSync(file('a.txt'), 'a\n');
    writeFileSync(file('b.txt'), 'b\n');
    git('add', '.');
    git('commit', '-m', 'Initial commit');

    api = await vscode.extensions.getExtension<UnIntelliJApi>(EXTENSION_ID)!.activate();
    await api.vcs.service.ready;
    const gitApi = api.vcs.service.gitApi;
    assert.ok(gitApi?.openRepository, 'Git extension API should be available');
    const opened = await gitApi.openRepository(vscode.Uri.file(root));
    assert.ok(opened, 'the Git extension should open the temporary repository');
    await vscode.window.showTextDocument(vscode.Uri.file(file('a.txt')));
    await eventually('temporary repository active', () => same(api.vcs.service.repository?.rootUri.fsPath, root));
  });

  suiteTeardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Windows: the Git extension may still hold files open; the folder is git-ignored anyway.
    }
  });

  setup(() => {
    // Guard against ever committing into a real repository.
    assert.ok(same(api.vcs.service.repository?.rootUri.fsPath, root), `active repository: ${api.vcs.service.repository?.rootUri.fsPath}`);
  });

  test('lists changes in the active changelist and unversioned files apart', async () => {
    writeFileSync(file('a.txt'), 'a changed\n');
    writeFileSync(file('b.txt'), 'b changed\n');
    writeFileSync(file('c.txt'), 'new\n');
    await api.vcs.service.repository!.status();
    await eventually('changes detected', () => state().lists[0]?.files.length === 2 && state().unversioned.length === 1);
    assert.deepStrictEqual(names(state().lists[0].files), ['a.txt', 'b.txt']);
    assert.strictEqual(state().lists[0].active, true);
    assert.deepStrictEqual(names(state().unversioned), ['c.txt']);
    assert.strictEqual(state().branch, 'main');
  });

  test('a diff on screen follows the selection; over a source file, only a double click opens one', async () => {
    const select = (name: string) => api.vcs.commitView['onMessage']({ type: 'preview', path: file(name) });
    const shown = () => {
      const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
      return input instanceof vscode.TabInputTextDiff ? `diff ${input.modified.path.split('/').pop()}` : input instanceof vscode.TabInputText ? input.uri.path.split('/').pop() : undefined;
    };
    await vscode.window.showTextDocument(vscode.Uri.file(file('a.txt')));
    await select('b.txt');
    assert.strictEqual(shown(), 'a.txt');
    await api.vcs.commitView['onMessage']({ type: 'diff', path: file('a.txt') });
    assert.strictEqual(shown(), 'diff a.txt');
    await select('b.txt');
    assert.strictEqual(shown(), 'diff b.txt');
    // A new file has no diff: its text is shown, and the next selection still replaces it.
    await Promise.all([select('c.txt'), select('b.txt')]);
    assert.strictEqual(shown(), 'diff b.txt');
    await vscode.window.showTextDocument(vscode.Uri.file(file('a.txt')));
    await select('b.txt');
    assert.strictEqual(shown(), 'a.txt');
  });

  test('commits only the checked files, ignoring the staging area', async () => {
    git('add', 'b.txt'); // staged but not checked: must not be committed
    await api.vcs.service.repository!.status();
    await api.vcs.service.commit([file('a.txt'), file('c.txt')], 'Commit a and c', false);
    const committed = git('show', '--name-only', '--format=', 'HEAD').trim().split('\n').sort();
    assert.deepStrictEqual(committed, ['a.txt', 'c.txt']);
    await api.vcs.service.repository!.status();
    await eventually('b still changed', () => state().lists[0]?.files.map((f) => f.name).join() === 'b.txt');
  });

  test('amend keeps the commit and updates its message', async () => {
    const before = git('rev-list', '--count', 'HEAD').trim();
    await api.vcs.service.commit([], 'Commit a and c (amended)', true);
    assert.strictEqual(git('rev-list', '--count', 'HEAD').trim(), before);
    assert.strictEqual(git('log', '-1', '--format=%s').trim(), 'Commit a and c (amended)');
  });

  test('changelists group files and survive refreshes', async () => {
    await api.vcs.service.newChangelist('Feature', false);
    const feature = api.vcs.service.changelistNames().find((l) => l.name === 'Feature')!;
    await api.vcs.service.moveToChangelist([file('b.txt')], feature.id);
    await api.vcs.service.repository!.status();
    const lists = state().lists;
    assert.deepStrictEqual(lists.find((l) => l.name === 'Feature')?.files.map((f) => f.name), ['b.txt']);
    assert.deepStrictEqual(lists.find((l) => l.name === 'Changes')?.files, []);
  });

  test('rollback restores the file', async () => {
    await api.vcs.service.rollback([file('b.txt')]);
    assert.strictEqual(readFileSync(file('b.txt'), 'utf8'), 'b\n');
    await api.vcs.service.repository!.status();
    await eventually('no more changes', () => state().lists.every((l) => l.files.length === 0));
  });

  test('Git log: commits with graph, path filter and details', async () => {
    const log = await api.vcs.gitLog.load({ text: '', branch: 'all', author: 'all', since: 'all', path: '' }, 50);
    assert.strictEqual(log.type, 'log');
    if (log.type !== 'log') {
      return;
    }
    assert.deepStrictEqual(log.commits.map((c) => c.subject), ['Commit a and c (amended)', 'Initial commit']);
    assert.strictEqual(log.graph.length, 2);
    assert.deepStrictEqual(log.commits[0].refs, [{ name: 'main', kind: 'head' }]);
    assert.deepStrictEqual(log.authors, ['UnIntelliJ Tests']);

    const history = await api.vcs.gitLog.load({ text: '', branch: 'HEAD', author: 'all', since: 'all', path: 'c.txt' }, 50);
    assert.deepStrictEqual(history.type === 'log' && history.commits.map((c) => c.subject), ['Commit a and c (amended)']);

    const details = await api.vcs.gitLog.details(log.commits[0].hash);
    assert.deepStrictEqual(details.files.map((f) => `${f.status} ${f.path}`).sort(), ['A c.txt', 'M a.txt']);
    assert.strictEqual(details.message, 'Commit a and c (amended)');
  });

  test('Git log: a diff on screen follows the selected file; over a source file, only a double click opens one', async () => {
    const hash = git('rev-parse', 'HEAD').trim();
    const show = (status: 'A' | 'M', path: string, preview: boolean) => api.vcs.gitLog['onMessage']({ type: 'openDiff', hash, file: { status, path }, preview });
    const tab = () => vscode.window.tabGroups.activeTabGroup.activeTab;
    await vscode.window.showTextDocument(vscode.Uri.file(file('b.txt')));
    await show('M', 'a.txt', true);
    assert.strictEqual(tab()?.label, 'b.txt');
    await show('M', 'a.txt', false);
    assert.match(tab()!.label, /^a\.txt \(/);
    const tabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs).length;
    await show('A', 'c.txt', true);
    assert.match(tab()!.label, /^c\.txt/);
    await show('M', 'a.txt', true);
    assert.match(tab()!.label, /^a\.txt \(/);
    assert.strictEqual(vscode.window.tabGroups.all.flatMap((g) => g.tabs).length, tabs, 'the previews replace each other');
    await vscode.window.showTextDocument(vscode.Uri.file(file('a.txt')));
  });

  test('git operations run in the repository and refresh its state', async () => {
    await api.vcs.service.git(['checkout', '-b', 'feature/login']);
    await eventually('branch switched', () => api.vcs.service.repository?.state.HEAD?.name === 'feature/login');
    assert.strictEqual(state().branch, 'feature/login');
  });

  test('after Checkout Revision, HEAD shows that commit and the ones before, and the Checkout submenu goes back to the branch', async () => {
    const service = api.vcs.service;
    const load = async (branch = 'HEAD') => {
      const log = await api.vcs.gitLog.load({ text: '', branch, author: 'all', since: 'all', path: '' }, 50);
      assert.ok(log.type === 'log');
      return log;
    };
    const [tip, first] = git('log', '-2', '--format=%H').trim().split('\n');
    const subjects = (await load()).commits.map((c) => c.subject);
    const revision = (hash: string) => vscode.commands.executeCommand('unintellij.git.checkoutRevision', { hash });
    /** Chooses the second branch in the menu. */
    const checkoutSecond = async (branches: string[]) => {
      const windows = api.vcs.gitLog['windows'];
      const { open } = windows;
      windows.open = () => Promise.reject(new Error('no window: the Quick Pick'));
      try {
        let isDone = false;
        void vscode.commands.executeCommand('unintellij.git.checkoutBranch', { hash: tip, branches }).then(() => (isDone = true));
        await new Promise((resolve) => setTimeout(resolve, 1000));
        await vscode.commands.executeCommand('workbench.action.quickOpenSelectNext');
        await eventually('the second branch is chosen', async () => {
          await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
          return isDone;
        });
      } finally {
        windows.open = open;
        windows['failures'] = 0;
      }
    };

    // Local changes in the way: Git refuses, nothing is lost.
    writeFileSync(file('a.txt'), 'local\n');
    void revision(first); // its error stays shown
    await new Promise((resolve) => setTimeout(resolve, 2000));
    assert.strictEqual(git('rev-parse', 'HEAD').trim(), tip);
    assert.strictEqual(readFileSync(file('a.txt'), 'utf8'), 'local\n');
    git('checkout', '--', 'a.txt');

    await revision(first);
    await eventually('on the old commit', () => service.isDetached && service.repository?.state.HEAD?.commit === first);
    let log = await load();
    assert.deepStrictEqual(log.commits.map((c) => c.subject), subjects.slice(1));
    assert.deepStrictEqual((await load('feature/login')).commits.map((c) => c.subject), subjects, 'the branch still has them all');
    assert.strictEqual(log.current, undefined);
    assert.deepStrictEqual(log.commits.find((c) => c.hash === first)?.refs, [{ name: 'HEAD', kind: 'head' }]);

    // A tag on the commit is not the current branch.
    git('tag', 'old');
    await service.repository!.status();
    await eventually('the tag is read', () => service.repository?.state.HEAD?.name === 'old');
    assert.strictEqual(service.branch, undefined);
    assert.ok(service.isDetached);
    git('tag', '-d', 'old');

    await vscode.commands.executeCommand('unintellij.git.checkoutThisRevision', { hash: tip, branches: ['main', 'feature/login'] });
    await eventually('on the last commit, without branch', () => service.isDetached && service.repository?.state.HEAD?.commit === tip);
    // A single branch: no question.
    await vscode.commands.executeCommand('unintellij.git.checkoutBranch', { hash: tip, branches: ['main'] });
    await eventually('on the only branch', () => service.branch === 'main');
    await checkoutSecond(['main', 'feature/login']);
    await eventually('back on the branch', () => service.branch === 'feature/login');
    log = await load();
    assert.deepStrictEqual(log.commits[0].refs, [{ name: 'feature/login', kind: 'head' }, { name: 'main', kind: 'local' }]);
  });

  suite('rewriting commits', () => {
    const service = () => api.vcs.service;
    const subjects = (count: number) => git('log', `-${count}`, '--format=%s').trim().split('\n');
    const hash = (rev: string) => git('rev-parse', rev).trim();
    const commitFile = (name: string, content: string, message: string) => {
      writeFileSync(file(name), content);
      git('add', name);
      git('commit', '-m', message);
    };

    suiteSetup(() => {
      git('checkout', '-f', '-b', 'rewrite', 'main');
      commitFile('one.txt', '1\n', 'One');
      commitFile('two.txt', '2\n', 'Two');
      commitFile('three.txt', '3\n', 'Three');
      writeFileSync(file('a.txt'), 'local change\n');
    });

    suiteTeardown(() => {
      git('checkout', '-f', 'main');
      git('branch', '-D', 'rewrite');
      rmSync(file('four.txt'), { force: true });
    });

    test('a message changes on the last commit and on an older one, local changes kept', async () => {
      assert.strictEqual(await service().squash([hash('HEAD')], 'Three, better'), undefined);
      const tree = hash('HEAD^{tree}');
      assert.strictEqual(await service().squash([hash('HEAD~2')], 'One, better\n\n# not a comment'), undefined);
      assert.deepStrictEqual(subjects(3), ['Three, better', 'Two', 'One, better']);
      assert.strictEqual(git('log', '-1', '--format=%b', 'HEAD~2').trim(), '# not a comment');
      assert.strictEqual(hash('HEAD^{tree}'), tree);
      assert.strictEqual(readFileSync(file('a.txt'), 'utf8'), 'local change\n');
    });

    test('commits apart from each other become one', async () => {
      const tree = hash('HEAD^{tree}');
      assert.strictEqual(await service().squash([hash('HEAD'), hash('HEAD~2')], 'One and three'), undefined);
      assert.deepStrictEqual(subjects(2), ['Two', 'One and three']);
      assert.deepStrictEqual(git('show', '--name-only', '--format=', 'HEAD~1').trim().split('\n').sort(), ['one.txt', 'three.txt']);
      assert.strictEqual(hash('HEAD^{tree}'), tree);
    });

    test('a squash that conflicts changes nothing', async () => {
      commitFile('two.txt', '2 changed\n', 'Two again');
      commitFile('two.txt', '2 changed twice\n', 'Two at last');
      const head = hash('HEAD');
      assert.notStrictEqual(await service().squash([head, hash('HEAD~2')], 'Conflict'), undefined);
      assert.strictEqual(hash('HEAD'), head);
      assert.strictEqual(readFileSync(file('a.txt'), 'utf8'), 'local change\n');
      git('reset', '--hard', 'HEAD~2');
      await assert.rejects(service().squash([head], 'Gone from the branch'), /not in the current branch/);
      assert.deepStrictEqual(subjects(2), ['Two', 'One and three']);
    });

    test('Undo Commit puts the changes back, an added file still added', async () => {
      commitFile('four.txt', '4\n', 'Four');
      const parent = hash('HEAD~1');
      assert.strictEqual(await service().undoCommit(hash('HEAD')), undefined);
      assert.strictEqual(hash('HEAD'), parent);
      assert.strictEqual(git('status', '--porcelain', 'four.txt').trim(), 'A  four.txt');
      git('rm', '-f', '--cached', 'four.txt');
      rmSync(file('four.txt'));
    });

    test('Undo Commit and a refused commit leave modified files out of the index, for their change bars', async () => {
      commitFile('bars.txt', '1\n', 'Bars');
      commitFile('bars.txt', '1\n2\n', 'Bars again');
      assert.strictEqual(await service().undoCommit(hash('HEAD')), undefined);
      assert.strictEqual(git('status', '--porcelain', 'bars.txt'), ' M bars.txt\n');
      const hook = join(root, '.git', 'hooks', 'pre-commit');
      mkdirSync(join(root, '.git', 'hooks'), { recursive: true });
      writeFileSync(hook, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
      await assert.rejects(service().commit([file('bars.txt')], 'Refused', false));
      rmSync(hook);
      assert.strictEqual(git('status', '--porcelain', 'bars.txt'), ' M bars.txt\n');
      git('reset', '-q', '--hard', 'HEAD~1');
    });

    test('after Undo Commit, a deleted file is committed again, left out or rolled back', async () => {
      const inCommit = () => git('show', '--name-status', '--no-renames', '--format=', 'HEAD').trim().split('\n').sort();
      const undo = async () => {
        assert.strictEqual(await service().undoCommit(hash('HEAD')), undefined);
        await eventually('the deletion is listed', () => service().changes().some((c) => c.status === 'D' && same(c.path, file('gone.txt'))));
      };
      commitFile('kept.txt', '1\n', 'Kept');
      commitFile('gone.txt', '1\n', 'Gone');
      git('rm', '-q', 'gone.txt');
      commitFile('kept.txt', '2\n', 'Delete');

      await undo();
      await service().commit([file('kept.txt'), file('gone.txt')], 'Delete again', false);
      assert.deepStrictEqual(inCommit(), ['D\tgone.txt', 'M\tkept.txt']);

      await undo();
      await service().commit([file('kept.txt')], 'Without the deletion', false);
      assert.deepStrictEqual(inCommit(), ['M\tkept.txt']);
      await eventually('the deletion is still listed', () => service().changes().some((c) => c.status === 'D' && same(c.path, file('gone.txt'))));
      await service().commit([file('gone.txt')], 'Without the deletion', true);
      assert.deepStrictEqual(inCommit(), ['D\tgone.txt', 'M\tkept.txt']);

      await undo();
      await service().rollback([file('gone.txt')]);
      assert.strictEqual(readFileSync(file('gone.txt'), 'utf8'), '1\n');
      git('reset', '-q', '--hard', 'HEAD~2');
    });

    test('after Undo Commit, a renamed file is left out of the commit or rolled back whole', async () => {
      commitFile('kept.txt', '1\n', 'Kept');
      commitFile('old.txt', 'some text\nto rename\n', 'Old');
      git('mv', 'old.txt', 'new.txt');
      commitFile('kept.txt', '2\n', 'Rename');
      assert.strictEqual(await service().undoCommit(hash('HEAD')), undefined);
      await eventually('the rename is listed', () => service().changes().some((c) => c.status === 'R'));
      await service().commit([file('kept.txt')], 'Without the rename', false);
      assert.strictEqual(git('show', '--name-status', '--no-renames', '--format=', 'HEAD').trim(), 'M\tkept.txt');

      git('add', '-A', 'old.txt', 'new.txt');
      await service().repository!.status();
      await eventually('the rename is listed again', () => service().changes().some((c) => c.status === 'R'));
      await service().rollback([file('new.txt')]);
      assert.strictEqual(git('status', '--porcelain', 'old.txt', 'new.txt'), '');
      git('reset', '-q', '--hard', 'HEAD~3');
    });

    test('Undo Commit of an older commit keeps the later ones, its changes and the local ones', async () => {
      writeFileSync(file('a.txt'), 'local change\n');
      commitFile('five.txt', '5\n', 'Five');
      commitFile('six.txt', '6\n', 'Six');
      assert.strictEqual(await service().undoCommit(hash('HEAD~1')), undefined);
      assert.deepStrictEqual(subjects(2), ['Six', 'Two']);
      assert.strictEqual(git('status', '--porcelain', 'five.txt').trim(), 'A  five.txt');
      assert.strictEqual(readFileSync(file('five.txt'), 'utf8'), '5\n');
      assert.strictEqual(readFileSync(file('a.txt'), 'utf8'), 'local change\n');
      git('commit', '-m', 'Five', 'five.txt');
    });

    test('Drop Commit loses the changes of the commit, older or last, and nothing else', async () => {
      // Six, then Five.
      assert.strictEqual(await service().dropCommit(hash('HEAD~1')), undefined);
      assert.deepStrictEqual(subjects(2), ['Five', 'Two']);
      assert.strictEqual(existsSync(file('six.txt')), false);
      assert.strictEqual(await service().dropCommit(hash('HEAD')), undefined);
      assert.deepStrictEqual(subjects(1), ['Two']);
      assert.strictEqual(existsSync(file('five.txt')), false);
      assert.strictEqual(git('status', '--porcelain').trim(), 'M a.txt');
      assert.strictEqual(readFileSync(file('a.txt'), 'utf8'), 'local change\n');
    });

    test('Undo and Drop change nothing when a later commit depends on the commit', async () => {
      commitFile('two.txt', '2 changed\n', 'Two again');
      commitFile('two.txt', '2 changed twice\n', 'Two at last');
      const head = hash('HEAD');
      assert.notStrictEqual(await service().undoCommit(hash('HEAD~1')), undefined);
      assert.notStrictEqual(await service().dropCommit(hash('HEAD~1')), undefined);
      assert.strictEqual(hash('HEAD'), head);
      assert.strictEqual(git('status', '--porcelain').trim(), 'M a.txt');
      git('reset', '--hard', 'HEAD~2');
      writeFileSync(file('a.txt'), 'local change\n');
    });

    test('the local changes that stand in the way of a drop are found, a new file too', async () => {
      commitFile('four.txt', '4\n', 'Four');
      assert.deepStrictEqual(await service().localChangesIn(hash('HEAD')), []);
      writeFileSync(file('four.txt'), '4 changed\n');
      assert.deepStrictEqual(await service().localChangesIn(hash('HEAD')), ['four.txt']);
      git('rm', '--cached', '-q', 'four.txt');
      git('commit', '-q', '-m', 'No four');
      assert.deepStrictEqual(await service().localChangesIn(hash('HEAD')), ['four.txt']);
      git('reset', '--soft', 'HEAD~2');
      git('reset', '-q');
      rmSync(file('four.txt'));
    });
  });

  suite('console', () => {
    const console = () => api.vcs.service.console;
    const hook = file('.git/hooks/pre-commit');
    const commit = () => console().action('Committing', () => api.vcs.service.commit([file('hooked.txt')], 'Hooked é', false));
    const last = () => console().take(true).at(-1)!;

    setup(async () => {
      mkdirSync(join(root, '.git', 'hooks'), { recursive: true });
      writeFileSync(file('hooked.txt'), 'x\n');
      await api.vcs.service.repository!.status();
      await eventually('new file seen', () => api.vcs.service.changes().some((c) => c.path.endsWith('hooked.txt')));
    });

    teardown(async () => {
      rmSync(hook, { force: true });
      rmSync(file('hooked.txt'), { force: true });
      await api.vcs.service.repository!.status();
    });

    test('a commit shows what its hooks write as they write it, and can be stopped', async () => {
      writeFileSync(hook, '#!/bin/sh\necho checking the files\nsleep 30\n', { mode: 0o755 });
      const head = git('rev-parse', 'HEAD');
      const start = Date.now();
      const committing = commit().then(() => 'done', (error: Error) => error.message);
      await eventually('the output of the hook', () => last().lines.some((l) => l.text === 'checking the files'));
      await eventually('the status bar', () => console().status.includes('checking the files'));
      assert.strictEqual(last().canCancel, true);
      await vscode.commands.executeCommand('unintellij.git.cancelAction');
      assert.strictEqual(await committing, 'Cancelled');
      assert.ok(Date.now() - start < 25_000, 'stopped before the end of the hook');
      assert.strictEqual(last().state, 'cancelled');
      assert.strictEqual(git('rev-parse', 'HEAD'), head);
      assert.strictEqual(existsSync(file('.git/index.lock')), false);
    });

    test('a refused commit keeps the output of the hook', async () => {
      writeFileSync(hook, '#!/bin/sh\necho two errors found\nexit 1\n', { mode: 0o755 });
      await assert.rejects(commit(), /two errors found/);
      assert.strictEqual(last().state, 'failed');
      assert.ok(last().lines.some((l) => l.text === 'two errors found'));
    });

    test('a commit keeps its message as typed, and reading Git is not listed', async () => {
      await commit();
      assert.strictEqual(git('log', '-1', '--format=%B').trim(), 'Hooked é');
      const commands = last().lines.filter((l) => l.kind === 'command').map((l) => l.text);
      assert.ok(commands.length > 0 && commands.every((c) => /^git .*(add|commit)/.test(c)), commands.join());
      git('reset', '--hard', 'HEAD~1');
    });
  });

  suite('checkout with changes', () => {
    const service = () => api.vcs.service;
    const read = (name: string) => readFileSync(file(name), 'utf8').replace(/\r\n/g, '\n');
    const stashes = () => git('stash', 'list', '--format=%gs').split('\n').filter(Boolean);
    const { showInformationMessage, showWarningMessage } = vscode.window;
    let start: string;
    let answer: string | undefined;
    let asked: number;
    let warnings: string[];
    let branchSwitch: BranchSwitch;
    const checkout = async (branch: string, choice?: string, args = ['checkout', branch]) => {
      answer = choice;
      asked = 0;
      await branchSwitch.checkout(args, (go) => go());
      return git('rev-parse', '--abbrev-ref', 'HEAD').trim();
    };

    // On `left`, `right` has another version of shared.txt; both have same.txt.
    setup(async () => {
      warnings = [];
      branchSwitch = new BranchSwitch(service(), { unavailable: true } as ModalWindows);
      Object.assign(vscode.window, {
        showInformationMessage: async (_: string, ...rest: unknown[]) => (asked++, rest.find((choice) => choice === answer)),
        showWarningMessage: async (message: string) => void warnings.push(message),
      });
      start = git('rev-parse', '--abbrev-ref', 'HEAD').trim();
      git('checkout', '-q', '-b', 'left');
      writeFileSync(file('shared.txt'), '1\n2\n3\n4\n5\n6\n7\n');
      writeFileSync(file('same.txt'), 'same\n');
      git('add', 'shared.txt', 'same.txt');
      git('commit', '-q', '-m', 'Shared');
      git('checkout', '-q', '-b', 'right');
      writeFileSync(file('shared.txt'), '1\n2\n3\n4\n5\n6\n7 right\n');
      git('commit', '-q', '-am', 'Right');
      git('checkout', '-q', 'left');
      await service().repository!.status();
    });
    teardown(async () => {
      Object.assign(vscode.window, { showInformationMessage, showWarningMessage });
      git('checkout', '-q', '-f', start);
      git('stash', 'clear');
      git('branch', '-D', 'left', 'right');
      rmSync(file('new.txt'), { force: true });
      await service().repository!.status();
    });

    test('asks nothing without changes, and does nothing when cancelled', async () => {
      assert.deepStrictEqual([await checkout('right'), asked], ['right', 0]);
      writeFileSync(file('same.txt'), 'changed\n');
      assert.deepStrictEqual([await checkout('left'), asked], ['right', 1]);
      assert.strictEqual(read('same.txt'), 'changed\n');
    });

    test('takes the changes along, in their changelist, even those in the way', async () => {
      await service().newChangelist('Taken', false);
      const list = service().changelistNames().find((l) => l.name === 'Taken')!;
      writeFileSync(file('shared.txt'), '1 mine\n2\n3\n4\n5\n6\n7\n');
      await service().repository!.status();
      await service().moveToChangelist([file('shared.txt')], list.id);
      assert.strictEqual(await checkout('right', 'Take Them'), 'right');
      assert.strictEqual(read('shared.txt'), '1 mine\n2\n3\n4\n5\n6\n7 right\n');
      assert.deepStrictEqual([stashes(), warnings], [[], []]);
      assert.deepStrictEqual(state().lists.find((l) => l.id === list.id)?.files.map((f) => f.name), ['shared.txt']);
      await service().deleteChangelist(list.id);
    });

    test('changes in conflict are to be resolved, and the stash keeps a copy', async () => {
      writeFileSync(file('shared.txt'), '1\n2\n3\n4\n5\n6\n7 mine\n');
      assert.strictEqual(await checkout('right', 'Take Them'), 'right');
      assert.deepStrictEqual(service().conflicts().map((c) => c.path.split(/[\\/]/).pop()), ['shared.txt']);
      assert.deepStrictEqual(stashes(), ['UnIntelliJ: copy of changes in conflict']);
      assert.ok(warnings.every((warning) => warning.includes('conflict')), warnings.join());
    });

    test('a checkout in conflict can be aborted: the branch, the changes and the index are as before', async () => {
      writeFileSync(file('shared.txt'), '1\n2\n3\n4\n5\n6\n7 mine\n');
      writeFileSync(file('same.txt'), 'staged\n');
      git('add', 'same.txt');
      writeFileSync(file('new.txt'), 'new\n');
      const before = git('status', '--porcelain');
      assert.strictEqual(await checkout('made', 'Take Them', ['checkout', '-b', 'made', 'right']), 'made');
      assert.ok(branchSwitch.canAbort);
      writeFileSync(file('shared.txt'), 'half resolved\n');
      await branchSwitch.abort();
      assert.deepStrictEqual([git('rev-parse', '--abbrev-ref', 'HEAD').trim(), git('branch', '--list', 'made'), git('status', '--porcelain')], ['left', '', before]);
      assert.deepStrictEqual([read('shared.txt'), read('same.txt'), read('new.txt'), stashes()], ['1\n2\n3\n4\n5\n6\n7 mine\n', 'staged\n', 'new\n', []]);
      assert.ok(!branchSwitch.canAbort);
    });

    test('aborting where the changes left on a branch are in conflict leaves them there again', async () => {
      writeFileSync(file('shared.txt'), '1\n2\n3\n4\n5\n6\n7 mine\n');
      writeFileSync(file('new.txt'), 'new\n');
      await checkout('right', 'Leave Them on \'left\'');
      const old = git('rev-parse', 'left').trim();
      git('branch', '-f', 'left', 'right');
      writeFileSync(file('same.txt'), 'taken\n');
      assert.strictEqual(await checkout('left', 'Take Them'), 'left');
      assert.ok(branchSwitch.canAbort);
      assert.strictEqual(read('new.txt'), 'new\n');
      await branchSwitch.abort();
      assert.deepStrictEqual([git('rev-parse', '--abbrev-ref', 'HEAD').trim(), read('same.txt'), existsSync(file('new.txt')), stashes()], ['right', 'taken\n', false, ['UnIntelliJ: left on left']]);
      git('branch', '-f', 'left', old);
      assert.strictEqual(await checkout('left', 'Take Them'), 'left');
      assert.deepStrictEqual([read('shared.txt'), read('same.txt'), read('new.txt'), stashes()], ['1\n2\n3\n4\n5\n6\n7 mine\n', 'taken\n', 'new\n', []]);
    });

    test('asks on a revision too, and the changes can be left on it', async () => {
      const commit = git('rev-parse', 'left').trim();
      git('checkout', '-q', commit);
      await service().repository!.status();
      writeFileSync(file('shared.txt'), '1 mine\n2\n3\n4\n5\n6\n7\n');
      assert.deepStrictEqual([await checkout('right', 'Take Them'), asked], ['right', 1]);
      assert.strictEqual(read('shared.txt'), '1 mine\n2\n3\n4\n5\n6\n7 right\n');
      git('checkout', '-q', '-f', commit);
      await service().repository!.status();
      writeFileSync(file('shared.txt'), 'mine\n');
      assert.strictEqual(await checkout('right', `Leave Them on '${commit.slice(0, 8)}'`), 'right');
      assert.strictEqual(git('status', '--porcelain'), '');
      await checkout(commit);
      assert.deepStrictEqual([read('shared.txt'), stashes()], ['mine\n', []]);
    });

    test('leaves the changes on the branch, new files included, and brings them back with it', async () => {
      writeFileSync(file('shared.txt'), 'mine\n');
      writeFileSync(file('new.txt'), 'new\n');
      assert.strictEqual(await checkout('right', 'Leave Them on \'left\''), 'right');
      assert.deepStrictEqual([git('status', '--porcelain'), existsSync(file('new.txt'))], ['', false]);
      assert.strictEqual(await checkout('left'), 'left');
      assert.deepStrictEqual([read('shared.txt'), read('new.txt'), stashes(), warnings], ['mine\n', 'new\n', [], []]);
    });

    test('a checkout that fails puts the changes back', async () => {
      writeFileSync(file('shared.txt'), 'mine\n');
      await assert.rejects(checkout('nowhere', 'Leave Them on \'left\''));
      assert.deepStrictEqual([read('shared.txt'), stashes()], ['mine\n', []]);
    });
  });

  suite('choices', () => {
    const { prototype } = ModalPage;
    const receive = prototype['receive'];
    let page: { receive(message: unknown): void } | undefined;
    /** Answers the dialog as its page would. */
    const answer = async (message: unknown) => {
      await eventually('the page started', () => page !== undefined);
      page!.receive(message);
      page = undefined;
    };
    const service = () => api.vcs.service;
    const windows = () => api.searchEverywhere['windows']!['windows'];
    // The extension runs from its bundle, whose pages are out of reach: the same code, with pages of ours.
    const made = <T extends object>(prototype: T): T => {
      const view = Object.create(prototype) as T;
      Object.assign(view, { vcs: service(), windows: windows() });
      return view;
    };
    const gitLog = () => made(GitLogView.prototype);
    const commitView = () => made(CommitView.prototype);
    const submit = (values: Record<string, unknown>) => answer({ type: 'submit', button: 0, values });

    setup(function () {
      if (!isSupported()) {
        this.skip(); // Quick Pick
      }
      page = undefined;
      prototype['receive'] = function (message) {
        receive.call(this, message);
        if (message.type === 'ready') {
          page = this as unknown as typeof page;
        }
      };
    });
    teardown(() => {
      prototype['receive'] = receive;
    });

    test('Reset does the mode chosen, Hard without another question, and nothing when cancelled', async () => {
      const before = git('rev-parse', 'HEAD').trim();
      const content = readFileSync(file('a.txt'), 'utf8');
      writeFileSync(file('a.txt'), 'reset me\n');
      const reset = () => gitLog()['reset'](before);
      const cancelled = reset();
      await answer({ type: 'close' });
      await cancelled;
      assert.strictEqual(readFileSync(file('a.txt'), 'utf8'), 'reset me\n');
      git('add', 'a.txt');
      const mixed = reset();
      await submit({ mode: '--mixed' });
      await mixed;
      assert.deepStrictEqual([git('diff', '--cached', '--name-only'), readFileSync(file('a.txt'), 'utf8')], ['', 'reset me\n']);
      const hard = reset();
      await submit({ mode: '--hard' });
      await hard;
      assert.strictEqual(git('status', '--porcelain', 'a.txt'), '');
      assert.strictEqual(readFileSync(file('a.txt'), 'utf8'), content);
    });

    test('changelists are created and chosen in one dialog', async () => {
      const lists = () => service().changelistNames().map(({ name }) => name);
      const before = service()['changelists'];
      try {
        const created = commitView()['newChangelist']();
        await submit({ text: ' Feature ', checked: true });
        await created;
        assert.strictEqual(lists().at(-1), 'Feature');
        const feature = service().changelistNames().at(-1)!.id;
        assert.strictEqual(service()['changelists'].activeId, feature);

        const moved = commitView()['moveToChangelist'](['x.txt']);
        await submit({ id: before.lists[0].id, name: '' });
        await moved;
        assert.strictEqual(service()['changelists'].assignments['x.txt'], before.lists[0].id);

        const toNew = commitView()['moveToChangelist'](['x.txt']);
        await eventually('the page started', () => page !== undefined);
        page!.receive({ type: 'submit', button: 0, values: { id: '', name: ' ' } });
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.strictEqual(lists().at(-1), 'Feature'); // a name is required
        await submit({ id: '', name: 'Later' });
        await toNew;
        const later = service().changelistNames().at(-1)!;
        assert.deepStrictEqual([later.name, service()['changelists'].assignments['x.txt'], service()['changelists'].activeId], ['Later', later.id, feature]);
      } finally {
        await service()['saveChangelists'](before);
      }
    });
  });

  suite('Optimize imports', () => {
    const { showWarningMessage } = vscode.window;
    let warnings: string[];
    const commit = (names: string[], message: string) => {
      const view = Object.create(CommitView.prototype) as CommitView;
      Object.assign(view, { vcs: api.vcs.service, log: vscode.window.createOutputChannel('Optimize imports test', { log: true }) });
      return view['commit']({ type: 'commit', paths: names.map(file), message, amend: false, optimizeImports: true, push: false });
    };
    const committed = (name: string) => git('show', `HEAD:${name}`);
    const refresh = () => api.vcs.service.repository!.status();
    const source = (name: string) => `import { used, unused } from './lib';\nimport * as all from './lib';\n\nexport const ${name} = used;\n`;
    const cleaned = (name: string) => `import { used } from './lib';\n\nexport const ${name} = used;\n`;

    suiteSetup(() => {
      git('checkout', '-q', '-f', '-b', 'imports', 'main');
      writeFileSync(file('lib.ts'), 'export const used = 1;\nexport const unused = 2;\n');
      for (const name of ['closed', 'staged', 'other', 'gone']) {
        writeFileSync(file(`${name}.ts`), `export const ${name} = 0;\n`);
      }
      writeFileSync(file('before.ts'), source('after'));
      git('add', '.');
      git('commit', '-q', '-m', 'Sources');
    });
    suiteTeardown(async () => {
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
      git('checkout', '-q', '-f', 'main');
      git('branch', '-D', 'imports');
      await refresh();
    });
    setup(() => {
      warnings = [];
      vscode.window.showWarningMessage = ((message: string) => {
        warnings.push(message);
        return Promise.resolve(undefined);
      }) as typeof showWarningMessage;
    });
    teardown(() => {
      vscode.window.showWarningMessage = showWarningMessage;
    });

    test('the commit has the checked files without their unused imports, and nothing else changes', async () => {
      writeFileSync(file('closed.ts'), source('closed'));
      writeFileSync(file('fresh.ts'), source('fresh'));
      writeFileSync(file('staged.ts'), source('staged'));
      writeFileSync(file('clean.ts'), cleaned('clean'));
      writeFileSync(file('other.ts'), source('other'));
      git('mv', 'before.ts', 'after.ts');
      git('add', 'staged.ts', 'other.ts', 'after.ts');
      rmSync(file('gone.ts'));
      await refresh();
      await commit(['clean.ts', 'closed.ts', 'fresh.ts', 'staged.ts', 'after.ts', 'gone.ts'], 'Without unused imports');
      assert.deepStrictEqual(warnings, []);
      assert.deepStrictEqual(git('show', '--name-status', '--no-renames', '--format=', 'HEAD').trim().split('\n').sort(), ['A\tafter.ts', 'A\tclean.ts', 'A\tfresh.ts', 'D\tbefore.ts', 'D\tgone.ts', 'M\tclosed.ts', 'M\tstaged.ts']);
      for (const name of ['clean', 'closed', 'fresh', 'staged', 'after']) {
        assert.strictEqual(committed(`${name}.ts`), cleaned(name));
      }
      assert.strictEqual(git('status', '--porcelain', '--', '*.ts'), ' M other.ts\n');
      assert.strictEqual(readFileSync(file('other.ts'), 'utf8'), source('other'));
    });

    test('a file with unsaved changes and one without its server are committed as they are, and named', async () => {
      await vscode.workspace.getConfiguration().update('files.autoSave', 'off', vscode.ConfigurationTarget.Global);
      try {
        writeFileSync(file('closed.ts'), source('saved'));
        writeFileSync(file('Order.java'), 'import java.util.List;\n\nclass Order {}\n');
        const editor = await vscode.window.showTextDocument(vscode.Uri.file(file('closed.ts')));
        await eventually('the saved text is shown', () => editor.document.getText() === source('saved'));
        await editor.edit((edit) => edit.insert(new vscode.Position(4, 0), '// not saved\n'));
        await refresh();
        await commit(['closed.ts', 'Order.java'], 'As they are');
        assert.strictEqual(committed('closed.ts'), source('saved'));
        assert.strictEqual(committed('Order.java'), readFileSync(file('Order.java'), 'utf8'));
        assert.ok(editor.document.isDirty);
        assert.deepStrictEqual(warnings.sort(), ['Imports not optimized, the Java server is not ready: Order.java', 'Imports not optimized, unsaved changes: closed.ts']);
        await vscode.commands.executeCommand('workbench.action.files.revert');
      } finally {
        await vscode.workspace.getConfiguration().update('files.autoSave', undefined, vscode.ConfigurationTarget.Global);
      }
    });
  });

  suite('push', () => {
    const service = () => api.vcs.service;
    const remote = file('.git/remote.git'); // deleted with the repository
    const commitFile = (name: string, content: string, message: string) => {
      writeFileSync(file(name), content);
      git('add', name);
      git('commit', '-m', message);
    };
    const target = { branch: 'mine', remote: 'origin', isNew: false, setUpstream: false };
    const subjects = (commits: { subject: string; known: boolean }[]) => commits.map((c) => `${c.subject}${c.known ? ' *' : ''}`);

    suiteSetup(async () => {
      git('init', '--bare', remote);
      git('remote', 'add', 'origin', remote);
      git('checkout', '-f', '-b', 'mine', 'main');
      commitFile('mine.txt', '1\n', 'Mine');
      git('checkout', '-b', 'other', 'main');
      commitFile('other.txt', '1\n', 'Other');
      git('push', '-u', 'origin', 'main', 'mine', 'other');
      // What the user does: their branch put on another one, already pushed.
      git('checkout', 'mine');
      git('rebase', 'other');
      await service().repository!.status();
    });

    suiteTeardown(async () => {
      git('checkout', '-f', 'main');
      git('branch', '-D', 'mine', 'other');
      git('remote', 'remove', 'origin');
      await service().repository!.status();
    });

    test('after a rebase: the commits of the other branch are told apart, and nothing is lost by a force push', async () => {
      const { state } = await pushContent(service(), target);
      assert.deepStrictEqual([...state.sides.map(({ commits }) => subjects(commits))], [['Mine', 'Other *'], ['Mine *']]);
      const { state: fresh } = await pushContent(service(), { ...target, isNew: true });
      assert.deepStrictEqual([...fresh.sides.map(({ commits }) => subjects(commits))], [['Mine'], []]);
    });

    test('a force push stops when the branch has changed since the window was shown', async () => {
      const pushed: boolean[] = [];
      const window = new PushWindow(service(), { forget: () => undefined, unavailable: true } as unknown as ModalWindows, await pushContent(service(), target), async (force) => pushed.push(force), async () => true, (error) => assert.fail(String(error)));
      assert.deepStrictEqual((await window['details'](undefined)).files.map((f) => `${f.status} ${f.path}`), ['A mine.txt', 'A other.txt']);
      commitFile('late.txt', '1\n', 'Late');
      await window['force']();
      assert.deepStrictEqual(pushed, []);
      await window['force']();
      assert.deepStrictEqual(pushed, [true]);
    });

    test('a push is told live, with its command and its output', async () => {
      await service().repository!.status();
      const branches = new Branches(service(), { get: (_key: string, value: unknown) => value, update: async () => undefined } as unknown as vscode.Memento, { error: () => undefined } as unknown as vscode.LogOutputChannel, {} as ModalWindows, new BranchSwitch(service(), {} as ModalWindows));
      try {
        await branches['operation']('Pushing', () => service().remote([['push', '--force-with-lease', 'origin', 'mine']], () => assert.fail('no need of VS Code')));
        assert.strictEqual(git('rev-parse', 'mine'), git('rev-parse', 'origin/mine'));
        const { state, lines } = service().console.take(true).at(-1)!;
        assert.strictEqual(state, 'done');
        assert.strictEqual(lines[0].text, 'git push --force-with-lease origin mine');
        assert.ok(lines.some((l) => l.text.startsWith('Writing objects: 100%')), JSON.stringify(lines));
        assert.match(service().console.status, /Pushing: done in/);
      } finally {
        branches.dispose();
      }
    });

    test("where Git cannot sign in, VS Code's Git extension does it", async () => {
      let asked = 0;
      const failing = `!f() { echo "fatal: could not read Username for 'x': terminal prompts disabled" >&2; exit 128; }; f`;
      git('config', 'alias.signin', failing);
      await service().console.action('Fetching', () => service().remote([['signin']], async () => asked++));
      assert.strictEqual(asked, 1);
    });

    test('counts and reaches all the commits of a long branch, already pushed or new', async () => {
      const MANY = 405;
      git('checkout', '-b', 'long', 'main');
      try {
        writeFileSync(file('first.txt'), '1\n');
        git('add', 'first.txt');
        git('commit', '-m', 'Long 1');
        for (let i = 2; i <= MANY; i++) {
          git('commit', '--allow-empty', '-m', `Long ${i}`);
        }
        git('update-ref', 'refs/remotes/origin/long', 'main');
        for (const isNew of [false, true]) {
          if (isNew) {
            git('update-ref', '-d', 'refs/remotes/origin/long');
          }
          const pushed: boolean[] = [];
          const window = new PushWindow(service(), { forget: () => undefined, unavailable: true } as unknown as ModalWindows, await pushContent(service(), { ...target, branch: 'long', isNew }), async (force) => pushed.push(force), async () => true, (error) => assert.fail(String(error)));
          const { commits, total, known } = window['state'].sides[0];
          assert.deepStrictEqual([commits.length, total, known], [200, MANY, 0]);
          assert.deepStrictEqual((await window['details'](undefined)).files.map((f) => f.path), ['first.txt']);
          await window['receive']({ type: 'more', side: 0 });
          await window['receive']({ type: 'more', side: 0 });
          assert.deepStrictEqual(commits.map((c) => c.subject), Array.from({ length: MANY }, (_, i) => `Long ${MANY - i}`));
          await window['force']();
          assert.deepStrictEqual(pushed, [true], 'the commits listed since are not a change');
        }
        // A change under the commits listed.
        const window = new PushWindow(service(), { forget: () => undefined, unavailable: true } as unknown as ModalWindows, await pushContent(service(), { ...target, branch: 'long', isNew: true }), async () => assert.fail('pushed'), async () => true, (error) => assert.fail(String(error)));
        git('update-ref', 'refs/remotes/origin/other-long', 'long~300');
        await window['force']();
        assert.strictEqual(window['state'].sides[0].total, 300);
      } finally {
        git('update-ref', '-d', 'refs/remotes/origin/other-long');
        git('checkout', '-f', 'mine');
        git('branch', '-D', 'long');
      }
    });

    test('another remote shows its own commits, and takes the push', async () => {
      git('remote', 'add', 'fork', remote);
      try {
        const to = (name: string, isNew: boolean) => ({ ...target, remote: name, isNew });
        const choices = [to('origin', false), to('fork', true)];
        const pushed: string[] = [];
        const window = new PushWindow(service(), { forget: () => undefined, unavailable: true } as unknown as ModalWindows, await pushContent(service(), { ...choices[0], choices }), async (_force, to) => pushed.push(to.remote), async () => true, (error) => assert.fail(String(error)));
        await window['receive']({ type: 'remote', remote: 'elsewhere' });
        assert.strictEqual(window['state'].remote, 'origin');
        await Promise.all([window['receive']({ type: 'remote', remote: 'origin' }), window['receive']({ type: 'remote', remote: 'fork' })]);
        assert.deepStrictEqual([window['state'].remote, window['state'].sides[1].commits, window['state'].choices], ['fork', [], choices]);
        await window['receive']({ type: 'push' });
        assert.deepStrictEqual(pushed, ['fork']);
      } finally {
        git('remote', 'remove', 'fork');
      }
    });

    test('a force push that is not confirmed pushes nothing, and the window comes back', async function () {
      if (Number(vscode.version.split('.')[1]) < 113) {
        this.skip(); // Quick Pick
      }
      const labels = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((tab) => tab.input instanceof vscode.TabInputCustom).map((tab) => tab.label);
      const pushed: boolean[] = [];
      const refuse = async () => {
        await eventually('the window leaves its place to the question', () => labels().length === 0);
        return false;
      };
      const window = new PushWindow(service(), api.searchEverywhere['windows']!['windows'], await pushContent(service(), target), async (force) => pushed.push(force), refuse, (error) => assert.fail(String(error)));
      assert.ok(await window.open());
      await window['force']();
      assert.deepStrictEqual([pushed, labels()], [[], ['Push Commits to origin/mine']]);
      await window['page'].close();
      await eventually('the window is closed', () => labels().length === 0);
    });

    test('a remote branch is deleted only once confirmed, and only that one', async () => {
      const remoteBranches = () => execFileSync('git', ['branch', '--format=%(refname:short)'], { cwd: remote, encoding: 'utf8' }).split('\n').filter(Boolean);
      const branches = new Branches(service(), { get: (_: string, value: unknown) => value, update: async () => undefined, keys: () => [] } as unknown as vscode.Memento, { error: assert.fail } as unknown as vscode.LogOutputChannel, { unavailable: true } as ModalWindows, new BranchSwitch(service(), { unavailable: true } as ModalWindows));
      const { showWarningMessage } = vscode.window;
      const answers: unknown[] = [undefined, 'Delete'];
      (vscode.window as { showWarningMessage: unknown }).showWarningMessage = async () => answers.shift();
      try {
        const branch = { name: 'origin/other', remote: true, remoteName: 'origin', ahead: 0, behind: 0, date: 0 };
        await branches['deleteRemoteBranch'](branch);
        assert.deepStrictEqual(remoteBranches(), ['main', 'mine', 'other']);
        await branches['deleteRemoteBranch'](branch);
        assert.deepStrictEqual(remoteBranches(), ['main', 'mine']);
      } finally {
        (vscode.window as { showWarningMessage: unknown }).showWarningMessage = showWarningMessage;
        branches.dispose();
      }
    });

    test('Push… opens the window', async function () {
      if (Number(vscode.version.split('.')[1]) < 113) {
        this.skip(); // Quick Pick
      }
      const tabs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((tab) => tab.input instanceof vscode.TabInputCustom && tab.input.uri.path.includes('/push-'));
      await vscode.commands.executeCommand('unintellij.push');
      assert.deepStrictEqual(tabs().map((tab) => tab.label), ['Push Commits to origin/mine']);
      await vscode.window.tabGroups.close(tabs());
      await eventually('the window is closed', () => tabs().length === 0);
    });
  });

  suite('Compare Branches', () => {
    const service = () => api.vcs.service;
    const MANY = 205;
    const diffs = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((tab) => tab.input instanceof vscode.TabInputTextDiff && tab.label === 'a.txt (narrow ↔ wide)');
    let tab: CompareTab;
    let posted: ToComparePage[];
    const lists = () => tab['state']!.sides.map(({ branch, commits, total }) => [branch, commits.length, total, commits[0]?.subject]);

    suiteSetup(async () => {
      git('checkout', '-f', '-b', 'wide', 'main');
      for (let i = 1; i < MANY; i++) {
        git('commit', '--allow-empty', '-m', `Wide ${i}`);
      }
      writeFileSync(file('wide.txt'), '1\n');
      writeFileSync(file('a.txt'), 'wide\n');
      git('add', 'wide.txt', 'a.txt');
      git('commit', '-m', 'Wide files');
      git('checkout', '-b', 'narrow', 'main');
      writeFileSync(file('narrow.txt'), 'something else\n');
      git('add', 'narrow.txt');
      git('commit', '-m', 'Narrow');
      await service().repository!.status();
      const branches = [{ name: 'wide', ref: 'wide' }, { name: 'narrow', ref: 'refs/heads/narrow' }] as const;
      const { extensionUri } = vscode.extensions.getExtension(EXTENSION_ID)!;
      tab = new CompareTab(service(), extensionUri, service().repository!.rootUri, branches, (error) => assert.fail(String(error)));
      posted = [];
      const post = tab['post'].bind(tab);
      tab['post'] = (message) => {
        posted.push(message);
        post(message);
      };
      await eventually('the page is shown', () => tab['state'] !== undefined);
    });

    suiteTeardown(async () => {
      tab.dispose();
      git('checkout', '-f', 'main');
      git('branch', '-D', 'wide', 'narrow');
      await service().repository!.status();
    });

    test('shows both directions, tells how many commits there are, and loads the rest', async () => {
      assert.deepStrictEqual(lists(), [['wide', 200, MANY, 'Wide files'], ['narrow', 1, 1, 'Narrow']]);
      await tab['receive']({ type: 'more', side: 0 });
      assert.deepStrictEqual(lists()[0], ['wide', MANY, MANY, 'Wide files']);
      assert.strictEqual(new Set(tab['state']!.sides[0].commits.map((c) => c.hash)).size, MANY);
    });

    test('shows the files of a commit, and those of the total difference, from the current branch to the other', async () => {
      const files = async (hash?: string) => {
        posted.length = 0;
        await tab['receive']({ type: 'select', hash });
        const details = posted.find((m) => m.type === 'details' && m.hash === hash);
        return details?.type === 'details' ? details.files.map((f) => `${f.status} ${f.path}`) : undefined;
      };
      assert.deepStrictEqual(await files(tab['state']!.sides[0].commits[0].hash), ['M a.txt', 'A wide.txt']);
      assert.deepStrictEqual(await files(), ['M a.txt', 'D narrow.txt', 'A wide.txt']);
    });

    test('a diff names the branches, and leaves the comparison open', async () => {
      tab.reveal();
      await eventually('the comparison is in front', () => tab['panel'].active);
      await tab['receive']({ type: 'openDiff', file: { status: 'M', path: 'a.txt' } });
      await eventually('the diff is open', () => diffs().length === 1);
      const comparison = vscode.window.tabGroups.all.find((g) => g.tabs.some(({ label }) => label === "Compare 'wide' with 'narrow'"));
      assert.strictEqual(diffs()[0].group.viewColumn, comparison?.viewColumn, 'a tab next to the comparison');
      await vscode.window.tabGroups.close(diffs());
      await eventually('the comparison is in front again', () => tab['panel'].active);
    });

    test('follows a branch that moves', async () => {
      git('commit', '--allow-empty', '-m', 'Narrow again');
      await service().repository!.status();
      await eventually('the new commit is listed', () => lists()[1][3] === 'Narrow again');
    });
  });

  suite('menus', () => {
    const windows = () => api.searchEverywhere['windows']!['windows'];
    const menu = { title: 'Menu', placeholder: 'Search', groups: [{ items: [{ label: 'One', run: () => 1 }] }], entry: 'unintellij.branch.name' };
    const pages = () => vscode.window.tabGroups.all.flatMap((group) => group.tabs).filter(({ input }) => (input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputText) && input.uri.scheme.startsWith('unintellij-search'));
    /** Opens the menu and waits for its page. The first one of a window opens twice, to learn the height: closed in between, it would come back. */
    const openMenu = async (target = windows()) => {
      const { started } = target;
      let isStarted = false;
      target.started = () => {
        isStarted = true;
        started.call(target);
      };
      try {
        const choice = chooseInMenu(target, menu);
        await eventually('the menu is open and placed', () => isStarted && pages().length === 1);
        return { choice };
      } finally {
        delete (target as unknown as { started?: unknown }).started;
      }
    };

    test('a menu closed without a choice gives the editor back, and leaves no window behind', async function () {
      if (!isSupported()) {
        this.skip();
      }
      await vscode.window.showTextDocument(vscode.Uri.file(file('a.txt')));
      const { choice } = await openMenu();
      await vscode.window.tabGroups.close(pages());
      assert.strictEqual(await choice, undefined);
      assert.strictEqual(pages().length, 0);
      assert.strictEqual(vscode.window.activeTextEditor?.document.fileName, vscode.Uri.file(file('a.txt')).fsPath);
    });

    test('a menu closed gives its answer even if VS Code never tells that it was open', async function () {
      if (!isSupported()) {
        this.skip();
      }
      const target = windows();
      const { open } = target;
      target.open = async (...args) => {
        await open.apply(target, args);
        await new Promise(() => undefined);
      };
      try {
        const { choice } = await openMenu(target);
        await vscode.window.tabGroups.close(pages());
        assert.strictEqual(await choice, undefined);
      } finally {
        delete (target as unknown as { open?: unknown }).open;
      }
    });

    test('a Quick Pick takes the place of a menu that does not open', async () => {
      const target = windows();
      target.open = () => Promise.reject(new Error('no such command'));
      try {
        const choice = chooseInMenu(target, menu);
        let item: Awaited<typeof choice>;
        void choice.then((chosen) => (item = chosen));
        await eventually('the item is chosen', async () => {
          await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
          return item !== undefined;
        });
        assert.strictEqual(item!.label, 'One');
      } finally {
        delete (target as unknown as { open?: unknown }).open;
        target['failures'] = 0;
      }
    });
  });

  suite('change popup', () => {
    const run = (action: string, line?: number) => vscode.commands.executeCommand(`unintellij.change.${action}`, line);
    const before = 'one\ntwo\nthree\nfour\nfive\nsix\nseven';
    const open = async (content: string) => {
      const editor = await vscode.window.showTextDocument(vscode.Uri.file(file('popup.txt')));
      await editor.edit((edit) => edit.replace(new vscode.Range(0, 0, editor.document.lineCount, 0), content));
      return editor;
    };

    suiteSetup(async () => {
      writeFileSync(file('popup.txt'), before);
      git('add', 'popup.txt');
      git('commit', '-q', '-m', 'Popup');
      await api.vcs.service.repository!.status();
    });

    suiteTeardown(async () => {
      await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
      git('reset', '-q', '--hard', 'HEAD~1');
    });

    test('Rollback gives back the original lines of a block, whatever the change', async () => {
      for (const [content, line] of [
        ['one\nTWO\nthree\nfour\nfive\nsix\nseven', 1], // modified
        ['one\ntwo\nnew\nthree\nfour\nfive\nsix\nseven', 2], // added
        ['new\none\ntwo\nthree\nfour\nfive\nsix\nseven', 0], // added at the top
        ['one\ntwo\nthree\nfour\nfive\nsix\nseven\nnew', 7], // added at the end
        ['one\nfour\nfive\nsix\nseven', 0], // removed
        ['three\nfour\nfive\nsix\nseven', 0], // removed at the top
        ['one\ntwo\nthree\nfour', 3], // removed at the end
      ] as const) {
        const editor = await open(content);
        await run('rollback', line);
        assert.strictEqual(editor.document.getText().replace(/\r/g, ''), before, content);
      }
    });

    test('Rollback leaves the other blocks; Next and Previous stop at the ends', async () => {
      const editor = await open('ONE\ntwo\nthree\nFOUR\nfive\nsix\nSEVEN');
      const at = () => editor.selection.active.line;
      editor.selection = new vscode.Selection(1, 0, 1, 0);
      await run('next');
      assert.strictEqual(at(), 3);
      await run('next', 3);
      assert.strictEqual(at(), 6);
      await run('next');
      assert.strictEqual(at(), 6);
      await run('previous');
      assert.strictEqual(at(), 3);
      await run('previous', 0);
      assert.strictEqual(at(), 3);
      await run('rollback', 3);
      assert.strictEqual(editor.document.getText().replace(/\r/g, ''), 'ONE\ntwo\nthree\nfour\nfive\nsix\nSEVEN');
    });

    test('opens at once although another extension is slow to answer, and closes with Escape', async () => {
      const slow = vscode.languages.registerHoverProvider({ scheme: 'file' }, { provideHover: () => new Promise((resolve) => setTimeout(() => resolve(undefined), 5000)) });
      const popup = api.vcs.changePopup;
      try {
        const editor = await open('one\nTWO\nthree\nFOUR\nfive\nsix\nseven');
        const start = Date.now();
        await run('next', 1);
        assert.ok(Date.now() - start < 2000);
        assert.strictEqual(popup['shown']?.line, 3);
        assert.strictEqual(editor.selection.active.line, 3);
        assert.ok(popup['shown'].parts.length > 5);
        assert.deepStrictEqual(popup['shown'].targets.map((x) => x.action).filter(Boolean), ['previous', 'rollback', 'showDiff', 'copyOriginal']);
        await run('close');
        assert.strictEqual(popup['shown'], undefined);
      } finally {
        slow.dispose();
      }
    });

    test("takes the place of VS Code's inline diff, on the same block", async () => {
      const editor = await open('one\nTWO\nthree\nfour\nfive\nSIX\nseven');
      // Until VS Code has computed the changes, its command does nothing.
      await eventually('the popup on the block of the inline diff, not on the closest to the caret', async () => {
        // After the last change, VS Code starts again from the first one.
        editor.selection = new vscode.Selection(6, 0, 6, 0);
        await new Promise((resolve) => setTimeout(resolve, 100));
        await vscode.commands.executeCommand('editor.action.dirtydiff.next');
        await new Promise((resolve) => setTimeout(resolve, 500));
        return api.vcs.changePopup['shown']?.line === 1;
      });
      await eventually('the inline diff closed', () => vscode.window.visibleTextEditors.every((e) => e.viewColumn !== undefined));
    });
  });

  suite('conflicts', () => {
    const service = () => api.vcs.service;
    /** Runs a git command that is expected to stop on conflicts. */
    const stopping = (...args: string[]) => {
      try {
        git(...args);
      } catch {
        // exit code 1: the operation stopped on conflicts
      }
    };
    const commitFile = (name: string, content: string, message: string) => {
      writeFileSync(file(name), content);
      git('add', name);
      git('commit', '-m', message);
    };
    const conflictNames = () => service().conflicts().map((c) => c.path.split(/[\\/]/).pop()).sort();
    const stoppedOn = (kind: string | undefined, names: string[]) =>
      eventually(`${kind ?? 'no operation'} with conflicts in ${names.join(', ') || 'nothing'}`, async () => {
        await service().repository!.status();
        await service().refreshOperation();
        return service().operation === kind && conflictNames().join() === names.join();
      });

    suiteSetup(() => {
      git('checkout', '-f', 'main');
      git('branch', '-f', 'base');
    });

    teardown(() => {
      for (const abort of [['cherry-pick', '--abort'], ['rebase', '--abort'], ['merge', '--abort'], ['revert', '--abort']]) {
        try {
          git(...abort);
        } catch {
          // none under way
        }
      }
      git('checkout', '-f', 'main');
      git('reset', '--hard', 'base');
    });

    test('a cherry-pick that conflicts is detected, resolved with a side and continued', async () => {
      git('checkout', '-b', 'pick', 'base');
      commitFile('a.txt', 'from pick\n', 'Change a on pick');
      git('checkout', 'main');
      commitFile('a.txt', 'from main\n', 'Change a on main');
      stopping('cherry-pick', 'pick');
      await stoppedOn('cherry-pick', ['a.txt']);

      const shown = state();
      assert.strictEqual(service().operation, 'cherry-pick');
      assert.deepStrictEqual(names(shown.conflicts), ['a.txt']);
      assert.ok(shown.lists.every((l) => l.files.every((f) => f.name !== 'a.txt')), 'a conflicted file is not in a changelist');

      await service().acceptSide('theirs', [file('a.txt')]);
      assert.strictEqual(readFileSync(file('a.txt'), 'utf8'), 'from pick\n');
      assert.deepStrictEqual(conflictNames(), []);
      assert.strictEqual(service().operation, 'cherry-pick', 'still to be continued');

      await service().runOperation('continue');
      assert.strictEqual(service().operation, undefined);
      assert.strictEqual(git('log', '-1', '--format=%s').trim(), 'Change a on pick');
      assert.strictEqual(git('status', '--porcelain').trim(), '');
    });

    test('a rebase stopping on each commit is continued step by step', async () => {
      git('checkout', '-b', 'topic', 'base');
      commitFile('a.txt', 'topic a\n', 'Topic a');
      commitFile('b.txt', 'topic b\n', 'Topic b');
      git('checkout', 'main');
      commitFile('a.txt', 'main a\n', 'Main a');
      commitFile('b.txt', 'main b\n', 'Main b');
      git('checkout', 'topic');
      stopping('rebase', 'main');
      await stoppedOn('rebase', ['a.txt']);

      // During a rebase "theirs" is the commit being replayed: taking it keeps the topic's work.
      await service().acceptSide('theirs', [file('a.txt')]);
      assert.strictEqual(readFileSync(file('a.txt'), 'utf8'), 'topic a\n');
      await assert.rejects(service().runOperation('continue'), Error);
      await stoppedOn('rebase', ['b.txt']);

      await service().acceptSide('theirs', [file('b.txt')]);
      await service().runOperation('continue');
      assert.strictEqual(service().operation, undefined);
      assert.strictEqual(git('log', '-1', '--format=%s').trim(), 'Topic b');
    });

    test('a rebase that stops warns once, and the merge tool has the branch rebased onto on the left', async function () {
      if (!isSupported()) {
        this.skip();
      }
      git('checkout', '-b', 'both-add', 'base');
      commitFile('added.txt', 'same\ntopic\n', 'Add on the topic');
      git('checkout', 'main');
      commitFile('added.txt', 'same\nmain\n', 'Add on main');
      git('checkout', 'both-add');
      const { showWarningMessage } = vscode.window;
      const warnings: string[] = [];
      vscode.window.showWarningMessage = ((message: string) => {
        warnings.push(message);
        return Promise.resolve(undefined);
      }) as typeof showWarningMessage;
      const tool = new MergeWindow(service(), api.searchEverywhere['windows']!['windows']);
      try {
        stopping('rebase', 'main');
        await stoppedOn('rebase', ['added.txt']);
        await eventually('a warning', () => warnings.length > 0);
        const outcome = tool.merge(file('added.txt'));
        await eventually('the merge tool open', () => tool['current']?.['page']?.['ready'] === true);
        const { base, yours, theirs } = tool['current']!['versions'];
        assert.deepStrictEqual([base, yours, theirs], [undefined, ['same', 'main', ''], ['same', 'topic', '']]);
        await tool['current']!['receive']({ type: 'resolve', resolution: { text: 'same\nmain\ntopic\n' }, overwrite: false });
        assert.strictEqual(await outcome, 'resolved');
      } finally {
        tool.dispose();
        vscode.window.showWarningMessage = showWarningMessage;
      }
      assert.deepStrictEqual(warnings, ['Rebase stopped on conflicts in 1 file']);
      await service().runOperation('continue');
      assert.strictEqual(service().operation, undefined);
      assert.strictEqual(git('show', 'HEAD:added.txt'), 'same\nmain\ntopic\n');
      assert.strictEqual(git('log', '-1', '--format=%s').trim(), 'Add on the topic');
      assert.strictEqual(git('status', '--porcelain').trim(), '');
    });

    test('aborting a rebase gives the branch back as it was', async () => {
      git('checkout', '-b', 'abort-me', 'base');
      commitFile('a.txt', 'mine\n', 'Mine');
      const before = git('rev-parse', 'HEAD').trim();
      git('checkout', 'main');
      commitFile('a.txt', 'theirs\n', 'Theirs');
      git('checkout', 'abort-me');
      stopping('rebase', 'main');
      await stoppedOn('rebase', ['a.txt']);
      assert.strictEqual(service().rebasedBranch, 'abort-me', 'HEAD is detached meanwhile: the widget names the branch');
      await service().runOperation('abort');
      assert.strictEqual(service().operation, undefined);
      assert.strictEqual(git('rev-parse', 'HEAD').trim(), before);
      assert.deepStrictEqual(conflictNames(), []);
    });

    test('a merge with a file deleted on one side: taking the deletion removes the file', async () => {
      git('checkout', '-b', 'deleter', 'base');
      git('rm', 'b.txt');
      git('commit', '-m', 'Delete b');
      git('checkout', 'main');
      commitFile('b.txt', 'b edited on main\n', 'Edit b');
      stopping('merge', 'deleter');
      await stoppedOn('merge', ['b.txt']);
      assert.deepStrictEqual(
        service().conflicts().map((c) => c.status),
        [15], // deleted by them
      );

      await service().acceptSide('theirs', [file('b.txt')]);
      assert.deepStrictEqual(conflictNames(), []);
      assert.ok(!existsSync(file('b.txt')));
      await service().runOperation('continue');
      assert.strictEqual(service().operation, undefined);
      assert.strictEqual(git('rev-list', '--parents', '-1', 'HEAD').trim().split(' ').length, 3, 'a merge commit');
    });

    test('a merge conflict taking "yours" keeps the current content', async () => {
      git('checkout', '-b', 'other', 'base');
      commitFile('a.txt', 'other\n', 'Other');
      git('checkout', 'main');
      commitFile('a.txt', 'main\n', 'Main');
      stopping('merge', 'other');
      await stoppedOn('merge', ['a.txt']);
      await service().acceptSide('yours', [file('a.txt')]);
      assert.strictEqual(readFileSync(file('a.txt'), 'utf8'), 'main\n');
      await service().runOperation('continue');
      assert.strictEqual(service().operation, undefined);
    });

    /** Both sides change the second line of a file with CRLF, and without a last line end. */
    const conflictOn = async (name: string) => {
      git('config', 'core.autocrlf', 'false'); // whatever the computer's own setting
      commitFile(name, 'one\r\ntwo\r\nthree', 'Add');
      git('checkout', '-B', 'merged');
      commitFile(name, 'one\r\ntheirs\r\nthree', 'Theirs');
      git('checkout', 'main');
      commitFile(name, 'one\r\nyours\r\nthree', 'Yours');
      stopping('merge', 'merged');
      await stoppedOn('merge', [name]);
    };

    test('the merge tool writes its result with the line ends of the file, and stages this file only', async function () {
      if (!isSupported()) {
        this.skip();
      }
      // A name that Git could take for a pattern, which `a.txt` matches.
      await conflictOn('[a].txt');
      writeFileSync(file('a.txt'), 'not to be staged\n');
      const tool = new MergeWindow(service(), api.searchEverywhere['windows']!['windows']);
      try {
        const outcome = tool.merge(file('[a].txt'));
        const merging = () => tool['current'];
        await eventually('the merge tool open', () => merging()?.['page']?.['ready'] === true);
        const versions = merging()!['versions'];
        assert.deepStrictEqual([versions.base, versions.yours, versions.theirs], [['one', 'two', 'three'], ['one', 'yours', 'three'], ['one', 'theirs', 'three']]);
        await merging()!['receive']({ type: 'resolve', resolution: { text: 'one\nyours\ntheirs\nthree' }, overwrite: false });
        assert.strictEqual(await outcome, 'resolved');
      } finally {
        tool.dispose();
      }
      assert.strictEqual(readFileSync(file('[a].txt'), 'utf8'), 'one\r\nyours\r\ntheirs\r\nthree');
      assert.deepStrictEqual(conflictNames(), []);
      assert.strictEqual(git('diff', '--cached', '--name-only').trim(), '[a].txt');
    });

    test('the merge tool writes nothing over a file changed meanwhile, nor once the conflict is gone', async function () {
      if (!isSupported()) {
        this.skip();
      }
      await conflictOn('c.txt');
      const tool = new MergeWindow(service(), api.searchEverywhere['windows']!['windows']);
      try {
        const outcome = tool.merge(file('c.txt'));
        await eventually('the merge tool open', () => tool['current']?.['page']?.['ready'] === true);
        const merging = tool['current']!;
        writeFileSync(file('c.txt'), 'by another program\n');
        await merging['receive']({ type: 'resolve', resolution: { text: 'result' }, overwrite: false });
        await merging['receive']({ type: 'resolve', resolution: { side: 'yours' }, overwrite: false });
        assert.strictEqual(readFileSync(file('c.txt'), 'utf8'), 'by another program\n');
        assert.deepStrictEqual(conflictNames(), ['c.txt']);
        git('merge', '--abort');
        await merging['receive']({ type: 'resolve', resolution: { text: 'result' }, overwrite: true });
        assert.strictEqual(readFileSync(file('c.txt'), 'utf8'), 'one\r\nyours\r\nthree');
        await merging['receive']({ type: 'cancel' });
        assert.strictEqual(await outcome, 'cancelled');
      } finally {
        tool.dispose();
      }
    });

    test('a file in conflict that was worked on by hand is told from what Git wrote', async () => {
      await conflictOn('c.txt');
      const stages = (await service().conflictStages(file('c.txt')))!;
      const written = (await service().conflictFiles(stages)).map((content) => withoutLabels(content.toString()));
      assert.ok(written.includes(withoutLabels(readFileSync(file('c.txt'), 'utf8'))));
      assert.ok(!written.includes(withoutLabels(readFileSync(file('c.txt'), 'utf8').replace('yours', 'mine'))));
    });

    test('the Conflicts window goes on after conflicts resolved in a terminal, and closes once the rebase is over', async () => {
      const tabs = () => vscode.window.tabGroups.all.flatMap((group) => group.tabs).filter(({ input }) => input instanceof vscode.TabInputWebview && input.viewType.endsWith('unintellij.conflicts'));
      const conflicting = async (name: string) => {
        git('checkout', '-b', name, 'base');
        commitFile('a.txt', `${name}\n`, `Change on ${name}`);
        git('checkout', 'main');
        commitFile('a.txt', `main for ${name}\n`, 'Change on main');
        git('checkout', name);
        stopping('rebase', 'main');
        await stoppedOn('rebase', ['a.txt']);
        await vscode.commands.executeCommand('unintellij.git.resolveConflicts');
        await eventually('Conflicts open', () => tabs().length === 1);
      };
      await conflicting('continued');
      git('checkout', '--theirs', 'a.txt');
      git('add', 'a.txt');
      await vscode.commands.executeCommand('unintellij.git.continueOperation');
      assert.strictEqual(service().operation, undefined);
      assert.strictEqual(git('log', '-1', '--format=%s').trim(), 'Change on continued');
      await eventually('Conflicts closed', () => tabs().length === 0);

      await conflicting('aborted');
      await service().runOperation('abort');
      await eventually('Conflicts closed', () => tabs().length === 0);
    });

    test('the view that Git opens after a merge is the Commit tool window', async () => {
      const view = () => api.vcs.commitView['view'];
      await vscode.commands.executeCommand('workbench.view.explorer');
      await eventually('Commit out of sight', () => !view()?.visible);
      await vscode.commands.executeCommand('workbench.scm.focus'); // VS Code's own view, over a hidden one
      await vscode.commands.executeCommand('unintellij.commit.toggleVisibility');
      await eventually('Commit hidden', () => !view()?.visible);
      await vscode.commands.executeCommand('workbench.view.scm');
      await eventually('Commit shown', () => view()?.visible === true);
    });

    test('nothing is reported when no operation is under way', async () => {
      await stoppedOn(undefined, []);
      assert.strictEqual(service().operation, undefined);
      assert.deepStrictEqual(state().conflicts, []);
    });
  });
});
