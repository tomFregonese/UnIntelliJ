import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { language, t } from '../i18n/i18n';
import type { TestResult } from './results';
import { lineAfter, stackFrames } from './testsLogic';
import type { FromTestsWebview, TestRow, TestRunModel, ToTestsWebview } from './testsProtocol';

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

const NOT_SOURCES = '**/{node_modules,target,dist,build,out,.angular}/**';

/**
 * IntelliJ's test results, in the bottom panel: tests by module and class, error of the selected one, double
 * click to the line that failed. VS Code's own Test Results tab cannot open that line. The failed lines are
 * highlighted in the editor until they are changed or the test runs again.
 */
export class TestsView implements vscode.WebviewViewProvider, vscode.Disposable {
  static readonly viewId = 'unintellij.tests';
  private view: vscode.WebviewView | undefined;
  private readonly tests = new Map<string, ShownTest>();
  private running = false;
  private selected: string | undefined;
  private actions: RunActions | undefined;
  /** By document URI. */
  private readonly failures = new Map<string, Failure[]>();
  private readonly links = new Map<string, vscode.Location[]>();
  private readonly highlight = vscode.window.createTextEditorDecorationType({
    isWholeLine: true,
    backgroundColor: 'rgba(229, 57, 53, 0.14)',
    overviewRulerColor: new vscode.ThemeColor('editorOverviewRuler.errorForeground'),
    overviewRulerLane: vscode.OverviewRulerLane.Right,
    after: { color: new vscode.ThemeColor('editorError.foreground'), margin: '0 0 0 3em', fontStyle: 'italic' },
  });
  private readonly disposables: vscode.Disposable[] = [this.highlight];

  constructor(private readonly extensionUri: vscode.Uri) {
    this.disposables.push(
      vscode.window.registerWebviewViewProvider(TestsView.viewId, this, { webviewOptions: { retainContextWhenHidden: true } }),
      vscode.window.onDidChangeVisibleTextEditors(() => this.paint()),
      vscode.workspace.onDidChangeTextDocument((e) => this.onEdit(e)),
    );
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: ['dist', 'media', 'icons'].map((d) => vscode.Uri.joinPath(this.extensionUri, d)) };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage((message: FromTestsWebview) => void this.onMessage(message));
    view.onDidDispose(() => (this.view = undefined));
  }

  /** A new run takes the place of the one shown. */
  begin(actions: RunActions): void {
    this.actions = actions;
    this.running = true;
    this.selected = undefined;
    this.tests.clear();
    this.links.clear();
    this.post();
  }

  /** Whether the run shown is this one: a run started meanwhile took its place. */
  shows(actions: RunActions): boolean {
    return this.actions === actions;
  }

  /** Adds tests, or changes them. */
  update(tests: readonly ShownTest[]): void {
    for (const test of tests) {
      this.tests.set(test.row.id, test);
      const key = test.uri.toString();
      const others = (this.failures.get(key) ?? []).filter((failure) => failure.id !== test.row.id);
      if (test.row.state === 'failed' && test.result?.line !== undefined) {
        others.push({ id: test.row.id, line: test.result.line, message: test.result.message ?? '' });
      }
      this.failures.set(key, others);
    }
    this.paint();
    this.post();
  }

  end(): void {
    this.running = false;
    this.selected = [...this.tests.values()].find((test) => test.row.state === 'failed')?.row.id;
    this.post();
  }

  async reveal(): Promise<void> {
    await vscode.commands.executeCommand(`${TestsView.viewId}.focus`, { preserveFocus: true });
  }

  /** The run as the webview shows it. */
  model(): TestRunModel {
    const rows = [...this.tests.values()].map((test) => test.row);
    const modules = new Set(rows.map((row) => row.parents[0]?.id));
    return { running: this.running, selected: this.selected, tests: modules.size > 1 ? rows : rows.map((row) => ({ ...row, parents: row.parents.slice(1) })) };
  }

  /** The highlighted lines of a file. */
  failedLines(uri: vscode.Uri): number[] {
    return (this.failures.get(uri.toString()) ?? []).map((failure) => failure.line);
  }

  private post(): void {
    this.send({ type: 'run', run: this.model() });
  }

  private send(message: ToTestsWebview): void {
    void this.view?.webview.postMessage(message);
  }

  private async onMessage(message: FromTestsWebview): Promise<void> {
    switch (message.type) {
      case 'ready':
        this.post();
        break;
      case 'select':
        await this.sendDetail(message.id);
        break;
      case 'open':
        await this.open(message.id);
        break;
      case 'link': {
        const location = this.links.get(message.id)?.[message.index];
        if (location) {
          await this.show(location.uri, location.range.start.line);
        }
        break;
      }
      case 'rerun':
        this.actions?.rerun();
        break;
      case 'rerunFailed':
        this.actions?.rerun([...this.tests.values()].filter((test) => test.row.state === 'failed').map((test) => test.row.id));
        break;
      case 'stop':
        this.actions?.stop();
        break;
    }
  }

  /** The line that failed, where the edits moved it, else the test. */
  async open(id: string): Promise<void> {
    const test = this.tests.get(id);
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

  private async sendDetail(id: string): Promise<void> {
    const test = this.tests.get(id);
    if (!test) {
      return;
    }
    const { message, expected, actual, output } = test.result ?? {};
    const found = await Promise.all(
      stackFrames(message ?? '').map(async (frame) => {
        const uri = frame.java ? await this.javaFile(frame.file, test) : [frame.file, path.join(test.dir, frame.file)].filter((file) => path.isAbsolute(file) && existsSync(file)).map((file) => vscode.Uri.file(file))[0];
        return uri && { start: frame.start, end: frame.end, location: new vscode.Location(uri, new vscode.Position(frame.line, 0)) };
      }),
    );
    if (this.tests.get(id) !== test) {
      return;
    }
    const links = found.filter((link) => link !== undefined);
    this.links.set(
      id,
      links.map((link) => link.location),
    );
    this.send({ type: 'detail', detail: { id, message, expected, actual, output, links: links.map(({ start, end }) => ({ start, end })) } });
  }

  /** A source file from its package: the test itself, or a file of the project; libraries are not found. */
  private async javaFile(file: string, test: ShownTest): Promise<vscode.Uri | undefined> {
    if (test.uri.path.endsWith(`/${file}`)) {
      return test.uri;
    }
    const files = await vscode.workspace.findFiles(`**/${file}`, NOT_SOURCES, 5);
    return files.find((uri) => uri.fsPath.startsWith(test.dir + path.sep)) ?? files[0];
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
        failures.map(({ line, message }) => {
          const first = message.split('\n')[0].replace(/^(?:[\w$]+\.)+(?=[A-Z]\w*(?:Error|Exception|Failure)\b)/, '');
          const hover = new vscode.MarkdownString().appendCodeblock(message, 'text');
          return { range: editor.document.lineAt(line).range, hoverMessage: hover, renderOptions: { after: { contentText: first.length > 160 ? `${first.slice(0, 160)}…` : first } } };
        }),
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
    this.disposables.forEach((d) => d.dispose());
  }
}
