import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { INTEGRATIONS } from '../integrations';
import type { ProjectContext } from '../project/projectProtocol';
import type { ProjectView } from '../project/projectView';
import { findPackageScripts, startConfiguration } from '../run/configurations';
import { startLaunchFile } from '../run/launchFile';
import { parseLaunch } from '../run/eclipseLaunch';
import { mavenExecution } from '../run/shell';
import { DEBUG_PORT } from '../run/javaLaunchLogic';
import { mavenReactor, startJavaApp } from '../run/javaRunner';
import { freePort, untilListening } from './debugPort';
import { detectJsRunner, itemAtLine, javaRunnables, jsTestCommand, jsTests, mavenDebugArg, mavenRunArgs, packagePattern, packageScripts, relativeTarget, Runnable } from './discovery';
import { jsResults, resultOf, surefireResults, TestResult } from './results';
import type { TestState } from './testsProtocol';
import { RunActions, ShownTest, TestsView } from './testsView';
import { t } from '../i18n/i18n';

/** What a gutter item runs. */
type Action =
  | { kind: 'script'; packageJson: vscode.Uri; script: string }
  | { kind: 'javaTest'; file: vscode.Uri; className: string; nested: boolean; method?: string; line: number }
  | { kind: 'javaMain'; file: vscode.Uri; className: string }
  | { kind: 'jsTest'; file: vscode.Uri; names?: string[] }
  | { kind: 'eclipse'; file: vscode.Uri };

/** A test block and what running it means. */
interface Selected<A> {
  item: vscode.TestItem;
  action: A;
}
type JavaTest = Extract<Action, { kind: 'javaTest' }>;
type JsTest = Extract<Action, { kind: 'jsTest' }>;

/** What a run reported for a test file, or why there is nothing. */
interface FileResults {
  tests: TestResult[];
  /** The run wrote its report without this file: it was left out (abstract class, excluded by the build…). */
  absent?: boolean;
  error?: string;
}

/** A run in the Tests tool window. */
interface Shown {
  actions: RunActions;
  /** A report was read, or a run could not start. */
  results: boolean;
}

const JS_TEST_FILE = /\.(spec|test)\.[cm]?[jt]sx?$/;
const NOT_SOURCES = '**/{node_modules,target,dist,build,out,.angular}/**';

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

