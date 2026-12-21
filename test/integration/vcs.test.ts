import * as assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { UnIntelliJApi } from '../../src/extension';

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

  suite('parts of a file', () => {
    const service = () => api.vcs.service;
    const refresh = () => service().repository!.status();
    const before = 'one\ntwo\nthree\nfour\nfive\n';
    const after = 'ONE\ntwo\nthree\nfour\nfive\nsix\n';
    const name = 'dir with space, comma/é.txt';
    let start: string;

    setup(async () => {
      start = git('rev-parse', 'HEAD').trim();
      mkdirSync(file('dir with space, comma'), { recursive: true });
      writeFileSync(file(name), before);
      git('add', '.');
      git('commit', '-m', 'Add a file');
      writeFileSync(file(name), after);
      await refresh();
      await eventually('the change', () => service().changes().length === 1);
    });

    teardown(async () => {
      git('reset', '--hard', start);
      await refresh();
    });

    test('commits the chosen parts, the file on disk is untouched', async () => {
      const [target] = service().changes().map((c) => c.path);
      const [first, last] = await service().parts(target);
      await service().commit([target], 'First part', false, { [target]: [first.key] });
      assert.strictEqual(git('show', `HEAD:${name}`), before.replace('one', 'ONE'));
      assert.strictEqual(readFileSync(file(name), 'utf8'), after);
      await refresh();
      assert.deepStrictEqual((await service().parts(target)).map((p) => p.key), [last.key], 'the other part is still a change');
      await service().commit([target], 'First part', true, { [target]: [last.key] });
      assert.strictEqual(git('show', `HEAD:${name}`), after);
    });

    test('commits nothing when a chosen part was edited since', async () => {
      const [target] = service().changes().map((c) => c.path);
      const [first] = await service().parts(target);
      const head = git('rev-parse', 'HEAD');
      writeFileSync(file(name), after.replace('ONE', 'Uno'));
      await assert.rejects(service().commit([target], 'Too late', false, { [target]: [first.key] }), /changed since/);
      assert.strictEqual(git('rev-parse', 'HEAD'), head);
    });
  });

  suite('renamed files', () => {
    let start: string;
    const refresh = () => service().repository!.status();
    const service = () => api.vcs.service;
    const committed = () => git('show', '--name-status', '-M', '--format=', 'HEAD').trim().split('\n').map((l) => l.replace(/\t/g, ' '));

    setup(async () => {
      start = git('rev-parse', 'HEAD').trim();
      writeFileSync(file('old.txt'), 'one\ntwo\nthree\nfour\n');
      git('add', 'old.txt');
      git('commit', '-m', 'Add old');
      git('mv', 'old.txt', 'new.txt');
      writeFileSync(file('a.txt'), 'edited next to a rename\n');
      await refresh();
      await eventually('the rename and the edit', () => names(state().lists[0].files).join() === 'a.txt,new.txt');
    });

    teardown(async () => {
      git('reset', '--hard', start);
      await refresh();
    });

    test('a checked rename is committed as one rename', async () => {
      await service().commit([file('new.txt')], 'Rename', false);
      assert.deepStrictEqual(committed(), ['R100 old.txt new.txt']);
      assert.strictEqual(git('status', '--porcelain').trim(), 'M a.txt');
    });

    test('an unchecked rename stays out of the commit, both sides', async () => {
      await service().commit([file('a.txt')], 'Only a', false);
      assert.deepStrictEqual(committed(), ['M a.txt']);
      assert.strictEqual(git('status', '--porcelain').trim(), 'R  old.txt -> new.txt', 'still a rename to commit');
    });

    test('a file added to Git and left out of the commit stays added', async () => {
      writeFileSync(file('added.txt'), 'added\n');
      git('add', 'added.txt');
      await refresh();
      await service().commit([file('a.txt'), file('new.txt')], 'Without added', false);
      assert.deepStrictEqual(committed(), ['M a.txt', 'R100 old.txt new.txt']);
      assert.strictEqual(git('status', '--porcelain').trim(), 'A  added.txt');
    });

    test('rolling back a rename gives the file its name back', async () => {
      await service().rollback([file('new.txt')]);
      assert.ok(existsSync(file('old.txt')) && !existsSync(file('new.txt')));
      assert.strictEqual(git('status', '--porcelain').trim(), 'M a.txt');
    });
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

  test('git operations run in the repository and refresh its state', async () => {
    await api.vcs.service.git(['checkout', '-b', 'feature/login']);
    await eventually('branch switched', () => api.vcs.service.repository?.state.HEAD?.name === 'feature/login');
    assert.strictEqual(state().branch, 'feature/login');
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

    test('nothing is reported when no operation is under way', async () => {
      await stoppedOn(undefined, []);
      assert.strictEqual(service().operation, undefined);
      assert.deepStrictEqual(state().conflicts, []);
    });
  });
});
