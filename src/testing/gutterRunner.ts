import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { parsePom } from '../maven/pomLogic';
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
import { detectJsRunner, itemAtLine, javaRunnables, jsTestCommand, jsTests, mavenDebugArg, mavenRunArgs, mavenTestArgs, packagePattern, packageScripts, relativeTarget, Runnable, TestClass } from './discovery';
import { jsResults, resultOf, surefireClasses, surefireOutput, surefireResults, TestResult } from './results';
import { RunOutput } from './runOutput';
import type { TestState } from './testsProtocol';
import { RunActions, ShownTest, TestsView } from './testsView';
import { t } from '../i18n/i18n';

/** What a gutter item runs. */
type Action =
  | { kind: 'script'; packageJson: vscode.Uri; script: string }
  | { kind: 'javaTest'; file: vscode.Uri; className: string; nested: boolean; method?: string; display?: string; line: number }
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
  /** No report, but the output of the command: the tests it does not name passed. */
  onlyFailures?: boolean;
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

/** The folder of a pom.xml, then those of its modules, which may be beside it (`../api`). */
function mavenModules(dir: string, found: string[] = []): string[] {
  const pom = path.join(dir, 'pom.xml');
  if (!found.includes(dir) && existsSync(pom)) {
    found.push(dir);
    parsePom(readFileSync(pom, 'utf8')).modules.forEach((module) => mavenModules(path.resolve(dir, module.endsWith('.xml') ? path.dirname(module) : module), found));
  }
  return found;
}

/** A Maven command, from the Maven window or the Run widget. */
interface MavenBuild {
  name: string;
  cwd: string;
  args: string[];
  folder: vscode.WorkspaceFolder | undefined;
}

/** Between two looks at the output and the reports of a run. */
const FOLLOW_MS = 300;

/**
 * Runs a shell command (or a prepared execution) as a task, in a terminal that stays hidden: the Tests tool window
 * shows its output. A task and not a process of ours, for the shell and the PATH of the user. Resolves with its exit code.
 */
