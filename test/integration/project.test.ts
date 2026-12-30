import * as assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import type { UnIntelliJApi } from '../../src/extension';
import type { RowGroup, ToMenuPage } from '../../src/menu/menuProtocol';
import type { ProjectNode, ProjectSnapshot } from '../../src/project/projectProtocol';
import { isSupported } from '../../src/window/modalWindows';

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

suite('Project view', function () {
  this.timeout(60000);
  let api: UnIntelliJApi;
  // A throwaway project (and Git repository) in the workspace, ignored by the UnIntelliJ repository.
  const root = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, `.tmp-repo-project-${Date.now()}`).fsPath;
  const rootId = vscode.Uri.file(root).toString();
  const file = (name: string) => join(root, name);
  const uriOf = (name: string) => vscode.Uri.file(file(name)).toString();
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  const same = (a: string | undefined, b: string) => a !== undefined && vscode.Uri.file(a).fsPath === vscode.Uri.file(b).fsPath;
  const write = (name: string, content = 'x\n') => {
    mkdirSync(join(file(name), '..'), { recursive: true });
    writeFileSync(file(name), content);
  };
  const names = (nodes: ProjectNode[] | undefined) => (nodes ?? []).map((n) => n.name);
  const snapshot = (): Promise<ProjectSnapshot> => api.project.snapshot();

  suiteSetup(async () => {
    mkdirSync(root, { recursive: true });
    git('init', '-b', 'main');
    git('config', 'user.name', 'UnIntelliJ Tests');
    git('config', 'user.email', 'tests@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    git('config', 'core.autocrlf', 'false');
    write('.gitignore', 'target/\nnode_modules/\n');
    write('pom.xml', '<project/>\n');
    write('src/main/java/com/acme/App.java', 'class App {}\n');
    write('src/test/java/com/acme/AppTest.java', 'class AppTest {}\n');
    write('src/main/resources/app.properties', 'a=b\n');
    write('docs/readme.md', '# docs\n');
    write('node_modules/lib/index.js', 'x\n');
    write('target/classes/App.class', 'x\n');
    git('add', '.');
    git('commit', '-m', 'Initial commit');

    api = await vscode.extensions.getExtension<UnIntelliJApi>(EXTENSION_ID)!.activate();
    await api.vcs.service.ready;
    assert.ok(await api.vcs.service.gitApi?.openRepository?.(vscode.Uri.file(root)), 'the Git extension should open the temporary project');
    await vscode.window.showTextDocument(vscode.Uri.file(file('src/main/java/com/acme/App.java')));
    await eventually('temporary repository active', () => same(api.vcs.service.repository?.rootUri.fsPath, root));
    await api.project.setMode('project');
  });

  suiteTeardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    } catch {
      // Windows: the Git extension may still hold files open; the folder is ignored anyway.
    }
  });

  test('Select Opened File opens the folders down to the file and lists them like IntelliJ', async () => {
    await vscode.commands.executeCommand('unintellij.project.selectOpenedFile');
    const { open, children } = await snapshot();
    for (const folder of ['', 'src', 'src/main', 'src/main/java', 'src/main/java/com', 'src/main/java/com/acme']) {
      assert.ok(open.includes(folder ? uriOf(folder) : rootId), `${folder || 'project'} is open`);
    }
    // Folders first, then files, each in alphabetical order.
    assert.deepStrictEqual(names(children[rootId]), ['docs', 'node_modules', 'src', 'target', '.gitignore', 'pom.xml']);
    assert.deepStrictEqual(names(children[uriOf('src/main/java/com/acme')]), ['App.java']);
    assert.deepStrictEqual(names(children[uriOf('src/main')]), ['java', 'resources']);
    // The project root is a module (it has a pom.xml): its icon and its path give it away; source roots too.
    const byName = (id: string, name: string) => children[id].find((n) => n.name === name)!;
    assert.strictEqual(byName(rootId, 'src').icon?.dark, 'files/folder.svg');
    assert.strictEqual(byName(uriOf('src/main'), 'java').icon?.dark, 'files/folder_sourceRoot.svg');
    assert.strictEqual(byName(uriOf('src/main'), 'resources').icon?.dark, 'files/folder_resourcesRoot.svg');
    assert.strictEqual(byName(rootId, 'node_modules').icon?.dark, 'files/folder_excludeRoot.svg');
    assert.strictEqual(byName(uriOf('src/main/java/com/acme'), 'App.java').icon?.dark, 'files/java.svg');
  });

  test('test files and their folders are marked, the project itself and its other files are not', async () => {
    await vscode.window.showTextDocument(vscode.Uri.file(file('src/test/java/com/acme/AppTest.java')));
    await vscode.commands.executeCommand('unintellij.project.selectOpenedFile');
    const { roots, children } = await snapshot();
    const marked = (nodes: ProjectNode[]) => names(nodes.filter((n) => n.test));
    assert.deepStrictEqual(marked(roots), []);
    assert.deepStrictEqual(marked(children[rootId]), []);
    assert.deepStrictEqual(marked(children[uriOf('src')]), ['test']);
    assert.deepStrictEqual(marked(children[uriOf('src/test/java/com/acme')]), ['AppTest.java']);
    await vscode.window.showTextDocument(vscode.Uri.file(file('src/main/java/com/acme/App.java')));
  });

  test('Collapse All, or closing a folder, stops an Expand All under way', async () => {
    // Called directly: they read the selection at once, before the view can send its own.
    const onRoot = (action: 'collapseAll' | 'expandAll'): Promise<void> => {
      api.project['selection'] = [rootId];
      return api.project[action]();
    };
    for (const stop of [() => onRoot('collapseAll'), () => api.project['onMessage']({ type: 'expand', id: rootId, open: false })]) {
      await onRoot('collapseAll');
      const expanding = onRoot('expandAll');
      await stop();
      await expanding;
      assert.deepStrictEqual((await snapshot()).open.filter((id) => id.startsWith(rootId)), []);
    }
  });

  test('Collapse All closes every folder under the project whatever is selected, and forgets what was open', async () => {
    const workspaceId = vscode.workspace.workspaceFolders![0].uri.toString();
    // Called directly: it reads the selection at once, before the view can send its own.
    const collapse = (...selection: string[]): Promise<void> => {
      api.project['selection'] = selection;
      return api.project['collapseAll']();
    };
    await vscode.commands.executeCommand('unintellij.project.selectOpenedFile');
    await collapse(uriOf('src/main/java/com/acme/App.java'), uriOf('docs'));
    assert.deepStrictEqual((await snapshot()).open, [workspaceId]);
    await eventually('the folder just under the project is selected', () => api.project['selection'].join() === rootId);

    await api.project['onMessage']({ type: 'expand', id: rootId, open: true });
    assert.deepStrictEqual((await snapshot()).open, [workspaceId, rootId], 'the folders inside stay closed');

    await api.project['onMessage']({ type: 'expand', id: workspaceId, open: false });
    await collapse(workspaceId);
    assert.deepStrictEqual((await snapshot()).open, [], 'a closed project stays closed');
    await api.project['onMessage']({ type: 'expand', id: workspaceId, open: true });
  });

  test('Collapse All leaves a single package open, and closes several', async () => {
    const app = uriOf('src/main/java/com/acme/App.java');
    const collapse = async (): Promise<string[]> => {
      await api.project['onMessage']({ type: 'expand', id: 'package:com.acme', open: true });
      api.project['selection'] = [app];
      await api.project['collapseAll']();
      return (await snapshot()).open;
    };
    await api.project.setMode('packages');
    try {
      assert.deepStrictEqual(await collapse(), ['package:com.acme']);
      await eventually('the file is still selected', () => api.project['selection'].join() === app);
      write('src/main/java/com/other/Other.java', 'class Other {}\n');
      await eventually('a second package', async () => (await snapshot()).roots.length === 2);
      assert.deepStrictEqual(await collapse(), []);
      await eventually('the package is selected', () => api.project['selection'].join() === 'package:com.acme');
    } finally {
      rmSync(file('src/main/java/com/other'), { recursive: true, force: true });
      await api.project.setMode('project');
    }
  });

  test('Expand All opens the folders of the selected one, but not dependencies or build output', async () => {
    await vscode.commands.executeCommand('unintellij.project.selectOpenedFile');
    // The view may still send its own selection, the file opened above, when its page is slow: then once more.
    await eventually('expandAll', async () => {
      await api.project['onMessage']({ type: 'select', ids: [rootId] });
      await vscode.commands.executeCommand('unintellij.project.expandAll');
      return (await snapshot()).open.includes(uriOf('docs'));
    });
    const { open, children } = await snapshot();
    assert.ok(open.includes(uriOf('docs')) && open.includes(uriOf('src/test/java/com/acme')));
    assert.ok(!open.includes(uriOf('node_modules')) && !open.includes(uriOf('target')), 'dependencies and build output stay closed');
    assert.deepStrictEqual(names(children[uriOf('src/test/java/com/acme')]), ['AppTest.java']);
    assert.strictEqual(children[uriOf('src/test')].find((n) => n.name === 'java')?.icon?.dark, 'files/folder_testRoot.svg');
  });

  test('Packages shows the Java packages with their files', async () => {
    await api.project.setMode('packages');
    const { roots } = await snapshot();
    assert.ok(roots.some((n) => n.name === 'com.acme' && n.kind === 'package' && n.dir), `packages: ${names(roots).join(', ')}`);
    await api.project.setMode('project');
  });

  test('Open Files lists the open editors with their folder, and says so when there are none', async () => {
    await api.project.setMode('openFiles');
    let { roots } = await snapshot();
    const app = roots.find((n) => n.name === 'App.java')!;
    assert.ok(app, 'the open editor is listed');
    assert.ok(app.description?.endsWith('src/main/java/com/acme'), app.description);
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    await eventually('no editor left', async () => (roots = (await snapshot()).roots).every((n) => n.kind === 'message'));
    assert.deepStrictEqual(names(roots), ['No open files']);
    await api.project.setMode('project');
    await vscode.window.showTextDocument(vscode.Uri.file(file('src/main/java/com/acme/App.java')));
  });

  test('a file at the root of the project has no folder to show, another one has its own', async () => {
    const folder = vscode.workspace.workspaceFolders![0].uri;
    await vscode.window.showTextDocument(vscode.Uri.joinPath(folder, 'README.md'), { preview: false });
    await api.project.setMode('openFiles');
    let descriptions = new Map<string, string | undefined>();
    await eventually('the file is listed', async () => (descriptions = new Map((await snapshot()).roots.map((n) => [n.name, n.description]))).has('README.md'));
    assert.strictEqual(descriptions.get('README.md'), undefined);
    assert.strictEqual(descriptions.get('App.java'), `${root.split(/[/\\]/).pop()}/src/main/java/com/acme`);
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
    await api.project.setMode('project');
  });

  test('Changed Files lists what Git sees as changed, and the Git colors come from the same state', async () => {
    write('docs/readme.md', '# docs changed\n');
    write('docs/new.md', 'new\n');
    write('src/main/java/com/acme/Added.java', 'class Added {}\n');
    git('add', 'src/main/java/com/acme/Added.java');
    await api.vcs.service.repository!.status();
    await eventually('changes detected', () => api.vcs.service.changes().length === 3);

    await api.project.setMode('changedFiles');
    const { roots } = await snapshot();
    assert.deepStrictEqual(names(roots), ['Added.java', 'new.md', 'readme.md']);
    await api.project.setMode('project');

    const decorations = await api.project.gitDecorations();
    assert.strictEqual(decorations.statuses[uriOf('docs/readme.md')], 'M');
    assert.strictEqual(decorations.statuses[uriOf('docs/new.md')], 'U');
    assert.strictEqual(decorations.statuses[uriOf('src/main/java/com/acme/Added.java')], 'A');
    assert.ok(decorations.ignored.includes(uriOf('target')), 'target/ is ignored');
    assert.ok(decorations.ignored.includes(uriOf('node_modules')), 'node_modules/ is ignored');
    assert.ok(!decorations.ignored.includes(uriOf('docs')));
  });

  test('an ignored file is found with its rule, and added only when forced; an unversioned one is added', async () => {
    write('src/main/java/com/target/New.java', 'class New {}\n');
    write('docs/plain.md', 'x\n');
    const uris = ['src/main/java/com/target/New.java', 'docs/plain.md', 'pom.xml'].map((name) => vscode.Uri.file(file(name)));
    const rules = await api.vcs.service.ignoreRules(uris);
    assert.strictEqual(rules.length, 1);
    assert.ok(same(rules[0].path, file('src/main/java/com/target/New.java')), rules[0].path);
    assert.ok(same(rules[0].source, file('.gitignore')), rules[0].source);
    assert.deepStrictEqual([rules[0].line, rules[0].pattern], [1, 'target/']);

    const added = () => git('diff', '--cached', '--name-only').split('\n').filter((name) => name.endsWith('New.java') || name.endsWith('plain.md'));
    await api.vcs.service.addNew(uris, false);
    assert.deepStrictEqual(added(), ['docs/plain.md']);
    await api.vcs.service.addNew([uris[0]], true);
    assert.deepStrictEqual(added(), ['docs/plain.md', 'src/main/java/com/target/New.java']);
  });

  test('Copy Path commands act on the rows of the menu', async () => {
    await snapshot();
    await vscode.commands.executeCommand('unintellij.project.copyPath', { webviewSection: 'file', ids: [uriOf('pom.xml'), uriOf('docs/readme.md')] });
    assert.strictEqual(await vscode.env.clipboard.readText(), `${vscode.Uri.file(file('pom.xml')).fsPath}\n${vscode.Uri.file(file('docs/readme.md')).fsPath}`);
    await vscode.commands.executeCommand('unintellij.project.copyRelativePath', { webviewSection: 'file', ids: [uriOf('pom.xml')] });
    assert.ok((await vscode.env.clipboard.readText()).endsWith('pom.xml'));
  });

  test('a double click still opens its file while the tree is being read again', async () => {
    await snapshot();
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    const reading = snapshot();
    await api.project['onMessage']({ type: 'open', id: uriOf('pom.xml') });
    await reading;
    assert.ok(same(vscode.window.activeTextEditor?.document.uri.fsPath, file('pom.xml')), 'pom.xml is open');
  });

  test('the workspace folder and its modules come first in Project mode', async () => {
    const { roots } = await snapshot();
    const workspace = roots[0];
    assert.ok(workspace.root && workspace.dir);
    assert.ok(workspace.description, 'the workspace folder shows its path');
    assert.strictEqual(workspace.icon?.dark, 'files/rootFolder.svg');
  });

  test('Run Tests on a folder gives the folder to the test runner of the project', async () => {
    // Stands for Vitest: writes down its arguments, and the report it is asked for.
    write('front/package.json', '{ "devDependencies": { "vitest": "*" } }\n');
    write('front/src/app/sum.spec.ts', "it('adds', () => {});\n");
    write('front/node_modules/vitest.js', "const fs = require('node:fs'); const args = process.argv.slice(2); fs.writeFileSync(args.at(-1).split('=')[1], '{}'); fs.writeFileSync('args.json', JSON.stringify(args));\n");
    write('front/node_modules/.bin/vitest', '#!/bin/sh\nexec node "$(dirname "$0")/../vitest.js" "$@"\n');
    write('front/node_modules/.bin/vitest.cmd', '@node "%~dp0\\..\\vitest.js" %*\r\n');
    chmodSync(file('front/node_modules/.bin/vitest'), 0o755);
    await vscode.commands.executeCommand('unintellij.project.expandAll');
    await eventually('folder read', async () => names((await snapshot()).children[uriOf('front/src')]).includes('app'));
    await vscode.commands.executeCommand('unintellij.project.runTests', { ids: [uriOf('front/src/app')] });
    const args = JSON.parse(readFileSync(file('front/args.json'), 'utf8')) as string[];
    assert.deepStrictEqual(args.slice(0, 3), ['run', 'src/app/', '--reporter=default']);
    rmSync(file('front'), { recursive: true, force: true });
  });

  test('mvn test shows what Maven ran, in modules beside the parent and for tests without @Test', async () => {
    const pom = (rest: string): string => `<project><groupId>g</groupId><artifactId>a</artifactId>${rest}</project>\n`;
    write('flat/parent/pom.xml', pom('<packaging>pom</packaging><modules><module>../api</module></modules>'));
    write('flat/api/pom.xml', pom(''));
    write('flat/api/src/test/java/a/FourTest.java', 'package a;\n\nclass FourTest extends Base {\n}\n');
    // A Maven that writes what the real one would.
    write(
      'flat/parent/mvn.js',
      "const fs = require('node:fs'); const args = process.argv.slice(2); fs.writeFileSync(args[args.indexOf('-l') + 1], 'Running a.FourTest\\n'); const dir = __dirname + '/../api/target/surefire-reports'; fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(dir + '/TEST-a.FourTest.xml', '<testsuite><testcase name=\"isFive\" classname=\"a.FourTest\"><failure message=\"no\">no</failure></testcase><testcase name=\"\" classname=\"a.DbTest\"><error message=\"no database\"/></testcase></testsuite>'); process.exitCode = 1;\n",
    );
    write('flat/parent/mvnw', '#!/bin/sh\nexec node "$(dirname "$0")/mvn.js" "$@"\n');
    write('flat/parent/mvnw.cmd', '@node "%~dp0mvn.js" %*\r\n');
    chmodSync(file('flat/parent/mvnw'), 0o755);
    await vscode.commands.executeCommand('unintellij.runMavenTests', { name: 'a [test]', cwd: file('flat/parent'), args: ['test'], folder: vscode.workspace.workspaceFolders![0] }, file('flat/parent/pom.xml'));

    const { name, running, notRun, tests } = api.tests.model();
    assert.deepStrictEqual([name, running, notRun], ['a [test]', false, false]);
    assert.deepStrictEqual(tests.map((x) => [x.parents.map((p) => p.label).join('/'), x.label, x.state]), [['FourTest', 'isFive', 'failed'], ['DbTest', 'DbTest', 'failed']]);
    rmSync(file('flat'), { recursive: true, force: true });
  });

  test('a failed test leads to the line that failed, highlighted until it changes', async () => {
    write('shop/package.json', '{ "devDependencies": { "vitest": "*" } }\n');
    write('shop/src/sum.spec.ts', "it('adds', () => {\n  expect(1).toBe(2);\n});\nit('works', () => {});\n");
    write(
      'shop/node_modules/vitest.js',
      "const fs = require('node:fs'); const path = require('node:path'); const name = fs.realpathSync.native(path.resolve('src/sum.spec.ts')); const report = { testResults: [{ name, assertionResults: [{ ancestorTitles: [], title: 'adds', status: 'failed', duration: 3, failureMessages: ['AssertionError: expected 1 to be 2\\n    at ' + name + ':2:13'] }, { ancestorTitles: [], title: 'works', status: 'passed', duration: 1 }] }] }; fs.writeFileSync(process.argv.at(-1).split('=')[1], JSON.stringify(report)); process.exitCode = 1;\n",
    );
    write('shop/node_modules/.bin/vitest', '#!/bin/sh\nexec node "$(dirname "$0")/../vitest.js" "$@"\n');
    write('shop/node_modules/.bin/vitest.cmd', '@node "%~dp0\\..\\vitest.js" %*\r\n');
    chmodSync(file('shop/node_modules/.bin/vitest'), 0o755);
    await vscode.commands.executeCommand('unintellij.project.expandAll');
    await eventually('folder read', async () => names((await snapshot()).children[uriOf('shop/src')]).includes('sum.spec.ts'));
    await vscode.commands.executeCommand('unintellij.project.runTests', { ids: [uriOf('shop/src')] });

    const { running, tests, selected } = api.tests.model();
    assert.strictEqual(running, false);
    assert.deepStrictEqual(tests.map((x) => [x.parents.map((p) => p.label).join('/'), x.label, x.state]), [['sum.spec.ts', 'adds', 'failed'], ['sum.spec.ts', 'works', 'passed']]);
    const spec = vscode.Uri.file(file('shop/src/sum.spec.ts'));
    await api.tests.open(selected!);
    const editor = vscode.window.activeTextEditor!;
    assert.strictEqual(editor.document.uri.toString(), spec.toString());
    assert.deepStrictEqual([editor.selection.active.line, editor.selection.active.character], [1, 2]);
    assert.deepStrictEqual(api.tests.failedLines(spec), [1]);
    await editor.edit((edit) => edit.insert(new vscode.Position(0, 0), '// new\n'));
    assert.deepStrictEqual(api.tests.failedLines(spec), [2]);
    await editor.edit((edit) => edit.insert(new vscode.Position(2, 4), 'x'));
    assert.deepStrictEqual(api.tests.failedLines(spec), []);
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    rmSync(file('shop'), { recursive: true, force: true });
  });

  suite('project menu', () => {
    const recent = vscode.Uri.file('/projects/shop-api');
    const recents = async () => (await vscode.commands.executeCommand<{ workspaces: { folderUri?: vscode.Uri }[] }>('_workbench.getRecentlyOpened')).workspaces.filter((w) => w.folderUri?.path === recent.path).length;

    test('a project is taken out of the recent ones without closing the menu', async function () {
      if (!isSupported()) {
        this.skip();
      }
      await vscode.commands.executeCommand('_workbench.addToRecentlyOpened', { uri: recent, type: 'folder' });
      await eventually('the project is a recent one', async () => (await recents()) === 1);
      // The page, played by the test: what it is sent, and what it answers.
      const windows = api.searchEverywhere['windows']!['windows'];
      const sent: ToMenuPage[] = [];
      let tell: (message: unknown) => void = () => undefined;
      let closed: () => void = () => undefined;
      windows.open = async (_uri, _key, _size, attach) => {
        attach({
          webview: { cspSource: '', asWebviewUri: (uri: vscode.Uri) => uri, onDidReceiveMessage: (listener: typeof tell) => (tell = listener), postMessage: async (message: ToMenuPage) => sent.push(message) },
          onDidDispose: (listener: () => void) => (closed = listener),
          dispose: () => closed(),
        } as unknown as vscode.WebviewPanel);
        tell({ type: 'ready', height: 800 });
      };
      try {
        const done = vscode.commands.executeCommand('unintellij.project.switch');
        await eventually('the menu is filled', () => sent.length === 1);
        const rows = () => (sent.at(-1) as { groups: RowGroup[] }).groups.flatMap((group) => group.rows);
        const row = rows().findIndex(({ detail }) => detail === recent.fsPath);
        assert.deepStrictEqual([rows()[row].label, rows()[row].avatar?.text], ['shop-api', 'SA']);
        tell({ type: 'button', row, button: 0 });
        await eventually('the menu is updated', () => sent.length === 2);
        assert.strictEqual(sent[1].type, 'update');
        assert.ok(!rows().some(({ detail }) => detail === recent.fsPath));
        assert.strictEqual(await recents(), 0);
        tell({ type: 'close' });
        await done;
      } finally {
        delete (windows as unknown as { open?: unknown }).open;
        await vscode.commands.executeCommand('_workbench.removeFromRecentlyOpened', recent);
      }
    });
  });
});
