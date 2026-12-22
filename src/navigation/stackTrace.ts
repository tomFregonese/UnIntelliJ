import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import type { FileIndex, IndexedFile } from '../search/fileIndex';
import { foldLibraries, Frame, parseTraces, SourceFinder, Trace } from './stackTraceLogic';

const VIEW = 'unintellij.stackTrace';

interface Located {
  frame: Frame;
  file?: IndexedFile;
}
type Node = { kind: 'trace'; trace: Trace; children: Node[] } | { kind: 'folded'; children: Node[] } | ({ kind: 'frame' } & Located);

/**
 * IntelliJ's Analyze Stack Trace or Thread Dump: a trace copied from a log, a ticket or a browser
 * shown as a tree at the bottom, where a click on a frame of the project opens its source.
 */
export class StackTraceView implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private roots: Node[] = [];
  private readonly disposables: vscode.Disposable[];

  constructor(private readonly files: FileIndex) {
    this.disposables = [
      this.changed,
      vscode.window.createTreeView(VIEW, { treeDataProvider: this }),
      vscode.commands.registerCommand('unintellij.analyzeStackTrace', () => this.analyze()),
      vscode.commands.registerCommand('unintellij.stackTrace.open', (node: Located) => this.open(node)),
    ];
  }

  /** The trace selected in the editor (a log file), else the one in the clipboard. */
  private async analyze(): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    const selected = editor && !editor.selection.isEmpty ? parseTraces(editor.document.getText(editor.selection)) : [];
    const traces = selected.length > 0 ? selected : parseTraces(await vscode.env.clipboard.readText());
    if (traces.length === 0) {
      void vscode.window.showInformationMessage(t('No stack trace found: copy one, or select it in the editor, then run this action again.'));
      return;
    }
    const finder = new SourceFinder(await this.files.files(false));
    this.roots = traces.map((trace) => {
      const located = trace.frames.map((frame): Located => ({ frame, file: frame.path ? finder.find(frame.path) : undefined }));
      const leaf = (l: Located): Node => ({ kind: 'frame', ...l });
      const rows = foldLibraries(located, (l) => l.file !== undefined);
      return { kind: 'trace', trace, children: rows.map((row): Node => ('folded' in row ? { kind: 'folded', children: row.folded.map(leaf) } : leaf(row.frame))) };
    });
    await vscode.commands.executeCommand('setContext', 'unintellij.stackTrace', true);
    this.changed.fire();
    await vscode.commands.executeCommand(`${VIEW}.focus`);
  }

  getChildren(node?: Node): Node[] {
    return node ? (node.kind === 'frame' ? [] : node.children) : this.roots;
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if (node.kind === 'trace') {
      const item = new vscode.TreeItem(node.trace.title || t('Stack Trace'), vscode.TreeItemCollapsibleState.Expanded);
      item.iconPath = new vscode.ThemeIcon(node.trace.title.startsWith('"') ? 'list-tree' : 'error');
      item.tooltip = node.trace.header;
      return item;
    }
    if (node.kind === 'folded') {
      const item = new vscode.TreeItem('', vscode.TreeItemCollapsibleState.Collapsed);
      item.description = t('<{0} internal lines>', node.children.length);
      return item;
    }
    // Library frames in the dimmed color of descriptions, like IntelliJ's gray ones.
    const item = new vscode.TreeItem(node.file ? node.frame.text : '');
    item.description = node.file ? undefined : node.frame.text;
    item.tooltip = node.file ? vscode.workspace.asRelativePath(node.file.uri) : node.frame.text;
    if (node.file) {
      item.command = { command: 'unintellij.stackTrace.open', title: t('Jump to Source'), arguments: [{ frame: node.frame, file: node.file } satisfies Located] };
    }
    return item;
  }

  private async open({ frame, file }: Located): Promise<void> {
    if (file) {
      const position = new vscode.Position((frame.line ?? 1) - 1, (frame.column ?? 1) - 1);
      await vscode.window.showTextDocument(file.uri, { selection: new vscode.Range(position, position), preserveFocus: true, preview: true });
    }
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
