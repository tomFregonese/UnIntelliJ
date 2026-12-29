import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { language } from '../i18n/i18n';
import type { PageMessage } from './pageMessage';

const VIEW_TYPE = 'unintellij.searchEverywhere';
const SCHEME = 'unintellij-search';
/** The editor group in the middle of the window, where VS Code shows its own settings. */
export const MODAL_GROUP = -4;
/** First version of VS Code that opens the editor of an extension there. */
const FIRST_VERSION = [1, 113] as const;
/** Title bar and borders that VS Code draws around the page. */
const FRAME = { width: 2, height: 34 };
/** How long to wait for the editor to be the active one again once a window is closed. */
const REFOCUS_MS = 500;
/** How long a page has to start: past it, VS Code opened something else, or nothing, or the computer is busy. */
const START_MS = 3000;
const START_STEPS = 10;
/** Version of VS Code where a page last started. */
const WORKS_KEY = 'modalWindow.worksIn';

/**
 * Calls `late` when a page had its time to start. In steps: while the extension host is blocked, the time that passes
 * counts for one step only, and the page's messages that arrived meanwhile are read before the next one.
 */
export function startTimer(late: () => void): vscode.Disposable {
  let left = START_STEPS;
  const timer = setInterval(() => {
    if (--left === 0) {
      clearInterval(timer);
      late();
    }
  }, START_MS / START_STEPS);
  return new vscode.Disposable(() => clearInterval(timer));
}

export interface Size {
  width: number;
  height: number;
}

export function isSupported(): boolean {
  const [major, minor] = vscode.version.split('.').map(Number);
  return (major > FIRST_VERSION[0] || (major === FIRST_VERSION[0] && minor >= FIRST_VERSION[1])) && vscode.workspace.getConfiguration('workbench.editor').get('useModal') !== 'off';
}

/** A file that exists only for a window. VS Code writes its folder after the title: a no-break space, not seen. */
export const windowUri = (name: string): vscode.Uri => vscode.Uri.from({ scheme: SCHEME, path: `\u00a0/${name}` });

/**
 * Opens pages of ours in the middle of the window, which look like IntelliJ's popups and dialogs. A page is a custom
 * editor, the only one that VS Code opens there, on a file that exists only for that.
 */
