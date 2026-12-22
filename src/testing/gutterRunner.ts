import { existsSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { INTEGRATIONS } from '../integrations';
import { findPackageScripts, startConfiguration } from '../run/configurations';
import { startLaunchFile } from '../run/launchFile';
import { parseLaunch } from '../run/eclipseLaunch';
import { mavenExecution } from '../run/shell';
import { DEBUG_PORT } from '../run/javaLaunchLogic';
import { startJavaApp } from '../run/javaRunner';
import { detectJsRunner, itemAtLine, javaRunnables, jsTestCommand, jsTests, mavenTestArgs, packageScripts, Runnable } from './discovery';
import { t } from '../i18n/i18n';

/** What a gutter item runs. */
type Action =
  | { kind: 'script'; packageJson: vscode.Uri; script: string }
  | { kind: 'javaTest'; file: vscode.Uri; className: string; method?: string }
  | { kind: 'javaMain'; file: vscode.Uri; className: string }
  | { kind: 'jsTest'; file: vscode.Uri; names?: string[] }
  | { kind: 'eclipse'; file: vscode.Uri };

const JS_TEST_FILE = /\.(spec|test)\.[cm]?[jt]sx?$/;

/** Nearest ancestor directory of `file` containing `marker`, up to the workspace folder. */
function findUp(file: vscode.Uri, marker: string): string | undefined {
  const root = vscode.workspace.getWorkspaceFolder(file)?.uri.fsPath ?? path.parse(file.fsPath).root;
  for (let dir = path.dirname(file.fsPath); dir.startsWith(root); dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, marker))) {
      return dir;
    }
    if (dir === path.dirname(dir)) {
      break;
    }
  }
  return undefined;
}

/**
 * Runs a shell command (or a prepared execution) as a task in the Run panel; resolves with its exit code.
 * With a problem matcher it stays in the background: the errors go to Problems.
 */
export function runTask(name: string, cwd: string, command: string | vscode.ShellExecution, folder: vscode.WorkspaceFolder | undefined, matcher?: string): Promise<number | undefined> {
  const execution = typeof command === 'string' ? new vscode.ShellExecution(command, { cwd }) : command;
  const definition = { type: 'unintellij-run', command: typeof command === 'string' ? command : name };
  const task = new vscode.Task(definition, folder ?? vscode.TaskScope.Workspace, name, t('UnIntelliJ'), execution, matcher);
  task.presentationOptions = { reveal: matcher ? vscode.TaskRevealKind.Never : vscode.TaskRevealKind.Always, panel: vscode.TaskPanelKind.Dedicated, clear: true };
  return new Promise((resolve, reject) => {
    vscode.tasks.executeTask(task).then((execution) => {
      const listener = vscode.tasks.onDidEndTaskProcess((e) => {
        if (e.execution === execution) {
          listener.dispose();
          resolve(e.exitCode);
        }
      });
    }, reject);
  });
}

/**
 * IntelliJ's green ▶ in the gutter, through VS Code's Testing API (the only way to get a clickable
 * icon left of a line, with Run / Debug and ✓ / ✗ after a run): package.json scripts, Java tests and
 * main classes, TypeScript/JavaScript tests.
 */
export class GutterRunner implements vscode.Disposable {
  private readonly controller = vscode.tests.createTestController('unintellij.gutter', 'UnIntelliJ');
  private readonly actions = new WeakMap<vscode.TestItem, Action>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly disposables: vscode.Disposable[] = [this.controller];

  constructor(private readonly log: vscode.LogOutputChannel) {
    this.controller.createRunProfile(t('Run'), vscode.TestRunProfileKind.Run, (request, token) => this.run(request, token, false), true);
    this.controller.createRunProfile(t('Debug'), vscode.TestRunProfileKind.Debug, (request, token) => this.run(request, token, true), true);
    this.disposables.push(
      vscode.workspace.onDidOpenTextDocument((d) => this.schedule(d, 0)),
      vscode.workspace.onDidChangeTextDocument((e) => this.schedule(e.document, 500)),
      vscode.workspace.onDidCloseTextDocument((d) => this.controller.items.delete(d.uri.toString())),
    );
    vscode.workspace.textDocuments.forEach((d) => this.schedule(d, 0));
    this.disposables.push(
      vscode.commands.registerCommand('unintellij.runContext', () => this.runContext(false)),
      vscode.commands.registerCommand('unintellij.debugContext', () => this.runContext(true)),
    );
  }

