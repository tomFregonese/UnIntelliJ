import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { shortcutFor } from '../search/actions';
import { Bookmark, DIGITS, movedLine, toggleBookmark } from './bookmarksLogic';

const KEY = 'bookmarks';
const VIEW = 'unintellij.bookmarks';

/** IntelliJ's bookmarks: gutter icons, popup, tool window, kept per workspace. */
export class Bookmarks implements vscode.TreeDataProvider<Bookmark>, vscode.Disposable {
  private bookmarks: Bookmark[];
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly view: vscode.TreeView<Bookmark>;
  /** Gutter icon of the anonymous bookmarks ('') and of each mnemonic. */
  private readonly decorations = new Map<string, vscode.TextEditorDecorationType>();
  private readonly disposables: vscode.Disposable[];

  constructor(private readonly context: vscode.ExtensionContext) {
    this.bookmarks = context.workspaceState.get<Bookmark[]>(KEY, []);
    this.view = vscode.window.createTreeView(VIEW, { treeDataProvider: this });
    this.disposables = [
      this.changed,
      this.view,
      vscode.commands.registerCommand('unintellij.bookmarks.toggle', (gutter?: { lineNumber?: number }) => this.toggle(undefined, gutter?.lineNumber)),
      vscode.commands.registerCommand('unintellij.bookmarks.toggleMnemonic', () => this.pickMnemonic()),
      vscode.commands.registerCommand('unintellij.bookmarks.toggleDigit', (digit: string) => this.toggle(digit)),
      vscode.commands.registerCommand('unintellij.bookmarks.goToDigit', (digit: string) => this.open(this.bookmarks.find((b) => b.mnemonic === digit))),
      vscode.commands.registerCommand('unintellij.bookmarks.show', () => this.showPopup()),
      vscode.commands.registerCommand('unintellij.bookmarks.activate', () => (this.bookmarks.length > 0 ? vscode.commands.executeCommand(`${VIEW}.focus`) : this.sayNone())),
      vscode.commands.registerCommand('unintellij.bookmarks.open', (bookmark: Bookmark) => this.open(bookmark)),
      vscode.commands.registerCommand('unintellij.bookmarks.remove', (bookmark?: Bookmark) => this.save(this.bookmarks.filter((b) => b !== (bookmark ?? this.view.selection[0])))),
      vscode.window.onDidChangeVisibleTextEditors(() => this.decorate()),
      vscode.workspace.onDidChangeTextDocument((e) => this.onEdit(e)),
      vscode.workspace.onDidRenameFiles((e) => this.onRename(e.files)),
    ];
    this.refresh();
  }

  /** The bookmarks, in the order they were added. */
  list(): readonly Bookmark[] {
    return this.bookmarks;
  }

  getChildren(parent?: Bookmark): Bookmark[] {
    return parent ? [] : this.bookmarks;
  }

  getTreeItem(bookmark: Bookmark): vscode.TreeItem {
    const item = new vscode.TreeItem(bookmark.text || t('(empty line)'));
    item.description = location(bookmark);
    item.tooltip = `${vscode.workspace.asRelativePath(vscode.Uri.parse(bookmark.uri))}:${bookmark.line + 1}`;
    item.iconPath = this.icon(bookmark.mnemonic);
    item.contextValue = 'bookmark';
    item.command = { command: 'unintellij.bookmarks.open', title: '', arguments: [bookmark] };
    return item;
  }

