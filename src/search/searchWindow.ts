import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { language, t } from '../i18n/i18n';
import { TypedText } from './typedText';
import type { SearchItem } from './searchEverywhere';
import type { FromSearchPage, SearchChrome, SearchRow, ToSearchPage } from './searchProtocol';

const OPENING_CONTEXT_KEY = 'unintellij.searchEverywhereOpening';
const VIEW_TYPE = 'unintellij.searchEverywhere';
const SCHEME = 'unintellij-search';
/** The editor group in the middle of the window, where VS Code shows its own settings. */
const MODAL_GROUP = -4;
/** First version of VS Code that opens the editor of an extension there. */
const FIRST_VERSION = [1, 113] as const;
const SIZE_KEY = 'searchEverywhere.size';
const DEFAULT_SIZE = { width: 720, height: 600 };
/** Title bar and borders that VS Code draws around the page. */
const FRAME = { width: 2, height: 34 };
/** How long to wait for the editor to be the active one again once the window is closed. */
const REFOCUS_MS = 500;

/** A page that has not started by then never will: VS Code opened something else, or nothing. */
const START_MS = 3000;

/** What Search Everywhere needs of its popup: VS Code's Quick Pick, or {@link SearchWindow}. */
export interface SearchPopup {
  value: string;
  title: string | undefined;
  placeholder: string | undefined;
  buttons: readonly vscode.QuickInputButton[];
  busy: boolean;
  items: readonly SearchItem[];
  activeItems: readonly SearchItem[];
  readonly selectedItems: readonly SearchItem[];
  readonly onDidChangeValue: vscode.Event<string>;
  readonly onDidAccept: vscode.Event<void>;
  readonly onDidTriggerItemButton: vscode.Event<{ item: SearchItem }>;
  readonly onDidTriggerButton: vscode.Event<vscode.QuickInputButton>;
  readonly onDidHide: vscode.Event<unknown>;
  show(): void;
  /** Resolves once the editor behind is the active one again. */
  hide(): void | Promise<void>;
  dispose(): void;
}

export interface SearchWindowActions {
  switchTab(tab: string): void;
  cycleTab(delta: 1 | -1): void;
  setNonProject(include: boolean): void;
  find(): void;
}

function isSupported(): boolean {
  const [major, minor] = vscode.version.split('.').map(Number);
  return (major > FIRST_VERSION[0] || (major === FIRST_VERSION[0] && minor >= FIRST_VERSION[1])) && vscode.workspace.getConfiguration('workbench.editor').get('useModal') !== 'off';
}

/**
 * Opens Search Everywhere in a page of ours in the middle of the window, which looks like IntelliJ's popup: VS Code's
 * Quick Pick has no row background. The page is a custom editor, the only one that VS Code opens there, on a file that
 * exists only for that.
 */