  /**
   * IntelliJ's Run / Debug context configuration (Ctrl+Shift+F10 / Ctrl+Shift+F9): the test at the
   * caret (else its class or file), else the file's main class, package.json script or launch
   * configuration; elsewhere the selected run configuration. Java tests go through Test Runner for
   * Java when it is installed, like its own ▶.
   */
  private async runContext(debug: boolean): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    const fallback = () => vscode.commands.executeCommand(debug ? 'unintellij.debug' : 'unintellij.run');
    if (!editor || editor.document.uri.scheme !== 'file') {
      await fallback();
      return;
    }
    const document = editor.document;
    const isJava = document.languageId === 'java' || document.uri.fsPath.endsWith('.java');
    if (isJava && vscode.extensions.getExtension(INTEGRATIONS.javaTest.extensionId) && (javaRunnables(document.getText())?.tests.length ?? 0) > 0) {
      await vscode.commands.executeCommand(debug ? 'testing.debugAtCursor' : 'testing.runAtCursor');
      return;
    }
    this.discover(document);
    const root = this.controller.items.get(document.uri.toString());
    const items: vscode.TestItem[] = [];
    const collect = (item: vscode.TestItem) => {
      items.push(item);
      item.children.forEach(collect);
    };
    root?.children.forEach(collect);
    const index = itemAtLine(
      items.map((i) => i.range?.start.line ?? 0),
      editor.selection.active.line,
    );
    if (index === undefined) {
      await fallback();
      return;
    }
    const source = new vscode.CancellationTokenSource();
    try {
      await this.run(new vscode.TestRunRequest([items[index]]), source.token, debug);
    } finally {
      source.dispose();
    }
  }

  private schedule(document: vscode.TextDocument, delay: number): void {
    if (document.uri.scheme !== 'file') {
      return;
    }
    const key = document.uri.toString();
    clearTimeout(this.timers.get(key));
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key);
        this.discover(document);
      }, delay),
    );
  }

  private item(id: string, label: string, uri: vscode.Uri, line: number, action: Action): vscode.TestItem {
    const item = this.controller.createTestItem(id, label, uri);
    item.range = new vscode.Range(line, 0, line, 0);
    this.actions.set(item, action);
    return item;
  }

  private discover(document: vscode.TextDocument): void {
    const uri = document.uri;
    const id = uri.toString();
    const base = path.basename(uri.fsPath);
    const text = document.getText();
    const children: vscode.TestItem[] = [];
    if (base === 'package.json') {
      for (const script of packageScripts(text)) {
        children.push(this.item(`${id}#script:${script.name}`, script.name, uri, script.line, { kind: 'script', packageJson: uri, script: script.name }));
      }
    } else if (document.languageId === 'java' || base.endsWith('.java')) {
      const java = javaRunnables(text);
      // Test Runner for Java draws its own ▶ on tests: avoid two icons on the same line.
      const javaTestExtension = vscode.extensions.getExtension(INTEGRATIONS.javaTest.extensionId) !== undefined;
      if (java && java.tests.length > 0 && !javaTestExtension) {
        const cls = this.item(`${id}#class`, java.className.split('.').pop()!, uri, java.classLine, { kind: 'javaTest', file: uri, className: java.className });
        for (const test of java.tests) {
          cls.children.add(this.item(`${id}#test:${test.name}`, test.name, uri, test.line, { kind: 'javaTest', file: uri, className: java.className, method: test.name }));
        }
        children.push(cls);
      }
      if (java?.mainLine !== undefined) {
        children.push(this.item(`${id}#main`, `${java.className.split('.').pop()}.main()`, uri, java.mainLine, { kind: 'javaMain', file: uri, className: java.className }));
      }
    } else if (base.endsWith('.launch')) {
      // Eclipse launch configuration: ▶ on <launchConfiguration>, runs it like the Run widget.
      const at = text.indexOf('<launchConfiguration');
      try {
        if (at >= 0) {
          const launch = parseLaunch(base.slice(0, -'.launch'.length), text);
          children.push(this.item(`${id}#eclipse`, launch.name, uri, document.positionAt(at).line, { kind: 'eclipse', file: uri }));
        }
      } catch {
        // Not a launch configuration (or being edited): no ▶.
      }
    } else if (JS_TEST_FILE.test(base)) {
      const add = (nodes: Runnable[], parent: vscode.TestItemCollection) => {
        for (const node of nodes) {
          const child = this.item(`${id}#js:${node.id}`, node.label, uri, node.line, { kind: 'jsTest', file: uri, names: node.path });
          add(node.children, child.children);
          parent.add(child);
        }
      };
      const file = this.controller.createTestItem(`${id}#file`, base, uri);
      add(jsTests(text), file.children);
      if (file.children.size > 0) {
        this.actions.set(file, { kind: 'jsTest', file: uri });
        file.children.forEach((c) => children.push(c));
      }
    }
    if (children.length === 0) {
      this.controller.items.delete(id);
      return;
    }
    const root = this.controller.items.get(id) ?? this.controller.createTestItem(id, vscode.workspace.asRelativePath(uri), uri);
    root.children.replace(children);
    this.controller.items.add(root);
  }

  private async run(request: vscode.TestRunRequest, token: vscode.CancellationToken, debug: boolean): Promise<void> {
    const run = this.controller.createTestRun(request);
    const queue: vscode.TestItem[] = [];
    if (request.include) {
      queue.push(...request.include);
    } else {
      this.controller.items.forEach((i) => i.children.forEach((c) => queue.push(c)));
    }
    for (const item of queue) {
      if (token.isCancellationRequested) {
        break;
      }
      const action = this.actions.get(item) ?? this.actions.get([...childrenOf(item)][0]);
      if (!action) {
        continue;
      }
      try {
        await this.execute(item, action, run, debug);
      } catch (error) {
        run.errored(item, new vscode.TestMessage(String(error instanceof Error ? error.message : error)));
      }
    }
    run.end();
  }

  private async execute(item: vscode.TestItem, action: Action, run: vscode.TestRun, debug: boolean): Promise<void> {
    const folder = vscode.workspace.getWorkspaceFolder(action.kind === 'script' ? action.packageJson : action.file);
    switch (action.kind) {
      case 'script': {
        // Like IntelliJ, runs the script as a (temporary) run configuration; no pass/fail state.
        const pkg = (await findPackageScripts()).find((p) => p.packageJson.toString() === action.packageJson.toString());
        if (!pkg) {
          throw new Error(t('package.json not found in the workspace'));
        }
        await startConfiguration(
          { kind: 'npm', id: `npm:${pkg.packageJson.toString()}:${action.script}`, name: action.script, script: action.script, command: '', packageJson: pkg.packageJson, folder: pkg.folder, packageManager: pkg.packageManager },
          debug,
        );
        return;
      }
      case 'eclipse':
        await startLaunchFile(action.file, debug);
        return;
      case 'javaTest': {
        const dir = findUp(action.file, 'pom.xml');
        if (!dir) {
          throw new Error(t('No pom.xml found: install "Test Runner for Java" to run tests of other build tools.'));
        }
        if (debug) {
          void vscode.window.showInformationMessage(t('Debugging Java tests needs the "Test Runner for Java" extension; running instead.'));
        }
        const leaves = [...leavesOf(item)];
        leaves.forEach((l) => run.started(l));
        const command = mavenExecution(dir, mavenTestArgs(action.className, action.method));
        const code = await runTask(action.method ? `${action.className.split('.').pop()}.${action.method}` : action.className, dir, command, folder);
        leaves.forEach((l) => (code === 0 ? run.passed(l) : run.failed(l, new vscode.TestMessage(t('Maven exited with code {0}. See the Run panel for details.', code)))));
        return;
      }
      case 'javaMain': {
        if (vscode.extensions.getExtension(INTEGRATIONS.java.extensionId) && vscode.extensions.getExtension(INTEGRATIONS.javaDebug.extensionId)) {
          await vscode.debug.startDebugging(folder, { type: 'java', request: 'launch', name: action.className.split('.').pop()!, mainClass: action.className }, { noDebug: !debug });
          return;
        }
        // Without the extensions: UnIntelliJ's own launcher (Maven for the classpath, then java).
        const dir = findUp(action.file, 'pom.xml');
        if (dir) {
          if (debug) {
            void vscode.window.showInformationMessage(t('Debugger for Java is not installed: {0} starts with the debug port {1} open, without breakpoints in VS Code. Attach a debugger to localhost:{1}, or install Debugger for Java.', action.className.split('.').pop()!, DEBUG_PORT));
          }
          await startJavaApp({ name: action.className.split('.').pop()!, folder, module: dir, mainClass: action.className, vmArgs: [], programArgs: [], cwd: dir, env: {}, debug });
          return;
        }
        throw new Error(t('Running Java applications needs "Language Support for Java" and "Debugger for Java".'));
      }
      case 'jsTest': {
        const dir = findUp(action.file, 'package.json');
        if (!dir) {
          throw new Error(t('No package.json found for this test file.'));
        }
        const runner = detectJsRunner(JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')));
        const relative = path.relative(dir, action.file.fsPath).split(path.sep).join('/');
        const command = jsTestCommand(runner, relative, action.names);
        if (!command) {
          throw new Error(t('No test runner (Vitest, Jest or Karma) found in package.json.'));
        }
        if (debug) {
          await vscode.debug.startDebugging(folder, { type: 'node-terminal', request: 'launch', name: item.label, command, cwd: dir });
          return;
        }
        const leaves = [...leavesOf(item)];
        leaves.forEach((l) => run.started(l));
        const code = await runTask(item.label, dir, command, folder);
        this.log.info(`Gutter run '${command}' exited with ${code}`);
        leaves.forEach((l) => (code === 0 ? run.passed(l) : run.failed(l, new vscode.TestMessage(t('Exited with code {0}. See the Run panel for details.', code)))));
        return;
      }
    }
  }

  dispose(): void {
    this.timers.forEach((t) => clearTimeout(t));
    this.disposables.forEach((d) => d.dispose());
  }
}

function* childrenOf(item: vscode.TestItem): Generator<vscode.TestItem> {
  const children: vscode.TestItem[] = [];
  item.children.forEach((c) => children.push(c));
  yield* children;
}

/** The item itself if it has no children, else its leaf descendants (results go on each). */
function* leavesOf(item: vscode.TestItem): Generator<vscode.TestItem> {
  if (item.children.size === 0) {
    yield item;
    return;
  }
  for (const child of childrenOf(item)) {
    yield* leavesOf(child);
  }
  yield item;
}