/** Runs a shell command (or a prepared execution) as a task in the Run panel; resolves with its exit code. */
function runTask(name: string, cwd: string, command: string | vscode.ShellExecution, folder: vscode.WorkspaceFolder | undefined, token: vscode.CancellationToken): Promise<number | undefined> {
  const execution = typeof command === 'string' ? new vscode.ShellExecution(command, { cwd }) : command;
  const definition = { type: 'unintellij-run', command: typeof command === 'string' ? command : name };
  const task = new vscode.Task(definition, folder ?? vscode.TaskScope.Workspace, name, t('UnIntelliJ'), execution);
  task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, panel: vscode.TaskPanelKind.Dedicated, clear: true };
  return new Promise((resolve, reject) => {
    vscode.tasks.executeTask(task).then((execution) => {
      const cancel = token.onCancellationRequested(() => execution.terminate());
      const listener = vscode.tasks.onDidEndTaskProcess((e) => {
        if (e.execution === execution) {
          listener.dispose();
          cancel.dispose();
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
  /** Files that ran, or found by a folder run: their tests stay listed when the file is not open. */
  private readonly kept = new Set<string>();
  private readonly disposables: vscode.Disposable[] = [this.controller];

  constructor(
    private readonly log: vscode.LogOutputChannel,
    project: ProjectView,
    private readonly tests: TestsView,
  ) {
    this.controller.createRunProfile(t('Run'), vscode.TestRunProfileKind.Run, (request, token) => this.run(request, token, false), true);
    this.controller.createRunProfile(t('Debug'), vscode.TestRunProfileKind.Debug, (request, token) => this.run(request, token, true), true);
    this.disposables.push(
      vscode.workspace.onDidOpenTextDocument((d) => this.schedule(d, 0)),
      vscode.workspace.onDidChangeTextDocument((e) => this.schedule(e.document, 500)),
      vscode.workspace.onDidCloseTextDocument((d) => !this.kept.has(d.uri.toString()) && this.controller.items.delete(d.uri.toString())),
    );
    vscode.workspace.textDocuments.forEach((d) => this.schedule(d, 0));
    this.disposables.push(
      vscode.commands.registerCommand('unintellij.rerunFailedTests', () => vscode.commands.executeCommand('testing.reRunFailTests')),
      vscode.commands.registerCommand('unintellij.project.runTests', (ctx?: ProjectContext) => this.runTestsIn(project.testTargets(ctx), false)),
      vscode.commands.registerCommand('unintellij.project.debugTests', (ctx?: ProjectContext) => this.runTestsIn(project.testTargets(ctx), true)),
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

  /**
   * IntelliJ's Run / Debug 'Tests in …' of the Project view: every Java and TypeScript/JavaScript
   * test under these folders and files, with one command per project. Java always goes through Maven.
   */
  async runTestsIn(targets: readonly vscode.Uri[], debug: boolean): Promise<void> {
    const found = await Promise.all(
      targets.map(async (target) => {
        if (!statSync(target.fsPath).isDirectory()) {
          return [target];
        }
        const patterns = ['**/*.java', '**/*.{spec,test}.{ts,tsx,js,jsx,mts,cts,mjs,cjs}'];
        const lists = await Promise.all(patterns.map((pattern) => vscode.workspace.findFiles(new vscode.RelativePattern(target, pattern), NOT_SOURCES)));
        return lists.flat().filter((uri) => !uri.path.includes('/src/main/') || !uri.path.endsWith('.java'));
      }),
    );
    for (const id of this.kept) {
      if (!existsSync(vscode.Uri.parse(id).fsPath)) {
        this.kept.delete(id);
        this.controller.items.delete(id);
      }
    }
    const files = new Map(found.flat().map((uri) => [uri.toString(), uri]));
    const open = new Map(vscode.workspace.textDocuments.map((d) => [d.uri.toString(), d]));
    const items: vscode.TestItem[] = [];
    for (const [id, uri] of files) {
      const isTest = JS_TEST_FILE.test(uri.path);
      const text = open.get(id)?.getText() ?? (isTest || uri.path.endsWith('.java') ? readFileSync(uri.fsPath, 'utf8') : '');
      if (!isTest && !javaRunnables(text)?.tests.length) {
        continue;
      }
      this.kept.add(id);
      this.discoverText(uri, text);
      const item = this.controller.items.get(id);
      if (item) {
        items.push(item);
      }
    }
    if (items.length === 0) {
      const names = targets.map((target) => path.basename(target.fsPath)).join(', ');
      void vscode.window.showInformationMessage(t('No tests in {0}', names));
      return;
    }
    const source = new vscode.CancellationTokenSource();
    try {
      await this.run(new vscode.TestRunRequest(items), source.token, debug, targets.map((target) => target.fsPath), () => this.runTestsIn(targets, debug));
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
    this.discoverText(document.uri, document.getText(), document.languageId);
  }

  private discoverText(uri: vscode.Uri, text: string, languageId?: string): void {
    const id = uri.toString();
    const base = path.basename(uri.fsPath);
    const children: vscode.TestItem[] = [];
    if (base === 'package.json') {
      for (const script of packageScripts(text)) {
        children.push(this.item(`${id}#script:${script.name}`, script.name, uri, script.line, { kind: 'script', packageJson: uri, script: script.name }));
      }
    } else if (languageId === 'java' || base.endsWith('.java')) {
      const java = javaRunnables(text);
      // Test Runner for Java draws its own ▶ on tests: avoid two icons on the same line.
      const javaTestExtension = vscode.extensions.getExtension(INTEGRATIONS.javaTest.extensionId) !== undefined;
      if (java && java.tests.length > 0 && (!javaTestExtension || this.kept.has(id))) {
        const cls = this.item(`${id}#class`, java.className.split('.').pop()!, uri, java.classLine, { kind: 'javaTest', file: uri, className: java.className, nested: java.nested, line: java.classLine });
        for (const test of java.tests) {
          cls.children.add(this.item(`${id}#test:${test.name}`, test.name, uri, test.line, { kind: 'javaTest', file: uri, className: java.className, nested: java.nested, method: test.name, line: test.line }));
        }
        if (javaTestExtension) {
          // Listed for a folder run, without a place in the file.
          cls.range = undefined;
          cls.children.forEach((test) => (test.range = undefined));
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
          children.push(this.item(`${id}#eclipse`, launch.name, uri, text.slice(0, at).split('\n').length - 1, { kind: 'eclipse', file: uri }));
        }
      } catch {
        // Not a launch configuration (or being edited): no ▶.
      }
    } else if (JS_TEST_FILE.test(base)) {
      const toItem = (node: Runnable): vscode.TestItem => {
        const item = this.item(`${id}#js:${node.id}`, node.label, uri, node.line, { kind: 'jsTest', file: uri, names: node.path });
        item.children.replace(node.children.map(toItem));
        return item;
      };
      children.push(...jsTests(text).map(toItem));
    }
    if (children.length === 0) {
      this.controller.items.delete(id);
      return;
    }
    const root = this.controller.items.get(id) ?? this.controller.createTestItem(id, vscode.workspace.asRelativePath(uri), uri);
    root.children.replace(children);
    if (JS_TEST_FILE.test(base)) {
      this.actions.set(root, { kind: 'jsTest', file: uri });
    }
    this.controller.items.add(root);
  }

  private async run(request: vscode.TestRunRequest, token: vscode.CancellationToken, debug: boolean, targets: readonly string[] = [], again?: () => Promise<void>): Promise<void> {
    const asked = (request.include ?? []).map((item) => item.id);
    const actions: RunActions = {
      stop: () => stop.cancel(),
      rerun: (ids) => void (ids || !again ? this.runAgain(ids ?? asked, debug) : again()),
    };
    const run = this.controller.createTestRun(request);
    // Stop in the Testing view, for a run started by a command.
    const stop = new vscode.CancellationTokenSource();
    const listeners = [token, run.token].map((source) => source.onCancellationRequested(() => stop.cancel()));
    const excluded = new Set(request.exclude);
    const others: Selected<Action>[] = [];
    // One command per project (all its modules): Maven and the JS runners take several tests at once.
    const java = new Map<string, Selected<JavaTest>[]>();
    const js = new Map<string, Selected<JsTest>[]>();
    const roots = new Map<string, string>();
    const add = (item: vscode.TestItem, asked: boolean): void => {
      const action = this.actions.get(item);
      if (excluded.has(item)) {
        return;
      }
      if (!action) {
        // A whole file, or everything: only the tests, never the scripts and main classes.
        item.children.forEach((child) => add(child, false));
      } else if (action.kind === 'javaTest' || action.kind === 'jsTest') {
        let dir = findUp(action.file, action.kind === 'javaTest' ? 'pom.xml' : 'package.json') ?? '';
        // Debugged module by module: each has its own JVM, and the debugger attaches to one.
        if (action.kind === 'javaTest' && dir && !debug) {
          const module = dir;
          dir = roots.get(module) ?? mavenReactor(module, vscode.workspace.getWorkspaceFolder(action.file)?.uri.fsPath).root;
          roots.set(module, dir);
        }
        const groups: Map<string, Selected<Action>[]> = action.kind === 'javaTest' ? java : js;
        groups.set(dir, [...(groups.get(dir) ?? []), { item, action }]);
      } else if (asked) {
        others.push({ item, action });
      }
    };
    if (request.include) {
      request.include.forEach((item) => add(item, true));
    } else {
      this.controller.items.forEach((item) => add(item, false));
    }
    const tested = [...java.values(), ...js.values()].flat();
    // Closing their file must not prevent running them again from the results.
    tested.forEach(({ action }) => this.kept.add(action.file.toString()));
    if (tested.length > 0) {
      this.tests.begin(actions);
    }
    const shown: Shown = { actions, results: false };
    const jobs = [
      ...others.map((other) => ({ items: [other.item], start: () => this.execute(other.action, debug) })),
      ...[...java].map(([dir, tests]) => ({ items: tests.map((s) => s.item), start: () => this.runJavaTests(dir, tests, run, shown, debug, targets, stop.token) })),
      ...[...js].map(([dir, tests]) => ({ items: tests.map((s) => s.item), start: () => this.runJsTests(dir, tests, run, shown, debug, targets, stop.token) })),
    ];
    for (const job of jobs) {
      if (stop.token.isCancellationRequested) {
        break;
      }
      try {
        await job.start();
      } catch (error) {
        const message = new vscode.TestMessage(String(error instanceof Error ? error.message : error));
        job.items.forEach((item) => run.errored(item, message));
        const failed = tested.filter((s) => job.items.includes(s.item));
        if (failed.length > 0 && this.tests.shows(actions)) {
          this.tests.update(this.leavesOf(failed).map((leaf) => this.shownTest(leaf, 'failed', { message: String(message.message) })));
          shown.results = true;
        }
      }
    }
    run.end();
    if (tested.length > 0 && this.tests.shows(actions)) {
      this.tests.end();
      // The command's own output may end with a success although tests failed. Without results (the code does
      // not compile), it is the one to read: the terminal stays.
      if (shown.results) {
        await this.tests.reveal();
      }
    }
    listeners.forEach((listener) => listener.dispose());
    stop.dispose();
  }

  /** Tests by their ids: an edit of their file makes new items. */
  private async runAgain(ids: readonly string[], debug: boolean): Promise<void> {
    const wanted = new Set(ids);
    const items: vscode.TestItem[] = [];
    const collect = (item: vscode.TestItem): void => (wanted.has(item.id) ? void items.push(item) : item.children.forEach(collect));
    this.controller.items.forEach(collect);
    const source = new vscode.CancellationTokenSource();
    try {
      await this.run(new vscode.TestRunRequest(ids.length > 0 ? items : undefined), source.token, debug);
    } finally {
      source.dispose();
    }
  }

  private async execute(action: Action, debug: boolean): Promise<void> {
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
    }
  }

  private async runJavaTests(dir: string, tests: Selected<JavaTest>[], run: vscode.TestRun, shown: Shown, debug: boolean, targets: readonly string[], token: vscode.CancellationToken): Promise<void> {
    if (!dir) {
      throw new Error(t('No pom.xml found: install "Test Runner for Java" to run tests of other build tools.'));
    }
    const hasDebugger = vscode.extensions.getExtension(INTEGRATIONS.java.extensionId) && vscode.extensions.getExtension(INTEGRATIONS.javaDebug.extensionId);
    if (debug && !hasDebugger) {
      void vscode.window.showInformationMessage(t('Debugging Java tests needs the "Debugger for Java" extension; running instead.'));
    }
    const classes = [...new Set(tests.map((s) => s.action.className))].map((className) => {
      const actions = tests.map((s) => s.action).filter((a) => a.className === className);
      const methods = actions.map((a) => a.method);
      return { className, nested: actions[0].nested, methods: methods.includes(undefined) ? undefined : (methods as string[]) };
    });
    const leaves = this.startLeaves(tests, run, shown);
    const [first] = classes;
    const name = first.className.split('.').pop()!;
    const folderName = targets.length === 1 && classes.length > 1 ? path.basename(targets[0]) : undefined;
    const label = folderName ? t('Tests in {0}', folderName) : classes.length > 1 ? t('{0} test classes', classes.length) : first.methods?.length === 1 ? `${name}.${first.methods[0]}` : name;
    const moduleOf = (file: vscode.Uri): string => findUp(file, 'pom.xml')!;
    const reportsOf = (file: vscode.Uri): string => path.join(moduleOf(file), 'target', 'surefire-reports');
    // Reports of an earlier run: Maven writes again those of the classes it runs.
    const earlier = new Map(tests.flatMap(({ action }) => surefireReports(reportsOf(action.file), action.className)).map((file) => [file, statSync(file).mtimeMs]));
    const packages = tests.map((s) => targets.map((target) => packagePattern(target, s.action.file.fsPath, s.action.className)).find((pattern) => pattern !== undefined));
    const folder = vscode.workspace.getWorkspaceFolder(tests[0].action.file);
    const top = folder?.uri.fsPath;
    const { root, modules } = mavenReactor(dir, top);
    const everything = !debug && targets.some((target) => root === target || root.startsWith(target + path.sep));
    const selectors = everything ? undefined : [...new Set(tests.map((s) => moduleOf(s.action.file)))].map((module) => mavenReactor(module, top).selector);
    const args = mavenRunArgs(classes, packages.every((pattern) => pattern !== undefined) ? [...new Set(packages)] : undefined, modules ? { selectors } : undefined);
    const ended = new vscode.CancellationTokenSource();
    if (debug && hasDebugger) {
      const port = await freePort();
      args.push(mavenDebugArg(port));
      // The JVM of the tests waits for the debugger before running anything.
      void untilListening(port, ended.token).then((listening) => listening && vscode.debug.startDebugging(folder, { type: 'java', request: 'attach', name: label, hostName: '127.0.0.1', port }));
    }
    let code: number | undefined;
    try {
      code = await runTask(label, root, mavenExecution(root, args), folder, token);
    } finally {
      ended.cancel();
      ended.dispose();
    }
    const exitMessage = t('Maven exited with code {0}. See the Run panel for details.', code);
    this.report(run, shown, leaves, token.isCancellationRequested ? 'stopped' : code, exitMessage, (file) => {
      const { className } = tests.find((s) => s.action.file.toString() === file.toString())!.action;
      const results = readSurefireReports(reportsOf(file), className, earlier);
      // With several modules, failed tests do not fail the command: when it fails, a module did not compile, and its tests are not merely left out.
      const broken = modules && !results && code !== 0 && !token.isCancellationRequested;
      return { tests: results ?? [], absent: !results && !broken, error: broken ? exitMessage : undefined };
    });
  }

  private async runJsTests(dir: string, tests: Selected<JsTest>[], run: vscode.TestRun, shown: Shown, debug: boolean, targets: readonly string[], token: vscode.CancellationToken): Promise<void> {
    if (!dir) {
      throw new Error(t('No package.json found for this test file.'));
    }
    const runner = detectJsRunner(JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')));
    const inTargets = targets.map((target) => relativeTarget(dir, target)).filter((target) => target !== undefined);
    const files = targets.length > 0 ? (inTargets.includes('') ? [] : inTargets) : [...new Set(tests.map((s) => path.relative(dir, s.action.file.fsPath).split(path.sep).join('/')))];
    const blocks = tests.every((s) => s.action.names) ? tests.map((s) => s.action.names!) : [];
    const folder = vscode.workspace.getWorkspaceFolder(tests[0].action.file);
    const label = targets.length === 1 && tests.length > 1 ? t('Tests in {0}', path.basename(targets[0])) : tests.length === 1 ? tests[0].item.label : files.length === 1 ? path.basename(files[0]) : t('{0} test files', files.length);
    if (debug) {
      const command = jsTestCommand(runner, files, blocks);
      if (command) {
        await vscode.debug.startDebugging(folder, { type: 'node-terminal', request: 'launch', name: label, command, cwd: dir });
        return;
      }
    }
    const temporary = mkdtempSync(path.join(tmpdir(), 'unintellij-tests-'));
    try {
      const reportFile = path.join(temporary, 'report.json');
      const command = jsTestCommand(runner, files, blocks, reportFile.split(path.sep).join('/'));
      if (!command) {
        throw new Error(t('No test runner (Vitest, Jest or Karma) found in package.json.'));
      }
      const leaves = this.startLeaves(tests, run, shown);
      const code = await runTask(label, dir, command, folder, token);
      this.log.info(`Gutter run '${command}' exited with ${code}`);
      const json = existsSync(reportFile) ? readFileSync(reportFile, 'utf8') : undefined;
      this.report(run, shown, leaves, token.isCancellationRequested ? 'stopped' : code, t('Exited with code {0}. See the Run panel for details.', code), (file) => {
        const results = json ? jsResults(json, realpathSync(file.fsPath)) : { tests: [] };
        return { ...results, absent: json !== undefined && !results.error && results.tests.length === 0 };
      });
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  }

  private leavesOf(selected: readonly Selected<Action>[]): Selected<Action>[] {
    const leaves = new Map<vscode.TestItem, Action>();
    const add = (item: vscode.TestItem): void => {
      item.children.forEach(add);
      if (item.children.size === 0) {
        leaves.set(item, this.actions.get(item)!);
      }
    };
    selected.forEach((s) => add(s.item));
    return [...leaves].map(([item, action]) => ({ item, action }));
  }

  /** The tests of the selected blocks, shown as running. */
  private startLeaves(selected: readonly Selected<Action>[], run: vscode.TestRun, shown: Shown): Selected<Action>[] {
    const leaves = this.leavesOf(selected);
    leaves.forEach(({ item }) => run.started(item));
    if (this.tests.shows(shown.actions)) {
      this.tests.update(leaves.map((leaf) => this.shownTest(leaf, 'running')));
    }
    return leaves;
  }

  /** A test for the Tests tool window: under its module, then its class or its file and `describe` blocks. */
  private shownTest({ item, action }: Selected<Action>, state: TestState, result?: ShownTest['result']): ShownTest {
    const java = action.kind === 'javaTest';
    const uri = item.uri!;
    const dir = findUp(uri, java ? 'pom.xml' : 'package.json') ?? path.dirname(uri.fsPath);
    const parents: { id: string; label: string }[] = [];
    for (let parent = item.parent; parent; parent = parent.parent) {
      // The file of a Java class says nothing more than the class.
      if (parent.parent || !java) {
        parents.unshift({ id: parent.id, label: parent.parent ? parent.label : path.basename(uri.fsPath) });
      }
    }
    return {
      row: { id: item.id, label: item.label, parents: [{ id: dir, label: path.basename(dir) }, ...parents], state, ms: result?.ms },
      uri,
      line: java ? action.line : (item.range?.start.line ?? 0),
      dir,
      result,
    };
  }

  /** Marks each test with its own result; those without one (no report, name computed by code) follow the exit code. */
  private report(run: vscode.TestRun, shown: Shown, leaves: Selected<Action>[], code: number | 'stopped' | undefined, exitMessage: string, read: (file: vscode.Uri) => FileResults): void {
    const files = new Map<string, FileResults>();
    for (const uri of new Map(leaves.map(({ item }) => [item.uri!.toString(), item.uri!])).values()) {
      try {
        files.set(uri.toString(), read(uri));
      } catch (error) {
        this.log.warn(`No test results for ${uri.fsPath}: ${String(error)}`);
        files.set(uri.toString(), { tests: [] });
      }
    }
    // Other tests ran: the exit code says nothing about the files left out.
    const reported = [...files.values()].some((file) => file.tests.length > 0);
    const ran = code === 0 || reported;
    const rows: ShownTest[] = [];
    for (const { item, action } of leaves) {
      const uri = item.uri!;
      const results = files.get(uri.toString())!;
      const names = action.kind === 'jsTest' ? action.names : action.kind === 'javaTest' && action.method ? [action.method] : undefined;
      const result = names && resultOf(names, results.tests);
      if (result?.output) {
        run.appendOutput(result.output.replace(/\r?\n/g, '\r\n'), undefined, item);
      }
      if (result?.outcome === 'passed') {
        run.passed(item, result.ms);
        rows.push(this.shownTest({ item, action }, 'passed', result));
      } else if (result?.outcome === 'skipped') {
        run.skipped(item);
        rows.push(this.shownTest({ item, action }, 'skipped', result));
      } else if (result) {
        const message = new vscode.TestMessage(result.message ?? exitMessage);
        message.expectedOutput = result.expected;
        message.actualOutput = result.actual;
        const place = result.line === undefined ? item.range : new vscode.Position(result.line, 0);
        message.location = place && new vscode.Location(uri, place);
        run.failed(item, message, result.ms);
        rows.push(this.shownTest({ item, action }, 'failed', { ...result, message: result.message ?? exitMessage }));
      } else if (results.error) {
        run.errored(item, new vscode.TestMessage(results.error));
        rows.push(this.shownTest({ item, action }, 'failed', { message: results.error }));
      } else if (code === 'stopped' || (results.absent && ran)) {
        run.skipped(item);
        rows.push(this.shownTest({ item, action }, 'skipped'));
      } else if (code === 0) {
        run.passed(item);
        rows.push(this.shownTest({ item, action }, 'passed'));
      } else {
        run.errored(item, new vscode.TestMessage(exitMessage));
        rows.push(this.shownTest({ item, action }, 'failed', { message: exitMessage }));
      }
    }
    if (this.tests.shows(shown.actions)) {
      this.tests.update(rows);
    }
    shown.results ||= reported;
  }

  dispose(): void {
    this.timers.forEach((t) => clearTimeout(t));
    this.disposables.forEach((d) => d.dispose());
  }
}

/** Files of Surefire's reports of a class and its nested classes. */
function surefireReports(dir: string, className: string): string[] {
  const names = existsSync(dir) ? readdirSync(dir).filter((name) => name === `TEST-${className}.xml` || (name.startsWith(`TEST-${className}$`) && name.endsWith('.xml'))) : [];
  return names.map((name) => path.join(dir, name));
}

/** Results of a class and its nested classes, without the reports of `earlier` runs (file → time); undefined when there is none. */
function readSurefireReports(dir: string, className: string, earlier: ReadonlyMap<string, number>): TestResult[] | undefined {
  const written = surefireReports(dir, className).filter((file) => statSync(file).mtimeMs !== earlier.get(file));
  return written.length === 0 ? undefined : written.flatMap((file) => surefireResults(readFileSync(file, 'utf8')));
}