  private async toggle(mnemonic?: string, lineNumber?: number): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    if (!editor || editor.document.uri.scheme !== 'file') {
      return;
    }
    // The menu of the line numbers counts from 1.
    const line = lineNumber !== undefined ? lineNumber - 1 : editor.selection.active.line;
    await this.save(toggleBookmark(this.bookmarks, editor.document.uri.toString(), line, editor.document.lineAt(line).text, mnemonic));
  }

  private async pickMnemonic(): Promise<void> {
    const value = await vscode.window.showInputBox({
      title: t('Toggle Bookmark with Mnemonic'),
      prompt: t('A digit or a letter'),
      validateInput: (text) => (/^[0-9a-z]$/i.test(text) ? undefined : t('A digit or a letter')),
    });
    if (value) {
      await this.toggle(value.toUpperCase());
    }
  }

  private async showPopup(): Promise<void> {
    if (this.bookmarks.length === 0) {
      this.sayNone();
      return;
    }
    const remove = { iconPath: new vscode.ThemeIcon('close'), tooltip: t('Remove Bookmark') };
    const items = () => this.bookmarks.map((bookmark) => ({ label: `${bookmark.mnemonic ? `${bookmark.mnemonic}  ` : ''}${bookmark.text || t('(empty line)')}`, description: location(bookmark), iconPath: this.icon(bookmark.mnemonic), buttons: [remove], bookmark }));
    const popup = vscode.window.createQuickPick<ReturnType<typeof items>[number]>();
    popup.title = t('Bookmarks');
    popup.matchOnDescription = true;
    popup.items = items();
    popup.onDidTriggerItemButton(async ({ item }) => {
      await this.save(this.bookmarks.filter((b) => b !== item.bookmark));
      popup.items = items();
    });
    popup.onDidAccept(() => {
      const picked = popup.selectedItems[0];
      popup.hide();
      void this.open(picked?.bookmark);
    });
    popup.onDidHide(() => popup.dispose());
    popup.show();
  }

  private sayNone(): void {
    const key = shortcutFor('unintellij.bookmarks.toggle');
    void vscode.window.showInformationMessage(key ? t('No bookmarks yet: {0} adds one on the current line.', key) : t('No bookmarks yet.'));
  }

  private async open(bookmark: Bookmark | undefined): Promise<void> {
    if (!bookmark) {
      return;
    }
    const position = new vscode.Position(bookmark.line, 0);
    const editor = await vscode.window.showTextDocument(vscode.Uri.parse(bookmark.uri));
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(editor.selection, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }

  private onEdit({ document, contentChanges }: vscode.TextDocumentChangeEvent): void {
    const uri = document.uri.toString();
    if (contentChanges.length === 0 || !this.bookmarks.some((b) => b.uri === uri)) {
      return;
    }
    const next = this.bookmarks.flatMap((bookmark) => {
      if (bookmark.uri !== uri) {
        return [bookmark];
      }
      let line: number | undefined = bookmark.line;
      // From the bottom up: a change never moves the ones before it.
      for (const { range, text } of [...contentChanges].sort((a, b) => b.range.start.compareTo(a.range.start))) {
        line = line === undefined ? undefined : movedLine(line, { start: range.start, end: range.end, text });
      }
      return line === undefined || line >= document.lineCount ? [] : [{ ...bookmark, line, text: document.lineAt(line).text.trim() }];
    });
    if (JSON.stringify(next) !== JSON.stringify(this.bookmarks)) {
      void this.save(next);
    }
  }

  private onRename(files: readonly { oldUri: vscode.Uri; newUri: vscode.Uri }[]): void {
    const next = this.bookmarks.map((bookmark) => {
      const file = vscode.Uri.parse(bookmark.uri).path;
      const renamed = files.find(({ oldUri }) => file === oldUri.path || file.startsWith(`${oldUri.path}/`));
      return renamed ? { ...bookmark, uri: renamed.newUri.with({ path: renamed.newUri.path + file.slice(renamed.oldUri.path.length) }).toString() } : bookmark;
    });
    if (next.some((b, i) => b !== this.bookmarks[i])) {
      void this.save(next);
    }
  }

  private async save(next: Bookmark[]): Promise<void> {
    this.bookmarks = next;
    this.refresh();
    await this.context.workspaceState.update(KEY, next);
  }

  private refresh(): void {
    void vscode.commands.executeCommand('setContext', 'unintellij.hasBookmarks', this.bookmarks.length > 0);
    // `Ctrl+1` keeps its VS Code meaning until a bookmark has the digit.
    for (const digit of DIGITS) {
      void vscode.commands.executeCommand('setContext', `unintellij.bookmark${digit}`, this.bookmarks.some((b) => b.mnemonic === digit));
    }
    this.changed.fire();
    this.decorate();
  }

  private decorate(): void {
    for (const { mnemonic = '' } of this.bookmarks) {
      if (!this.decorations.has(mnemonic)) {
        const { light, dark } = this.icon(mnemonic || undefined);
        this.decorations.set(mnemonic, vscode.window.createTextEditorDecorationType({ light: { gutterIconPath: light }, dark: { gutterIconPath: dark }, gutterIconSize: '80%' }));
      }
    }
    for (const editor of vscode.window.visibleTextEditors) {
      const here = this.bookmarks.filter((b) => b.uri === editor.document.uri.toString() && b.line < editor.document.lineCount);
      for (const [mnemonic, type] of this.decorations) {
        editor.setDecorations(type, here.filter((b) => (b.mnemonic ?? '') === mnemonic).map((b) => new vscode.Range(b.line, 0, b.line, 0)));
      }
    }
  }

  private icon(mnemonic: string | undefined): { light: vscode.Uri; dark: vscode.Uri } {
    if (mnemonic === undefined) {
      const file = (theme: string) => vscode.Uri.joinPath(this.context.extensionUri, 'media', 'bookmarks', `bookmark-${theme}.svg`);
      return { light: file('light'), dark: file('dark') };
    }
    const letter = (fill: string) =>
      vscode.Uri.parse(
        `data:image/svg+xml;base64,${Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 14 14"><rect x="1" y="1" width="12" height="12" rx="2" fill="${fill}"/><text x="7" y="10.5" font-family="Inter, Segoe UI, sans-serif" font-size="10" font-weight="600" text-anchor="middle" fill="#1E1F22">${mnemonic}</text></svg>`,
        ).toString('base64')}`,
      );
    return { light: letter('#FFAF0F'), dark: letter('#F2C55C') };
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
    this.decorations.forEach((d) => d.dispose());
  }
}

function location(bookmark: Bookmark): string {
  return `${path.posix.basename(vscode.Uri.parse(bookmark.uri).path)}:${bookmark.line + 1}`;
}