export class ModalWindows implements vscode.Disposable {
  private opening: ((panel: vscode.WebviewPanel) => void) | undefined;
  private readonly files = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  private readonly disposables: vscode.Disposable[] = [];
  /** Pages that did not open, since the last one that did. */
  private failures = 0;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly log: vscode.LogOutputChannel,
  ) {
    const readOnly = (uri: vscode.Uri) => {
      throw vscode.FileSystemError.NoPermissions(uri);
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
            const attach = this.opening;
            this.opening = undefined;
            if (attach) {
              attach(panel);
            } else {
              panel.dispose(); // not opened by us
            }
          },
        },
        { supportsMultipleEditorsPerDocument: false },
      ),
    );
  }

  get extensionUri(): vscode.Uri {
    return this.context.extensionUri;
  }

  /** This VS Code cannot open pages: none ever started in its version, twice in a row. Otherwise it was only slow. */
  get unavailable(): boolean {
    return this.failures > 1 && this.context.globalState.get(WORKS_KEY) !== vscode.version;
  }

  started(): void {
    this.failures = 0;
    if (this.context.globalState.get(WORKS_KEY) !== vscode.version) {
      void this.context.globalState.update(WORKS_KEY, vscode.version);
    }
  }

  async open(uri: vscode.Uri, sizeKey: string, defaultSize: Size, attach: (panel: vscode.WebviewPanel) => void): Promise<void> {
    this.opening = attach;
    const size = this.context.globalState.get(sizeKey, defaultSize);
    // VS Code's own command: `vscode.openWith` cannot name this group.
    await vscode.commands.executeCommand('_workbench.openWith', uri, VIEW_TYPE, [MODAL_GROUP, { modal: { size, maximized: false } }]);
  }

  /** The window did not open as it should: what VS Code may have opened in its place is closed. */
  async giveUp(what: string, reason: string): Promise<void> {
    this.opening = undefined;
    this.failures++;
    this.log.warn(`${what}: the window did not open, Quick Pick used ${this.unavailable ? 'from now on' : 'this time'}: ${reason}`);
    const tabs = vscode.window.tabGroups.all.flatMap((group) => group.tabs);
    await vscode.window.tabGroups.close(tabs.filter(({ input }) => (input instanceof vscode.TabInputCustom || input instanceof vscode.TabInputText) && input.uri.scheme === SCHEME));
  }

  /** A deleted file leaves the closed editors and the history: Reopen Closed Tab must not bring the window back. */
  forget(uri: vscode.Uri): void {
    this.files.fire([{ type: vscode.FileChangeType.Deleted, uri }]);
  }

  /** `size` is that of the page, without the frame around it. */
  saveSize(sizeKey: string, size: Size): void {
    void this.context.globalState.update(sizeKey, { width: size.width + FRAME.width, height: size.height + FRAME.height });
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

/** Closes the panel; resolves once the editor behind, if there was one, is the active one again. */
export async function closePanel(panel: vscode.WebviewPanel, hadEditor: boolean): Promise<void> {
  panel.dispose();
  if (hadEditor && !vscode.window.activeTextEditor) {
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

export interface PageContent {
  title: string;
  /** Name of its script (`src/webview`) and style sheet (`media`). */
  page: string;
  /** Content of the `#app` element, before the script runs. */
  body?: string;
}

/** The page's document. */
export function pageHtml(webview: vscode.Webview, extensionUri: vscode.Uri, { title, page, body = '' }: PageContent): string {
  const nonce = randomBytes(16).toString('base64');
  const uri = (...segments: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, ...segments));
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; font-src ${webview.cspSource}; img-src ${webview.cspSource} data:; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${title}</title>
<link rel="stylesheet" href="${uri('media', 'product-icons.css')}">
<link rel="stylesheet" href="${uri('media', 'controls.css')}">
<link rel="stylesheet" href="${uri('media', `${page}.css`)}">
</head>
<body data-vscode-context='{"preventDefaultContextMenuItems": true}' data-lang="${language()}" data-icons="${uri('icons')}">
<div id="app">${body}</div>
<script nonce="${nonce}" src="${uri('dist', 'webview', `${page}.js`)}"></script>
</body>
</html>`;
}

export const pageOptions = (extensionUri: vscode.Uri): vscode.WebviewOptions => ({ enableScripts: true, localResourceRoots: ['dist', 'media', 'icons'].map((d) => vscode.Uri.joinPath(extensionUri, d)) });

/** A window whose page shows what it is sent: Usages, Push Commits. */
export class ModalPage<To, From extends { type: string }> {
  private panel: vscode.WebviewPanel | undefined;
  private ready = false;
  private closed = false;
  private readonly waiting: To[] = [];
  private size: Size | undefined;
  /** Id of the color theme that VS Code shows, once open. */
  theme: string | undefined;
  private readonly hadEditor = vscode.window.activeTextEditor !== undefined;
  private started: (opened: boolean) => void = () => undefined;
  private readonly uri: vscode.Uri;
  private static opened = 0;

  constructor(
    private readonly windows: ModalWindows,
    private readonly page: string,
    private readonly defaultSize: Size,
    private readonly onMessage: (message: From) => void,
  ) {
    // One of its own each time: the last one is still being forgotten when a window opens again at once.
    this.uri = windowUri(`${page}-${++ModalPage.opened}`);
  }

  get isOpen(): boolean {
    return !this.closed;
  }

  private get sizeKey(): string {
    return `modalWindow.size.${this.page}`;
  }

  /** False where VS Code has no such window: an older version, or the user turned it off. */
  async open(title: string): Promise<boolean> {
    if (!isSupported() || this.windows.unavailable) {
      this.closed = true;
      return false;
    }
    let reason = 'the page did not start';
    const opened = new Promise<boolean>((resolve) => (this.started = resolve));
    const timer = startTimer(() => this.started(false));
    this.windows
      .open(this.uri, this.sizeKey, this.defaultSize, (panel) => this.attach(panel, title))
      .catch((error: unknown) => {
        reason = String(error);
        this.started(false);
      });
    const result = await opened;
    timer.dispose();
    if (!result) {
      this.closed = true;
      await this.windows.giveUp(title, reason).catch(() => undefined);
    }
    return result;
  }

  private attach(panel: vscode.WebviewPanel, title: string): void {
    if (this.closed) {
      panel.dispose();
      return;
    }
    this.panel = panel;
    panel.title = title;
    panel.webview.options = pageOptions(this.windows.extensionUri);
    panel.webview.onDidReceiveMessage((message: From | PageMessage) => this.receive(message));
    panel.onDidDispose(() => this.end());
    panel.webview.html = pageHtml(panel.webview, this.windows.extensionUri, { title, page: this.page });
  }

  private receive(message: From | PageMessage): void {
    const own = message as PageMessage;
    switch (own.type) {
      case 'ready':
        this.ready = true;
        this.theme = own.theme;
        this.windows.started();
        this.started(true);
        this.waiting.splice(0).forEach((m) => this.post(m));
        break;
      case 'size':
        this.size = own;
        break;
      case 'close':
        void this.close();
        break;
      default:
        this.onMessage(message as From);
    }
  }

  post(message: To): void {
    if (this.ready) {
      void this.panel?.webview.postMessage(message);
    } else {
      this.waiting.push(message);
    }
  }

  /** Resolves once the editor behind is the active one again. */
  async close(): Promise<void> {
    const { panel } = this;
    this.end();
    if (panel) {
      await closePanel(panel, this.hadEditor);
    }
  }

  private end(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.panel = undefined;
    this.started(true); // closed by the user while it was opening: nothing else to show
    if (this.size) {
      this.windows.saveSize(this.sizeKey, this.size);
    }
    // Once VS Code has closed it: what is forgotten before comes back.
    setTimeout(() => this.windows.forget(this.uri), 200);
  }
}
