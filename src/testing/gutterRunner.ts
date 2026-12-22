import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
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
import { jsResults, resultOf, surefireResults, TestResult } from './results';
import { t } from '../i18n/i18n';

/** What a gutter item runs. */
type Action =
  | { kind: 'script'; packageJson: vscode.Uri; script: string }
  | { kind: 'javaTest'; file: vscode.Uri; className: string; nested: boolean; method?: string }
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
  error?: string;
}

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

/** Runs a shell command (or a prepared execution) as a task in the Run panel; resolves with its exit code. */
function runTask(name: string, cwd: string, command: string | vscode.ShellExecution, folder: vscode.WorkspaceFolder | undefined): Promise<number | undefined> {
  const execution = typeof command === 'string' ? new vscode.ShellExecution(command, { cwd }) : command;
  const definition = { type: 'unintellij-run', command: typeof command === 'string' ? command : name };
  const task = new vscode.Task(definition, folder ?? vscode.TaskScope.Workspace, name, t('UnIntelliJ'), execution);
  task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, panel: vscode.TaskPanelKind.Dedicated, clear: true };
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
      vscode.commands.registerCommand('unintellij.rerunFailedTests', () => vscode.commands.executeCommand('testing.reRunFailTests')),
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
        const cls = this.item(`${id}#class`, java.className.split('.').pop()!, uri, java.classLine, { kind: 'javaTest', file: uri, className: java.className, nested: java.nested });
        for (const test of java.tests) {
          cls.children.add(this.item(`${id}#test:${test.name}`, test.name, uri, test.line, { kind: 'javaTest', file: uri, className: java.className, nested: java.nested, method: test.name }));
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

  private async run(request: vscode.TestRunRequest, token: vscode.CancellationToken, debug: boolean): Promise<void> {
    const run = this.controller.createTestRun(request);
    const excluded = new Set(request.exclude);
    const others: Selected<Action>[] = [];
    // One command per project: Maven and the JS runners take several tests at once.
    const java = new Map<string, Selected<JavaTest>[]>();
    const js = new Map<string, Selected<JsTest>[]>();
    const add = (item: vscode.TestItem, asked: boolean): void => {
      const action = this.actions.get(item);
      if (excluded.has(item)) {
        return;
      }
      if (!action) {
        // A whole file, or everything: only the tests, never the scripts and main classes.
        item.children.forEach((child) => add(child, false));
      } else if (action.kind === 'javaTest' || action.kind === 'jsTest') {
        const dir = findUp(action.file, action.kind === 'javaTest' ? 'pom.xml' : 'package.json') ?? '';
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
    const jobs = [
      ...others.map((other) => ({ items: [other.item], start: () => this.execute(other.action, debug) })),
      ...[...java].map(([dir, tests]) => ({ items: tests.map((s) => s.item), start: () => this.runJavaTests(dir, tests, run, debug) })),
      ...[...js].map(([dir, tests]) => ({ items: tests.map((s) => s.item), start: () => this.runJsTests(dir, tests, run, debug) })),
    ];
    for (const job of jobs) {
      if (token.isCancellationRequested) {
        break;
      }
      try {
        await job.start();
      } catch (error) {
        const message = new vscode.TestMessage(String(error instanceof Error ? error.message : error));
        job.items.forEach((item) => run.errored(item, message));
      }
    }
    run.end();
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

  private async runJavaTests(dir: string, tests: Selected<JavaTest>[], run: vscode.TestRun, debug: boolean): Promise<void> {
    if (!dir) {
      throw new Error(t('No pom.xml found: install "Test Runner for Java" to run tests of other build tools.'));
    }
    if (debug) {
      void vscode.window.showInformationMessage(t('Debugging Java tests needs the "Test Runner for Java" extension; running instead.'));
    }
    const classes = [...new Set(tests.map((s) => s.action.className))].map((className) => {
      const actions = tests.map((s) => s.action).filter((a) => a.className === className);
      const methods = actions.map((a) => a.method);
      return { className, nested: actions[0].nested, methods: methods.includes(undefined) ? undefined : (methods as string[]) };
    });
    const leaves = this.startLeaves(tests, run);
    const [first] = classes;
    const name = first.className.split('.').pop()!;
    const label = classes.length > 1 ? t('{0} test classes', classes.length) : first.methods?.length === 1 ? `${name}.${first.methods[0]}` : name;
    const started = Date.now();
    const code = await runTask(label, dir, mavenExecution(dir, mavenTestArgs(classes)), vscode.workspace.getWorkspaceFolder(tests[0].action.file));
    this.report(run, leaves, code, t('Maven exited with code {0}. See the Run panel for details.', code), (file) => {
      const { className } = tests.find((s) => s.action.file.toString() === file.toString())!.action;
      return { tests: readSurefireReports(path.join(dir, 'target', 'surefire-reports'), className, started) };
    });
  }

  private async runJsTests(dir: string, tests: Selected<JsTest>[], run: vscode.TestRun, debug: boolean): Promise<void> {
    if (!dir) {
      throw new Error(t('No package.json found for this test file.'));
    }
    const runner = detectJsRunner(JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8')));
    const files = [...new Set(tests.map((s) => path.relative(dir, s.action.file.fsPath).split(path.sep).join('/')))];
    const blocks = tests.every((s) => s.action.names) ? tests.map((s) => s.action.names!) : [];
    const folder = vscode.workspace.getWorkspaceFolder(tests[0].action.file);
    const label = tests.length === 1 ? tests[0].item.label : files.length === 1 ? path.basename(files[0]) : t('{0} test files', files.length);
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
      const leaves = this.startLeaves(tests, run);
      const code = await runTask(label, dir, command, folder);
      this.log.info(`Gutter run '${command}' exited with ${code}`);
      const json = existsSync(reportFile) ? readFileSync(reportFile, 'utf8') : undefined;
      this.report(run, leaves, code, t('Exited with code {0}. See the Run panel for details.', code), (file) => (json ? jsResults(json, realpathSync(file.fsPath)) : { tests: [] }));
    } finally {
      rmSync(temporary, { recursive: true, force: true });
    }
  }

  /** The tests of the selected blocks, shown as running. */
  private startLeaves(selected: readonly Selected<Action>[], run: vscode.TestRun): Selected<Action>[] {
    const leaves = new Map<vscode.TestItem, Action>();
    const add = (item: vscode.TestItem): void => {
      item.children.forEach(add);
      if (item.children.size === 0) {
        leaves.set(item, this.actions.get(item)!);
        run.started(item);
      }
    };
    selected.forEach((s) => add(s.item));
    return [...leaves].map(([item, action]) => ({ item, action }));
  }

  /** Marks each test with its own result; those without one (no report, name computed by code) follow the exit code. */
  private report(run: vscode.TestRun, leaves: Selected<Action>[], code: number | undefined, exitMessage: string, read: (file: vscode.Uri) => FileResults): void {
    const files = new Map<string, FileResults>();
    for (const { item, action } of leaves) {
      const uri = item.uri!;
      let results = files.get(uri.toString());
      if (!results) {
        try {
          results = read(uri);
        } catch (error) {
          this.log.warn(`No test results for ${uri.fsPath}: ${String(error)}`);
          results = { tests: [] };
        }
        files.set(uri.toString(), results);
      }
      const names = action.kind === 'jsTest' ? action.names : action.kind === 'javaTest' && action.method ? [action.method] : undefined;
      const result = names && resultOf(names, results.tests);
      if (result?.output) {
        run.appendOutput(result.output.replace(/\r?\n/g, '\r\n'), undefined, item);
      }
      if (result?.outcome === 'passed') {
        run.passed(item, result.ms);
      } else if (result?.outcome === 'skipped') {
        run.skipped(item);
      } else if (result) {
        const message = new vscode.TestMessage(result.message ?? exitMessage);
        message.expectedOutput = result.expected;
        message.actualOutput = result.actual;
        message.location = new vscode.Location(uri, result.line === undefined ? item.range! : new vscode.Position(result.line, 0));
        run.failed(item, message, result.ms);
      } else if (results.error) {
        run.errored(item, new vscode.TestMessage(results.error));
      } else if (code === 0) {
        run.passed(item);
      } else {
        run.errored(item, new vscode.TestMessage(exitMessage));
      }
    }
  }

  dispose(): void {
    this.timers.forEach((t) => clearTimeout(t));
    this.disposables.forEach((d) => d.dispose());
  }
}

/** Surefire's reports of a class and its nested classes, written since `started`. */
function readSurefireReports(dir: string, className: string, started: number): TestResult[] {
  const reports = existsSync(dir) ? readdirSync(dir).filter((name) => name === `TEST-${className}.xml` || (name.startsWith(`TEST-${className}$`) && name.endsWith('.xml'))) : [];
  return reports
    .map((name) => path.join(dir, name))
    .filter((file) => statSync(file).mtimeMs >= started - 1000)
    .flatMap((file) => surefireResults(readFileSync(file, 'utf8')));
}
