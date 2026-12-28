import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { language, t } from '../i18n/i18n';
import type { TestResult } from './results';
import { lineAfter } from './testsLogic';
import type { FrameTarget, FromTestsWebview, TestRow, TestRunModel, TestState, ToTestsWebview } from './testsProtocol';

/** A test of a run: where it is, and what it said once it ran. */
export interface ShownTest {
  row: TestRow;
  uri: vscode.Uri;
  /** Line of the test itself. */
  line: number;
  /** Folder of its project, for the relative paths of a stack trace. */
  dir: string;
  result?: Omit<TestResult, 'path' | 'outcome'>;
}

export interface RunActions {
  /** Shown above the results. */
  name: string;
  stop(): void;
  /** Again: every test, or some of them. */
  rerun(ids?: string[]): void;
}

/** A line that made a test fail, followed while the file is edited. */
interface Failure {
  id: string;
  line: number;
  message: string;
}

interface Run {
  id: number;
  actions: RunActions;
  tests: Map<string, ShownTest>;
  output: string;
  running: boolean;
  stopped: boolean;
  notRun: boolean;
  started: Date;
  selected?: string;
}

const MAX_RUNS = 10;
/** The end of a longer output is kept: a build says there what went wrong. */
const MAX_OUTPUT = 4_000_000;
/** Between a save and the run it starts: several files are often saved together. */
const AUTO_TEST_MS = 1000;
const NOT_SOURCES = '**/{node_modules,target,dist,build,out,.angular}/**';

/** A source file from its package: the test itself, or a file of the project, of the module of the test first. */
async function javaFile(file: string, test: ShownTest | undefined): Promise<vscode.Uri | undefined> {
  if (test?.uri.path.endsWith(`/${file}`)) {
    return test.uri;
  }
  const files = await vscode.workspace.findFiles(`**/${file}`, NOT_SOURCES, 5);
  return files.find((uri) => test && uri.fsPath.startsWith(test.dir + path.sep)) ?? files[0];
}

function stateOf(tests: ReadonlyMap<string, ShownTest>): TestState {
  const states = new Set([...tests.values()].map((test) => test.row.state));
  return states.has('failed') ? 'failed' : states.has('passed') ? 'passed' : 'skipped';
}

/**
 * IntelliJ's test results, in the bottom panel, from the start of the run: tests by module and class, output and error
 * of the selected one, output of the command, double click to the line that failed. VS Code's own Test Results tab cannot open that line. The failed lines are
 * highlighted in the editor until they are changed or the test runs again.
 */