export class SearchWindows implements vscode.Disposable {
  private opening: SearchWindow | undefined;
  private readonly files = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  private readonly disposables: vscode.Disposable[] = [];
  /** VS Code writes the folder of the file after the title: a no-break space, not seen. */
  readonly uri = vscode.Uri.from({ scheme: SCHEME, path: '\u00a0/search' });

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly log: vscode.LogOutputChannel,
  ) {
    const readOnly = () => {
      throw vscode.FileSystemError.NoPermissions(this.uri);
    };
    this.disposables.push(
      this.files,
      vscode.workspace.registerFileSystemProvider(
        SCHEME,
        {
          onDidChangeFile: this.files.event,
          watch: () => new vscode.Disposable(() => undefined),
          stat: () => ({ type: vscode.FileType.File, ctime: 0, mtime: 0, size: 0 }),
          readFile: () => new Uint8Array(),
          readDirectory: () => [],
          createDirectory: readOnly,
          writeFile: readOnly,
          delete: readOnly,
          rename: readOnly,
        },
        { isReadonly: true },
      ),
      vscode.window.registerCustomEditorProvider(
        VIEW_TYPE,
        {
          openCustomDocument: (uri) => ({ uri, dispose: () => undefined }),
          resolveCustomEditor: (_document, panel) => {
            const window = this.opening;
            this.opening = undefined;
            if (window) {
              window.attach(panel);
            } else {
              panel.dispose(); // not opened by a search
            }
          },
        },
        { supportsMultipleEditorsPerDocument: false },
      ),
    );
  }

  /** The window, or undefined where VS Code has none: an older version, or the user turned it off. */
  create(actions: SearchWindowActions, onFailure: (value: string) => void): SearchWindow | undefined {
    return isSupported() ? new SearchWindow(this, this.context.extensionUri, actions, onFailure) : undefined;
  }

  async open(window: SearchWindow): Promise<void> {
    this.opening = window;
    const size = this.context.globalState.get(SIZE_KEY, DEFAULT_SIZE);
    // VS Code's own command: `vscode.openWith` cannot name this group.
    await vscode.commands.executeCommand('_workbench.openWith', this.uri, VIEW_TYPE, [MODAL_GROUP, { modal: { size, maximized: false } }]);
  }

  /** The window did not open as it should: what VS Code may have opened in its place is closed. */
  async giveUp(reason: string): Promise<void> {
    this.opening = undefined;
    this.log.warn(`Search Everywhere: no window in this VS Code, Quick Pick used instead: ${reason}`);
    const tabs = vscode.window.tabGroups.all.flatMap((group) => group.tabs);
    await vscode.window.tabGroups.close(tabs.filter(({ input }) => (input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputText) && input.uri.scheme === SCHEME));
  }

  /** A deleted file leaves the closed editors and the history: Reopen Closed Tab must not bring the search back. */
  forget(): void {
    this.files.fire([{ type: vscode.FileChangeType.Deleted, uri: this.uri }]);
  }

  saveSize(size: { width: number; height: number }): void {
    void this.context.globalState.update(SIZE_KEY, size);
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

const isSeparator = (item: SearchItem): boolean => item.kind === vscode.QuickPickItemKind.Separator;

export class SearchWindow implements SearchPopup {
  private panel: vscode.WebviewPanel | undefined;
  private ready = false;
  private closed = false;
  private starting: ReturnType<typeof setTimeout> | undefined;
  private version = 0;
  private readonly fields: vscode.QuickInput[] = [];
  private typed = new TypedText('');
  private flushing = false;
  private rows: readonly SearchItem[] = [];
  private active: SearchItem | undefined;
  /** The last lists sent, by version: a click may be on the one just replaced. */
  private readonly sent = new Map<number, readonly SearchItem[]>();
  private chromeShown: SearchChrome | undefined;
  private isBusy = false;
  private size: { width: number; height: number } | undefined;
  private readonly hadEditor = vscode.window.activeTextEditor !== undefined;
  private readonly changeValue = new vscode.EventEmitter<string>();
  private readonly accept = new vscode.EventEmitter<void>();
  private readonly triggerItemButton = new vscode.EventEmitter<{ item: SearchItem }>();
  private readonly triggerButton = new vscode.EventEmitter<vscode.QuickInputButton>();
  private readonly didHide = new vscode.EventEmitter<void>();
  readonly onDidChangeValue = this.changeValue.event;
  readonly onDidAccept = this.accept.event;
  readonly onDidTriggerItemButton = this.triggerItemButton.event;
  readonly onDidTriggerButton = this.triggerButton.event;
  readonly onDidHide = this.didHide.event;
  value = '';
  // The page has its own tabs and buttons instead: see `chrome`.
  title: string | undefined;
  buttons: readonly vscode.QuickInputButton[] = [];
  placeholder: string | undefined;

  constructor(
    private readonly windows: SearchWindows,
    private readonly extensionUri: vscode.Uri,
    private readonly actions: SearchWindowActions,
    private readonly onFailure: (value: string) => void,
  ) {}

  get items(): readonly SearchItem[] {
    return this.rows;
  }

  set items(items: readonly SearchItem[]) {
    this.rows = items;
    this.active = items.find((item) => !isSeparator(item));
    this.flushSoon();
  }

  get activeItems(): readonly SearchItem[] {
    return this.active ? [this.active] : [];
  }

  set activeItems(items: readonly SearchItem[]) {
    this.active = items[0];
    this.flushSoon();
  }

  get selectedItems(): readonly SearchItem[] {
    return this.activeItems;
  }

  get busy(): boolean {
    return this.isBusy;
  }

  set busy(busy: boolean) {
    this.isBusy = busy;
    this.post({ type: 'busy', busy });
  }

  set chrome(chrome: SearchChrome) {
    this.chromeShown = chrome;
    this.post({ type: 'chrome', chrome });
  }

  show(): void {
    this.typed = new TypedText(this.value);
    void vscode.commands.executeCommand('setContext', OPENING_CONTEXT_KEY, true);
    this.showField();
    this.starting = setTimeout(() => void this.fail('the page did not start'), START_MS);
    this.windows.open(this).catch((error: unknown) => this.fail(String(error)));
  }

  /**
   * A field of VS Code takes what is typed until the page has the focus. Called again each time VS Code gives the focus
   * to the window it is opening, whose page does not take letters yet.
   */
  private showField(): void {
    // Not an input box, which writes a line of help below. Its selection exists at runtime, not yet in the typings.
    const field = vscode.window.createQuickPick() as vscode.QuickPick<vscode.QuickPickItem> & { valueSelection: [number, number] };
    this.fields.push(field);
    const part = this.typed.part();
    field.ignoreFocusOut = true;
    field.placeholder = this.chromeShown?.placeholder;
    field.value = part.initial;
    field.valueSelection = [part.selected ? 0 : part.initial.length, part.initial.length];
    field.onDidChangeValue((value) => {
      if (value !== part.value) { // else the text put there above
        this.typed.change(part, value);
        this.typedMore();
      }
    });
    field.onDidAccept(() => this.active && this.accept.fire());
    field.onDidHide(() => field === this.fields.at(-1) && void this.hide()); // Escape
    field.show();
  }

  /** A letter typed while nothing has the focus, just when VS Code opens the window: see the keybindings. */
  type(letter: string): void {
    this.typed.type(letter);
    this.typedMore();
  }

  private typedMore(): void {
    this.value = this.typed.text;
    this.changeValue.fire(this.value);
  }

  private closeFields(): void {
    void vscode.commands.executeCommand('setContext', OPENING_CONTEXT_KEY, false);
    this.fields.splice(0).forEach((field) => field.dispose());
  }

  private async fail(reason: string): Promise<void> {
    if (!this.closed && !this.ready) {
      clearTimeout(this.starting);
      this.closeFields();
      await this.windows.giveUp(reason).catch(() => undefined);
      this.onFailure(this.value);
    }
  }

  attach(panel: vscode.WebviewPanel): void {
    if (this.closed) {
      panel.dispose();
      return;
    }
    this.panel = panel;
    panel.title = t('Search Everywhere');
    panel.webview.options = { enableScripts: true, localResourceRoots: ['dist', 'media', 'icons'].map((d) => vscode.Uri.joinPath(this.extensionUri, d)) };
    panel.webview.onDidReceiveMessage((message: FromSearchPage) => this.onMessage(message));
    panel.onDidDispose(() => {
      this.panel = undefined;
      this.end();
    });
    panel.webview.html = this.html(panel.webview);
    this.showField();
  }

  async hide(): Promise<void> {
    const { panel } = this;
    this.end();
    if (!panel) {
      return;
    }
    panel.dispose();
    if (this.hadEditor && !vscode.window.activeTextEditor) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => done(), REFOCUS_MS);
        const listener = vscode.window.onDidChangeActiveTextEditor((editor) => editor && done());
        const done = (): void => {
          clearTimeout(timer);
          listener.dispose();
          resolve();
        };
      });
    }
  }

  dispose(): void {
    void this.hide();
  }

  private end(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    clearTimeout(this.starting);
    this.closeFields();
    if (this.size) {
      this.windows.saveSize(this.size);
    }
    this.didHide.fire();
    // Once VS Code has closed it: what is forgotten before comes back.
    setTimeout(() => this.windows.forget(), 200);
  }

  private onMessage(message: FromSearchPage): void {
    switch (message.type) {
      case 'ready':
        this.ready = true;
        clearTimeout(this.starting);
        this.closeFields();
        this.post({ type: 'open', value: this.value, typed: this.typed.any, chrome: this.chromeShown! });
        this.post({ type: 'busy', busy: this.isBusy });
        this.flush();
        break;
      case 'value':
        this.value = message.value;
        this.changeValue.fire(message.value);
        break;
      case 'active':
        if (message.version === this.version) {
          this.active = this.rows[message.index];
        }
        break;
      case 'accept': {
        const item = this.sent.get(message.version)?.[message.index];
        if (item && message.toSide && item.buttons) {
          this.triggerItemButton.fire({ item });
        } else if (item) {
          this.active = item;
          this.accept.fire();
        }
        break;
      }
      case 'tab':
        this.actions.switchTab(message.tab);
        break;
      case 'cycle':
        this.actions.cycleTab(message.delta);
        break;
      case 'nonProject':
        this.actions.setNonProject(message.include);
        break;
      case 'find':
        this.actions.find();
        break;
      case 'size':
        this.size = { width: message.width + FRAME.width, height: message.height + FRAME.height };
        break;
      case 'close':
        void this.hide();
        break;
    }
  }

  private post(message: ToSearchPage): void {
    if (this.ready) {
      void this.panel?.webview.postMessage(message);
    }
  }

  /** The rows and the active one are set one after the other: sent together. */
  private flushSoon(): void {
    if (!this.flushing) {
      this.flushing = true;
      queueMicrotask(() => {
        this.flushing = false;
        this.flush();
      });
    }
  }

  private flush(): void {
    if (!this.ready) {
      return;
    }
    this.sent.set(++this.version, this.rows);
    this.sent.delete(this.version - 3);
    this.post({ type: 'rows', version: this.version, rows: this.rows.map((item) => this.row(item)), active: this.active ? this.rows.indexOf(this.active) : -1 });
  }

  private row(item: SearchItem): SearchRow {
    const relative = (uri: vscode.Uri): string => uri.path.slice(this.extensionUri.path.length + '/icons/'.length);
    const icon = item.iconPath as { dark: vscode.Uri; light: vscode.Uri } | undefined;
    return {
      label: item.label,
      description: item.description,
      detail: item.detail,
      separator: isSeparator(item),
      icon: icon && { dark: relative(icon.dark), light: relative(icon.light) },
      test: item.test,
      code: item.remember?.kind === 'text',
      toSide: item.buttons !== undefined,
    };
  }

  private html(webview: vscode.Webview): string {
    const nonce = randomBytes(16).toString('base64');
    const uri = (...segments: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, ...segments));
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; font-src ${webview.cspSource}; img-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${t('Search Everywhere')}</title>
<link rel="stylesheet" href="${uri('media', 'product-icons.css')}">
<link rel="stylesheet" href="${uri('media', 'controls.css')}">
<link rel="stylesheet" href="${uri('media', 'search.css')}">
</head>
<body data-vscode-context='{"preventDefaultContextMenuItems": true}' data-lang="${language()}" data-icons="${uri('icons')}">
<div id="app"><input type="text" class="query" autofocus spellcheck="false" aria-label="${t('Search Everywhere')}"></div>
<script nonce="${nonce}" src="${uri('dist', 'webview', 'search.js')}"></script>
</body>
</html>`;
  }
}
