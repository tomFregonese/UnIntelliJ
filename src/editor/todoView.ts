import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { excludedGlobs } from '../search/excludes';
import { filesMatching } from '../search/ripgrep';
import { commentSyntax, findTodos, languageOfFile } from './todoLogic';

const VIEW = 'unintellij.todo';

interface TodoItem {
  uri: vscode.Uri;
  range: vscode.Range;
  text: string;
}
interface TodoFile {
  uri: vscode.Uri;
  items: TodoItem[];
}
type Node = TodoFile | TodoItem;

/** IntelliJ's TODO tool window: the TODO and FIXME comments of the project, by file. */
export class TodoView implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  private files = new Map<string, TodoFile>();
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly view: vscode.TreeView<Node>;
  private readonly disposables: vscode.Disposable[];
  private scan = 0;

  constructor() {
    this.view = vscode.window.createTreeView<Node>(VIEW, { treeDataProvider: this, showCollapseAll: true });
    this.disposables = [
      this.changed,
      this.view,
      this.view.onDidChangeVisibility(({ visible }) => visible && this.refresh()),
      vscode.commands.registerCommand('unintellij.todo.refresh', () => this.refresh()),
      vscode.workspace.onDidSaveTextDocument((document) => this.onSave(document)),
      vscode.workspace.onDidDeleteFiles(() => this.view.visible && this.refresh()),
      vscode.workspace.onDidRenameFiles(() => this.view.visible && this.refresh()),
    ];
    if (this.view.visible) {
      void this.refresh();
    }
  }

  getChildren(node?: Node): Node[] {
    return !node ? [...this.files.values()] : 'items' in node ? node.items : [];
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if ('items' in node) {
      const item = new vscode.TreeItem(node.uri, vscode.TreeItemCollapsibleState.Expanded);
      // A row that expands would get the icon of a folder.
      item.iconPath = vscode.ThemeIcon.File;
      const folder = path.posix.dirname(vscode.workspace.asRelativePath(node.uri));
      item.description = folder === '.' ? String(node.items.length) : `${folder}  ${node.items.length}`;
      return item;
    }
    const item = new vscode.TreeItem(node.text);
    item.description = `:${node.range.start.line + 1}`;
    item.iconPath = new vscode.ThemeIcon('checklist');
    item.command = { command: 'vscode.open', title: '', arguments: [node.uri, { selection: new vscode.Range(node.range.start, node.range.start) }] };
    return item;
  }

  /** Reads the whole project again. */
  async refresh(): Promise<void> {
    const scan = ++this.scan;
    await vscode.window.withProgress({ location: { viewId: VIEW } }, async () => {
      const globs = excludedGlobs(false);
      const found = (await Promise.all((vscode.workspace.workspaceFolders ?? []).map(({ uri }) => filesMatching(uri, '\\b(todo|fixme)\\b', globs)))).flat();
      const readable = found.filter((uri) => languageOfFile(uri.path)).sort((a, b) => a.path.localeCompare(b.path));
      const files = new Map<string, TodoFile>();
      for (let i = 0; i < readable.length && scan === this.scan; i += 50) {
        for (const file of await Promise.all(readable.slice(i, i + 50).map(readTodos))) {
          if (file.items.length > 0) {
            files.set(file.uri.toString(), file);
          }
        }
      }
      // A newer reading has started meanwhile: it has the last word.
      if (scan === this.scan) {
        this.files = files;
        this.show();
      }
    });
  }

  private onSave(document: vscode.TextDocument): void {
    // Hidden, the view is read again when it shows.
    if (!this.view.visible || !vscode.workspace.getWorkspaceFolder(document.uri)) {
      return;
    }
    const key = document.uri.toString();
    const items = todosIn(document.uri, document.getText());
    if (items.length > 0 && !this.files.has(key)) {
      void this.refresh(); // In its place in the order, unless the project excludes it.
      return;
    }
    if (items.length > 0) {
      this.files.set(key, { uri: document.uri, items });
    } else if (!this.files.delete(key)) {
      return;
    }
    this.show();
  }

  private show(): void {
    const files = [...this.files.values()];
    const count = files.reduce((sum, file) => sum + file.items.length, 0);
    this.view.description = count > 0 ? t('{0} in {1} files', String(count), String(files.length)) : undefined;
    this.view.message = count > 0 ? undefined : t('No TODO or FIXME comments in the project.');
    this.changed.fire();
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

async function readTodos(uri: vscode.Uri): Promise<TodoFile> {
  const text = await vscode.workspace.fs.readFile(uri).then(
    (bytes) => Buffer.from(bytes).toString('utf8'),
    () => '', // Deleted since the search.
  );
  return { uri, items: todosIn(uri, text) };
}

function todosIn(uri: vscode.Uri, text: string): TodoItem[] {
  const syntax = commentSyntax(languageOfFile(uri.path) ?? '');
  if (!syntax) {
    return [];
  }
  let line = 0;
  let lineStart = 0;
  return findTodos(text, syntax).map(([start, end]) => {
    for (let next = text.indexOf('\n', lineStart); next >= 0 && next < start; next = text.indexOf('\n', lineStart)) {
      line++;
      lineStart = next + 1;
    }
    return { uri, range: new vscode.Range(line, start - lineStart, line, end - lineStart), text: text.slice(start, end) };
  });
}