export class TestsView implements vscode.WebviewViewProvider, vscode.Disposable {
  static readonly viewId = 'unintellij.tests';
  private view: vscode.WebviewView | undefined;
  /** The latest last. */
  private runs: Run[] = [];
  private shown: Run | undefined;
  private count = 0;
  private autoTest = false;
  private autoTimer: ReturnType<typeof setTimeout> | undefined;
  private postTimer: ReturnType<typeof setTimeout> | undefined;
  /** By document URI. */
  private readonly failures = new Map<string, Failure[]>();
  private readonly highlight = vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    backgroundColor: 'rgba(229, 57, 53, 0.14)',
    overviewRulerColor: new vscode.ThemeColor('editorOverviewRuler.errorForeground'),
    overviewRulerLane: vscode.OverviewRulerLane.Right,
  });
  private readonly disposables: vscode.Disposable[] = [this.highlight];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly log: vscode.LogOutputChannel,
  ) {
    this.disposables.push(
      vscode.window.registerWebviewViewProvider(TestsView.viewId, this, { webviewOptions: { retainContextWhenHidden: true } }),
      vscode.window.onDidChangeVisibleTextEditors(() => this.paint()),
      vscode.workspace.onDidChangeTextDocument((e) => this.onEdit(e)),
      vscode.workspace.onDidSaveTextDocument((document) => document.uri.scheme === 'file' && this.runSoon()),
    );
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: ['dist', 'media', 'icons'].map((d) => vscode.Uri.joinPath(this.extensionUri, d)) };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage((message: FromTestsWebview) => void this.onMessage(message));
    view.onDidDispose(() => (this.view = undefined));
  }

  /** Shows a new run, in place of the one before, which stays in the history. */
  begin(actions: RunActions): void {
    clearTimeout(this.autoTimer);
    this.shown = { id: ++this.count, actions, tests: new Map(), output: '', running: true, stopped: false, notRun: false, started: new Date() };
    this.runs = [...this.runs, this.shown].slice(-MAX_RUNS);
    this.post();
    void this.reveal();
  }

  /** Adds tests, or changes them. */
  update(actions: RunActions, tests: readonly ShownTest[]): void {
    const run = this.runOf(actions);
    if (!run) {
      return;
    }
    for (const test of tests) {
      run.tests.set(test.row.id, test);
      const key = test.uri.toString();
      const others = (this.failures.get(key) ?? []).filter((failure) => failure.id !== test.row.id);
      if (test.row.state === 'failed' && test.result?.line !== undefined) {
        others.push({ id: test.row.id, line: test.result.line, message: test.result.message ?? '' });
      }
      this.failures.set(key, others);
    }
    this.paint();
    this.postSoon();
  }

  /** What the command wrote. */
  write(actions: RunActions, text: string): void {
    const run = this.runOf(actions);
    if (run && text) {
      run.output = (run.output + text).slice(-MAX_OUTPUT);
      if (run === this.shown) {
        this.send({ type: 'output', id: run.id, text, all: false });
      }
    }
  }

  /** The command failed, and no failed test explains it: its output says why. */
  notRun(actions: RunActions): void {
    const run = this.runOf(actions);
    if (run && stateOf(run.tests) !== 'failed') {
      run.notRun = true;
      run.tests.forEach((test) => test.row.state === 'running' && (test.row = { ...test.row, state: 'skipped' }));
    }
  }

  end(actions: RunActions, stopped: boolean): void {
    const run = this.runOf(actions);
    if (run) {
      run.running = false;
      run.stopped = stopped;
      run.selected = [...run.tests.values()].find((test) => test.row.state === 'failed')?.row.id;
      this.post();
    }
  }

  async reveal(): Promise<void> {
    try {
      await vscode.commands.executeCommand(`${TestsView.viewId}.focus`, { preserveFocus: true });
    } catch (error) {
      this.log.error(`The Tests tool window did not open: ${String(error)}`);
    }
  }

  /** The run as the webview shows it. */
  model(): TestRunModel {
    const run = this.shown;
    const rows = [...(run?.tests.values() ?? [])].map((test) => test.row);
    const modules = new Set(rows.map((row) => row.parents[0]?.id));
    return {
      id: run?.id ?? 0,
      name: run?.actions.name ?? '',
      running: run?.running ?? false,
      stopped: run?.stopped ?? false,
      notRun: run?.notRun ?? false,
      selected: run?.selected,
      tests: modules.size > 1 ? rows : rows.map((row) => ({ ...row, parents: row.parents.slice(1) })),
      autoTest: this.autoTest,
      history: [...this.runs].reverse().map(({ id, actions, tests, running, notRun, started }) => ({ id, name: actions.name, state: running ? 'running' : notRun ? 'failed' : stateOf(tests), time: started.toLocaleTimeString(language(), { hour: '2-digit', minute: '2-digit' }) })),
    };
  }

  private runOf(actions: RunActions): Run | undefined {
    return this.runs.find((run) => run.actions === actions);
  }

  /** The highlighted lines of a file. */
  failedLines(uri: vscode.Uri): number[] {
    return (this.failures.get(uri.toString()) ?? []).map((failure) => failure.line);
  }

  private post(): void {
    clearTimeout(this.postTimer);
    this.postTimer = undefined;
    this.send({ type: 'run', run: this.model() });
  }

  /** A folder run ends hundreds of tests in a row. */
  private postSoon(): void {
    this.postTimer ??= setTimeout(() => this.post(), 100);
  }

  private postAll(): void {
    this.post();
    if (this.shown) {
      this.send({ type: 'output', id: this.shown.id, text: this.shown.output, all: true });
    }
  }

  /** Auto-test: the run shown starts again, once it is over. */
  private runSoon(): void {
    clearTimeout(this.autoTimer);
    if (this.autoTest && this.shown) {
      this.autoTimer = setTimeout(() => (this.shown?.running ? this.runSoon() : this.shown?.actions.rerun()), AUTO_TEST_MS);
    }
  }

  private send(message: ToTestsWebview): void {
    void this.view?.webview.postMessage(message);
  }

  private async onMessage(message: FromTestsWebview): Promise<void> {
    switch (message.type) {
      case 'ready':
        this.postAll();
        break;
      case 'select':
        this.sendDetail(message.id, message.tests);
        break;
      case 'open':
        await this.open(message.id);
        break;
      case 'link':
        await this.follow(message.target, message.test);
        break;
      case 'rerun':
        this.shown?.actions.rerun();
        break;
      case 'rerunFailed':
        this.shown?.actions.rerun([...this.shown.tests.values()].filter((test) => test.row.state === 'failed').map((test) => test.row.id));
        break;
      case 'stop':
        this.shown?.actions.stop();
        break;
      case 'autoTest':
        this.autoTest = message.on;
        this.post();
        break;
      case 'show':
        this.shown = this.runs.find((run) => run.id === message.id) ?? this.shown;
        this.postAll();
        break;
    }
  }

  /** The line that failed, where the edits moved it, else the test. */
  async open(id: string): Promise<void> {
    const test = this.shown?.tests.get(id);
    if (test) {
      const failure = this.failures.get(test.uri.toString())?.find((f) => f.id === id);
      await this.show(test.uri, failure?.line ?? (test.row.state === 'failed' ? test.result?.line : undefined) ?? test.line);
    }
  }

  private async show(uri: vscode.Uri, line: number): Promise<void> {
    const document = await vscode.workspace.openTextDocument(uri);
    const { firstNonWhitespaceCharacterIndex: column, lineNumber } = document.lineAt(Math.min(line, document.lineCount - 1));
    const at = new vscode.Position(lineNumber, column);
    const editor = await vscode.window.showTextDocument(document, { selection: new vscode.Range(at, at) });
    editor.revealRange(new vscode.Range(at, at), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }

  private sendDetail(id: string, ids: readonly string[]): void {
    const tests = ids.map((test) => this.shown?.tests.get(test)).filter((test) => test !== undefined);
    const said = tests.map(({ result }) => [result?.output, result?.stack ?? result?.message].filter(Boolean).join('\n'));
    const only = tests.length === 1 ? tests[0].result : undefined;
    this.send({ type: 'detail', detail: { id, expected: only?.expected, actual: only?.actual, text: said.filter(Boolean).join('\n\n') } });
  }

  /** Opens a file of a stack trace. `id`: the test that wrote it. */
  private async follow({ file, java, line }: FrameTarget, id: string | undefined): Promise<void> {
    const tests = [...(this.shown?.tests.values() ?? [])];
    const near = tests.find((test) => test.row.id === id) ?? tests[0];
    const uri = java ? await javaFile(file, near) : [file, path.join(near?.dir ?? '', file)].filter((f) => path.isAbsolute(f) && existsSync(f)).map((f) => vscode.Uri.file(f))[0];
    if (uri) {
      await this.show(uri, line);
    } else {
      void vscode.window.showInformationMessage(t('{0} is not in the project', path.basename(file)));
    }
  }

  private onEdit(event: vscode.TextDocumentChangeEvent): void {
    const key = event.document.uri.toString();
    const failures = this.failures.get(key);
    if (!failures?.length || event.contentChanges.length === 0) {
      return;
    }
    // VS Code gives the changes from the last one of the file to the first.
    for (const { range, text } of event.contentChanges) {
      for (const failure of [...failures]) {
        const line = lineAfter(failure.line, { start: range.start, end: range.end, text });
        if (line === undefined) {
          failures.splice(failures.indexOf(failure), 1);
        } else {
          failure.line = line;
        }
      }
    }
    this.paint();
  }

  private paint(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      const failures = (this.failures.get(editor.document.uri.toString()) ?? []).filter((failure) => failure.line < editor.document.lineCount);
      editor.setDecorations(
        this.highlight,
        // VS Code writes the message at the end of the line.
        failures.map(({ line, message }) => ({ range: editor.document.lineAt(line).range, hoverMessage: new vscode.MarkdownString().appendCodeblock(message, 'text') })),
      );
    }
  }

  private html(webview: vscode.Webview): string {
    const nonce = randomBytes(16).toString('base64');
    const uri = (...segments: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, ...segments));
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; font-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${t('Tests')}</title>
<link rel="stylesheet" href="${uri('media', 'product-icons.css')}">
<link rel="stylesheet" href="${uri('media', 'tests.css')}">
</head>
<body data-vscode-context='{"preventDefaultContextMenuItems": true}' data-lang="${language()}">
<div id="app"></div>
<script nonce="${nonce}" src="${uri('dist', 'webview', 'tests.js')}"></script>
</body>
</html>`;
  }

  dispose(): void {
    clearTimeout(this.autoTimer);
    clearTimeout(this.postTimer);
    this.disposables.forEach((d) => d.dispose());
  }
}