function runTask(name: string, cwd: string, command: string | vscode.ShellExecution, folder: vscode.WorkspaceFolder | undefined, token: vscode.CancellationToken): Promise<number | undefined> {
  const execution = typeof command === 'string' ? new vscode.ShellExecution(command, { cwd }) : command;
  const definition = { type: 'unintellij-run', command: typeof command === 'string' ? command : name };
  const task = new vscode.Task(definition, folder ?? vscode.TaskScope.Workspace, name, t('UnIntelliJ'), execution);
  task.presentationOptions = { reveal: vscode.TaskRevealKind.Never, panel: vscode.TaskPanelKind.Dedicated, clear: true };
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
      vscode.commands.registerCommand('unintellij.runMavenTests', (build: MavenBuild, pom: string) => this.runMaven(build, pom)),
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
    const patterns = ['**/*.java', '**/*.{spec,test}.{ts,tsx,js,jsx,mts,cts,mjs,cjs}'];
    const found = await Promise.all(
      targets.map(async (target) => {
        if (!statSync(target.fsPath).isDirectory()) {
          return [target];
        }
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
          cls.children.add(this.item(`${id}#test:${test.name}`, test.name, uri, test.line, { kind: 'javaTest', file: uri, className: java.className, nested: java.nested, method: test.name, display: test.display, line: test.line }));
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

  private async run(request: vscode.TestRunRequest, token: vscode.CancellationToken, debug: boolean, targets: readonly string[] = [], again?: () => Promise<void>, name?: string): Promise<void> {
    const asked = (request.include ?? []).map((item) => item.id);
    const label = name ?? (targets.length === 1 ? t('Tests in {0}', path.basename(targets[0])) : (request.include?.[0]?.label ?? t('Tests')));
    const actions: RunActions = {
      name: label,
      stop: () => stop.cancel(),
      rerun: (ids) => void (ids ? this.runAgain(ids, debug, t('Rerun Failed Tests')) : again ? again() : this.runAgain(asked, debug, label)),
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
    const jobs = [
      ...others.map((other) => ({ items: [other.item], start: () => this.execute(other.action, debug) })),
      ...[...java].map(([dir, tests]) => ({ items: tests.map((s) => s.item), start: () => this.runJavaTests(dir, tests, run, actions, debug, targets, stop.token) })),
      ...[...js].map(([dir, tests]) => ({ items: tests.map((s) => s.item), start: () => this.runJsTests(dir, tests, run, actions, debug, targets, stop.token) })),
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
        this.tests.update(actions, this.leavesOf(failed).map((leaf) => this.shownTest(leaf, 'failed', { message: String(message.message) })));
      }
    }
    run.end();
    this.tests.end(actions, stop.token.isCancellationRequested);
    listeners.forEach((listener) => listener.dispose());
    stop.dispose();
  }

  /** Tests by their ids: an edit of their file makes new items. */
  private async runAgain(ids: readonly string[], debug: boolean, name: string): Promise<void> {
    const wanted = new Set(ids);
    const items: vscode.TestItem[] = [];
    const collect = (item: vscode.TestItem): void => (wanted.has(item.id) ? void items.push(item) : item.children.forEach(collect));
    this.controller.items.forEach(collect);
    const source = new vscode.CancellationTokenSource();
    try {
      await this.run(new vscode.TestRunRequest(ids.length > 0 ? items : undefined), source.token, debug, [], undefined, name);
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

  private async runJavaTests(dir: string, tests: Selected<JavaTest>[], run: vscode.TestRun, shown: RunActions, debug: boolean, targets: readonly string[], token: vscode.CancellationToken): Promise<void> {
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
    const temporary = mkdtempSync(path.join(tmpdir(), 'unintellij-tests-'));
    const logFile = path.join(temporary, 'maven.log');
    args.push('-l', logFile.split(path.sep).join('/'));
    const output = new RunOutput(logFile);
    const settled = new Set<vscode.TestItem>();
    /** The results of the classes that are over: Maven writes their report at once. */
    const follow = (): void => {
      this.tests.write(shown, output.read());
      const rows: ShownTest[] = [];
      const read = new Map<string, TestResult[] | undefined>();
      for (const leaf of leaves.filter((l) => !settled.has(l.item))) {
        const { className, file, method } = leaf.action as JavaTest;
        if (!read.has(className)) {
          read.set(className, readSurefireReports(reportsOf(file), className, earlier));
        }
        const result = method && methodResult(leaf.action as JavaTest, read.get(className) ?? []);
        if (result) {
          settled.add(leaf.item);
          rows.push(this.settle(run, leaf, result, ''));
        }
      }
      if (rows.length > 0) {
        this.tests.update(shown, rows);
      }
    };
    const started = Date.now();
    let code: number | undefined;
    const timer = setInterval(follow, FOLLOW_MS);
    try {
      code = await runTask(label, root, mavenExecution(root, args), folder, token);
    } finally {
      clearInterval(timer);
      ended.cancel();
      ended.dispose();
      follow();
      this.tests.write(shown, output.read(true));
      rmSync(temporary, { recursive: true, force: true });
    }
    if (output.text === '' && !token.isCancellationRequested) {
      throw new Error(t('Maven did not start (exit code {0}). The terminal "{1}" says why.', String(code), label));
    }
    // Tests that no `@Test` of their file shows: inherited, or with a name of their own.
    for (const { className } of classes.filter((c) => !c.methods)) {
      const tested = leaves.map(({ action }) => action as JavaTest).filter((test) => test.className === className);
      const { file } = tested[0];
      const others = (readSurefireReports(reportsOf(file), className, earlier) ?? []).filter((result) => result.path.length > 0 && !tested.some((test) => methodResult(test, [result])));
      this.tests.update(shown, others.map((result) => this.reported(run, moduleOf(file), className, result, new Set([file.toString()]))));
    }
    const said = surefireOutput(output.text);
    const exitMessage = t('Maven exited with code {0}. The output of the run says why.', String(code));
    this.report(run, shown, leaves.filter((leaf) => !settled.has(leaf.item)), token.isCancellationRequested ? 'stopped' : code, exitMessage, settled.size > 0, (file) => {
      const { className } = tests.find((s) => s.action.file.toString() === file.toString())!.action;
      const results = readSurefireReports(reportsOf(file), className, earlier);
      const printed = results ? undefined : said.get(className);
      // With several modules, failed tests do not fail the command: when it fails, a module did not compile, and its tests are not merely left out.
      const broken = modules && !results && !printed && code !== 0 && !token.isCancellationRequested && !wroteReports(reportsOf(file), started);
      return { tests: results ?? printed ?? [], onlyFailures: printed !== undefined, absent: !printed && !broken, error: broken ? exitMessage : undefined };
    });
  }

  private async runJsTests(dir: string, tests: Selected<JsTest>[], run: vscode.TestRun, shown: RunActions, debug: boolean, targets: readonly string[], token: vscode.CancellationToken): Promise<void> {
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
      const slashed = (file: string): string => file.split(path.sep).join('/');
      const outputFile = path.join(temporary, 'output.log');
      const command = jsTestCommand(runner, files, blocks, slashed(reportFile));
      if (!command) {
        throw new Error(t('No test runner (Vitest, Jest or Karma) found in package.json.'));
      }
      const leaves = this.startLeaves(tests, run, shown);
      const output = new RunOutput(outputFile);
      const timer = setInterval(() => this.tests.write(shown, output.read()), FOLLOW_MS);
      let code: number | undefined;
      try {
        code = await runTask(label, dir, `${command} > "${slashed(outputFile)}" 2>&1`, folder, token);
      } finally {
        clearInterval(timer);
        this.tests.write(shown, output.read(true));
      }
      this.log.info(`Gutter run '${command}' exited with ${code}`);
      const json = existsSync(reportFile) ? readFileSync(reportFile, 'utf8') : undefined;
      this.report(run, shown, leaves, token.isCancellationRequested ? 'stopped' : code, t('Exited with code {0}. The output of the run says why.', String(code)), false, (file) => {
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
  private startLeaves(selected: readonly Selected<Action>[], run: vscode.TestRun, shown: RunActions): Selected<Action>[] {
    const leaves = this.leavesOf(selected);
    leaves.forEach(({ item }) => run.started(item));
    this.tests.update(shown, leaves.map((leaf) => this.shownTest(leaf, 'running')));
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

  /**
   * `mvn test` as it was asked, options included. Maven knows the tests, not us: the results are those of the reports it
   * writes, in every module, also for the tests that no `@Test` shows (inherited, JUnit 3, Cucumber).
   */
  private async runMaven(build: MavenBuild, pom: string, tests: readonly TestClass[] = []): Promise<void> {
    const stop = new vscode.CancellationTokenSource();
    /** Class and method of the tests shown, to run some of them again. */
    const shownTests = new Map<string, TestClass>();
    const sources = new Set<string>();
    const actions: RunActions = {
      name: tests.length > 0 ? t('Rerun Failed Tests') : build.name,
      stop: () => stop.cancel(),
      rerun: (ids) => void this.runMaven(build, pom, ids ? ids.flatMap((id) => shownTests.get(id) ?? []) : tests),
    };
    const modules = mavenModules(path.dirname(pom));
    const reports = (): { dir: string; file: string; time: number }[] =>
      modules.flatMap((dir) => {
        const folder = path.join(dir, 'target', 'surefire-reports');
        const names = existsSync(folder) ? readdirSync(folder).filter((name) => /^TEST-.*\.xml$/.test(name)) : [];
        return names.map((name) => ({ dir, file: path.join(folder, name), time: statSync(path.join(folder, name)).mtimeMs }));
      });
    const read = new Map(reports().map(({ file, time }) => [file, time]));
    const run = this.controller.createTestRun(new vscode.TestRunRequest(), build.name);
    const listener = run.token.onCancellationRequested(() => stop.cancel());
    this.tests.begin(actions);
    const temporary = mkdtempSync(path.join(tmpdir(), 'unintellij-tests-'));
    const logFile = path.join(temporary, 'maven.log');
    const output = new RunOutput(logFile);
    const show = (dir: string, classes: ReadonlyMap<string, TestResult[]>): void => {
      const rows = [...classes].flatMap(([className, results]) => results.map((result) => {
        const row = this.reported(run, dir, className, result, sources);
        shownTests.set(row.row.id, { className, nested: false, methods: /^[\p{L}\p{N}_$]+$/u.test(result.path[0]) && result.path[0] !== className.split('.').pop() ? [result.path[0]] : undefined });
        return row;
      }));
      this.tests.update(actions, rows);
    };
    const follow = (): void => {
      this.tests.write(actions, output.read());
      for (const { dir, file, time } of reports()) {
        const xml = read.get(file) === time ? '' : readFileSync(file, 'utf8');
        // One being written is read later.
        if (xml.trimEnd().endsWith('</testsuite>')) {
          read.set(file, time);
          show(dir, surefireClasses(xml));
        }
      }
    };
    try {
      const args = [...build.args, ...(tests.length > 0 ? mavenTestArgs(tests).slice(2) : []), '-l', logFile.split(path.sep).join('/')];
      const timer = setInterval(() => {
        try {
          follow();
        } catch (error) {
          this.log.warn(`Test reports not read: ${String(error)}`); // `clean` may delete them meanwhile
        }
      }, FOLLOW_MS);
      let code: number | undefined;
      try {
        code = await runTask(build.name, build.cwd, mavenExecution(build.cwd, args), build.folder, stop.token);
      } finally {
        clearInterval(timer);
      }
      follow();
      this.tests.write(actions, output.read(true));
      if (output.text === '' && !stop.token.isCancellationRequested) {
        throw new Error(t('Maven did not start (exit code {0}). The terminal "{1}" says why.', String(code), build.name));
      }
      if (shownTests.size === 0) {
        show(modules[0], surefireOutput(output.text));
      }
      if (code !== 0 && !stop.token.isCancellationRequested) {
        this.tests.notRun(actions);
      }
    } catch (error) {
      this.tests.write(actions, `${error instanceof Error ? error.message : String(error)}\n`);
      this.tests.notRun(actions);
    } finally {
      rmSync(temporary, { recursive: true, force: true });
      run.end();
      this.tests.end(actions, stop.token.isCancellationRequested);
      listener.dispose();
      stop.dispose();
    }
  }

  /** A test that Maven ran in the module `dir`, marked in its file when it is found there. `read`: the files looked at in this run. */
  private reported(run: vscode.TestRun, dir: string, className: string, result: TestResult, read: Set<string>): ShownTest {
    const [label] = result.path;
    const source = path.join(dir, 'src', 'test', 'java', `${className.split('$')[0].split('.').join(path.sep)}.java`);
    const uri = existsSync(source) ? vscode.Uri.file(source) : undefined;
    const id = uri?.toString();
    if (uri && id && !read.has(id)) {
      read.add(id);
      this.kept.add(id);
      this.discoverText(uri, readFileSync(source, 'utf8'));
    }
    let item: vscode.TestItem | undefined;
    this.controller.items.get(id ?? '')?.children.get(`${id}#class`)?.children.forEach((test) => {
      const tested = this.actions.get(test);
      item = tested?.kind === 'javaTest' && methodResult(tested, [result]) ? test : item;
    });
    const action = item && this.actions.get(item);
    if (item && action) {
      return this.settle(run, { item, action }, result, '');
    }
    const parent = id ? `${id}#class` : `${dir}#${className}`;
    return {
      row: { id: `${parent}:${label}`, label, parents: [{ id: dir, label: path.basename(dir) }, { id: parent, label: className.split('.').pop()!.split('$')[0] }], state: result.outcome, ms: result.ms },
      uri: uri ?? vscode.Uri.file(path.join(dir, 'pom.xml')),
      line: 0,
      dir,
      result: uri ? result : { ...result, line: undefined },
    };
  }

  /** Marks a test with its own result. */
  private settle(run: vscode.TestRun, { item, action }: Selected<Action>, result: TestResult, exitMessage: string): ShownTest {
    if (result.output) {
      run.appendOutput(result.output.replace(/\r?\n/g, '\r\n'), undefined, item);
    }
    if (result.outcome === 'passed') {
      run.passed(item, result.ms);
    } else if (result.outcome === 'skipped') {
      run.skipped(item);
    } else {
      const message = new vscode.TestMessage(result.message || exitMessage);
      message.expectedOutput = result.expected;
      message.actualOutput = result.actual;
      const place = result.line === undefined ? item.range : new vscode.Position(result.line, 0);
      message.location = place && new vscode.Location(item.uri!, place);
      run.failed(item, message, result.ms);
    }
    return this.shownTest({ item, action }, result.outcome, result.outcome === 'failed' ? { ...result, message: result.message || exitMessage } : result);
  }

  /** Marks the tests at the end; those without a result (no report, name computed by code) follow the exit code. `others`: some have theirs already. */
  private report(run: vscode.TestRun, shown: RunActions, leaves: Selected<Action>[], code: number | 'stopped' | undefined, exitMessage: string, others: boolean, read: (file: vscode.Uri) => FileResults): void {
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
    const ran = code === 0 || others || [...files.values()].some((file) => file.tests.length > 0);
    if (!ran && code !== 'stopped' && [...files.values()].every(({ error }) => error === undefined || error === exitMessage)) {
      // A compilation error, most often: only the output says it.
      leaves.forEach(({ item }) => run.errored(item, new vscode.TestMessage(exitMessage)));
      this.tests.notRun(shown);
      return;
    }
    const rows: ShownTest[] = [];
    for (const { item, action } of leaves) {
      const uri = item.uri!;
      const results = files.get(uri.toString())!;
      const names = action.kind === 'jsTest' ? action.names : undefined;
      const result = action.kind === 'javaTest' && action.method ? (methodResult(action, results.tests) ?? results.tests.find((r) => r.path.length === 0 && r.outcome !== 'passed')) : names && resultOf(names, results.tests);
      if (result) {
        rows.push(this.settle(run, { item, action }, result, exitMessage));
      } else if (results.onlyFailures) {
        run.passed(item);
        rows.push(this.shownTest({ item, action }, 'passed'));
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
    this.tests.update(shown, rows);
    if (code !== 0 && code !== 'stopped') {
      this.tests.notRun(shown);
    }
  }

  dispose(): void {
    this.timers.forEach((t) => clearTimeout(t));
    this.disposables.forEach((d) => d.dispose());
  }
}

/** Result of a Java test, under the name of its method or its `@DisplayName`. */
const methodResult = ({ method, display }: JavaTest, results: readonly TestResult[]): TestResult | undefined =>
  resultOf([method!], results) ?? results.find((result) => display !== undefined && result.path[0] === display);

/** Whether a run started at `since` wrote reports in a module: its tests without one were left out by the build. */
const wroteReports = (dir: string, since: number): boolean => existsSync(dir) && readdirSync(dir).some((name) => name.startsWith('TEST-') && statSync(path.join(dir, name)).mtimeMs >= since);

/** Files of Surefire's reports of a class and its nested classes; the build may add a suffix to their names. */
function surefireReports(dir: string, className: string): string[] {
  const names = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.xml') && [`TEST-${className}.`, `TEST-${className}$`, `TEST-${className}-`].some((start) => name.startsWith(start))) : [];
  return names.map((name) => path.join(dir, name));
}

/** Results of a class and its nested classes, without the reports of `earlier` runs (file → time); undefined when there is none. */
function readSurefireReports(dir: string, className: string, earlier: ReadonlyMap<string, number>): TestResult[] | undefined {
  const written = surefireReports(dir, className).filter((file) => statSync(file).mtimeMs !== earlier.get(file));
  // One being written is read later.
  const reports = written.map((file) => readFileSync(file, 'utf8')).filter((xml) => xml.trimEnd().endsWith('</testsuite>'));
  return reports.length === 0 ? undefined : reports.flatMap(surefireResults);
}
