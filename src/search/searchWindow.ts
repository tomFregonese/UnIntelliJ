import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { closePanel, isSupported, ModalWindows, pageHtml, pageOptions, Size, startTimer, windowUri } from '../window/modalWindows';
import { EarlyTyping } from '../window/earlyTyping';
import type { SearchItem } from './searchEverywhere';
import type { FromSearchPage, SearchChrome, SearchRow, ToSearchPage } from './searchProtocol';

const SIZE_KEY = 'searchEverywhere.size';
const DEFAULT_SIZE: Size = { width: 720, height: 600 };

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

/** Opens Search Everywhere in a window that looks like IntelliJ's popup: VS Code's Quick Pick has no row background. */
export class SearchWindows {
  readonly uri = windowUri('search');

  constructor(private readonly windows: ModalWindows) {}

  /** The window, or undefined where VS Code has none: an older version, or the user turned it off. */
  create(actions: SearchWindowActions, onFailure: (value: string) => void): SearchWindow | undefined {
    return isSupported() && !this.windows.unavailable ? new SearchWindow(this, this.windows.extensionUri, actions, onFailure) : undefined;
  }

  open(window: SearchWindow): Promise<void> {
    return this.windows.open(this.uri, SIZE_KEY, DEFAULT_SIZE, (panel) => window.attach(panel));
  }

  started(): void {
    this.windows.started();
  }

  giveUp(reason: string): Promise<void> {
    return this.windows.giveUp('Search Everywhere', reason);
  }

  forget(): void {
    this.windows.forget(this.uri);
  }

  saveSize(size: Size): void {
    this.windows.saveSize(SIZE_KEY, size);
  }
}

const isSeparator = (item: SearchItem): boolean => item.kind === vscode.QuickPickItemKind.Separator;

export class SearchWindow implements SearchPopup {
  private panel: vscode.WebviewPanel | undefined;
  private ready = false;
  private closed = false;
  private starting: vscode.Disposable | undefined;
  private version = 0;
  private typing: EarlyTyping | undefined;
  private flushing = false;
  private rows: readonly SearchItem[] = [];
  private active: SearchItem | undefined;
  /** The last lists sent, by version: a click may be on the one just replaced. */
  private readonly sent = new Map<number, readonly SearchItem[]>();
  private chromeShown: SearchChrome | undefined;
  private isBusy = false;
  private size: Size | undefined;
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
    this.typing = new EarlyTyping(this.value, this.chromeShown?.placeholder, {
      change: (text) => {
        this.value = text;
        this.changeValue.fire(text);
      },
      accept: () => this.active && this.accept.fire(),
      cancel: () => void this.hide(),
    });
    this.typing.start();
    this.starting = startTimer(() => void this.fail('the page did not start'));
    this.windows.open(this).catch((error: unknown) => this.fail(String(error)));
  }

  private async fail(reason: string): Promise<void> {
    if (!this.closed && !this.ready) {
      this.starting?.dispose();
      this.typing?.stop();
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
    panel.webview.options = pageOptions(this.extensionUri);
    panel.webview.onDidReceiveMessage((message: FromSearchPage) => this.onMessage(message));
    panel.onDidDispose(() => {
      this.panel = undefined;
      this.end();
    });
    const field = `<input type="text" class="query" autofocus spellcheck="false" aria-label="${t('Search Everywhere')}">`;
    panel.webview.html = pageHtml(panel.webview, this.extensionUri, { title: panel.title, page: 'search', body: field });
    this.typing?.showField();
  }

  async hide(): Promise<void> {
    const { panel } = this;
    this.end();
    if (panel) {
      await closePanel(panel, this.hadEditor);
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
    this.starting?.dispose();
    this.typing?.stop();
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
        this.windows.started();
        this.starting?.dispose();
        this.typing?.stop();
        this.post({ type: 'open', value: this.value, typed: this.typing!.any, chrome: this.chromeShown! });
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
        this.size = message;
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
}
