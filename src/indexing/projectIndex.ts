import * as path from 'node:path';
import { Worker } from 'node:worker_threads';
import * as vscode from 'vscode';
import { excludedGlobs } from '../search/excludes';
import type { ParsedQuery } from '../search/matcher';
import { t } from '../i18n/i18n';
import type { FileEvent, IndexConfig, IndexProgress, IndexStatus } from './engine';
import type { FromWorker, Request, Responses, ToWorker, WorkerData } from './protocol';
import type { FileHit, SymbolHit } from './store';

/** Events are sent to the worker in groups (a checkout changes thousands of files at once). */
const EVENT_DELAY_MS = 150;
/** Back in the window after this long: the workspace is checked against the disk (IntelliJ synchronizes on focus). */
const RESCAN_AFTER_MS = 60_000;
/** Work shorter than this shows no progress. */
const PROGRESS_DELAY_MS = 400;
/** A worker that stopped is started again at most this many times. */
const MAX_RESTARTS = 3;

/**
 * The project index (IntelliJ's indexes for files, classes and symbols), built in a worker thread
 * so typing never waits for it. Saved in the workspace's extension storage, it is ready at once
 * the next time the project opens, then checked against the disk; file events keep it up to date.
 *
 * Only workspace folders on the local file system are indexed (remote workspaces run this code
 * where the files are). Search Everywhere falls back to VS Code's file search when the index is
 * not available.
 */
export class ProjectIndex implements vscode.Disposable {
  private worker: Worker | undefined;
  private nextId = 1;
  private readonly pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  private readonly changed = new vscode.EventEmitter<void>();
  /** The index changed: shown results may be out of date. */
  readonly onDidChange = this.changed.event;
  private readonly disposables: vscode.Disposable[] = [];
  private events: FileEvent[] = [];
  private eventTimer: ReturnType<typeof setTimeout> | undefined;
  private restarts = 0;
  private status: IndexStatus = { complete: false, files: 0, symbols: 0 };
  private progressDone: (() => void) | undefined;
  private progressReport: ((message: string) => void) | undefined;
  private progressTimer: ReturnType<typeof setTimeout> | undefined;
  private lastScan = Date.now();
  private disposed = false;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly storageUri: vscode.Uri | undefined,
    private readonly log: vscode.LogOutputChannel,
  ) {
    const watcher = vscode.workspace.createFileSystemWatcher('**/*');
    const queue = (kind: FileEvent['kind']) => (uri: vscode.Uri) => uri.scheme === 'file' && this.queueEvent({ kind, path: uri.fsPath });
    this.disposables.push(
      watcher,
      this.changed,
      watcher.onDidCreate(queue('created')),
      watcher.onDidChange(queue('changed')),
      watcher.onDidDelete(queue('deleted')),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.configure()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (['files.exclude', 'search.exclude', 'unintellij.searchEverywhere.excludePatterns'].some((s) => e.affectsConfiguration(s))) {
          this.configure();
        }
      }),
      vscode.window.onDidChangeWindowState((state) => {
        if (state.focused && Date.now() - this.lastScan > RESCAN_AFTER_MS) {
          this.lastScan = Date.now();
          this.post({ type: 'rescan' });
        }
      }),
    );
    this.configure();
  }

  /** Searches go to the index (local workspace folders, worker running). */
  get available(): boolean {
    return this.worker !== undefined && this.roots().length > 0;
  }

  /** The whole workspace was checked against the disk in this session: results are complete and current. */
  get complete(): boolean {
    return this.status.complete;
  }

  /** Project files matching a file query, best first; undefined when the index is not available. */
  async files(query: ParsedQuery, limit: number): Promise<FileHit[] | undefined> {
    return this.available ? this.request({ kind: 'files', query, limit }).catch(() => undefined) : undefined;
  }

  /** Declarations matching `pattern`, best first; undefined when the index is not available. */
  async symbols(pattern: string, classesOnly: boolean, limit: number): Promise<SymbolHit[] | undefined> {
    return this.available ? this.request({ kind: 'symbols', pattern, classesOnly, limit }).catch(() => undefined) : undefined;
  }

  /** Local files whose declarations come from the index (language server answers for them are redundant). */
  async covered(uris: readonly vscode.Uri[]): Promise<Set<string>> {
    const files = [...new Set(uris.filter((u) => u.scheme === 'file').map((u) => u.fsPath))];
    if (!this.available || files.length === 0) {
      return new Set();
    }
    const flags = await this.request({ kind: 'covered', paths: files }).catch(() => [] as boolean[]);
    return new Set(files.filter((_, i) => flags[i]));
  }

  /** IntelliJ's File › Invalidate Caches: the index is deleted and built again. */
  async invalidate(): Promise<void> {
    if (!this.worker) {
      this.restarts = 0;
      this.start();
    }
    await this.request({ kind: 'invalidate' });
    this.status = { ...this.status, complete: false };
  }

  private roots(): IndexConfig['roots'] {
    return (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file').map((f) => ({ path: f.uri.fsPath, name: f.name }));
  }

  /** Workspace folders or exclusions changed (the worker starts with the first local folder). */
  private configure(): void {
    if (!this.worker) {
      this.start();
      return;
    }
    const config: IndexConfig = { roots: this.roots(), excludes: excludedGlobs(false), ignoreCase: process.platform === 'win32' };
    this.post({ type: 'configure', config });
  }

  private start(): void {
    if (this.disposed || this.worker || this.roots().length === 0) {
      return;
    }
    const data: WorkerData = { storageDir: this.storageUri && path.join(this.storageUri.fsPath, 'index') };
    let worker: Worker;
    try {
      worker = new Worker(vscode.Uri.joinPath(this.extensionUri, 'dist', 'indexWorker.js').fsPath, { workerData: data, name: 'UnIntelliJ index' });
    } catch (error) {
      this.log.error(`Index worker not started: ${String(error)}`);
      return;
    }
    this.worker = worker;
    worker.on('message', (message: FromWorker) => this.onMessage(message));
    worker.on('error', (error) => this.log.error(`Index worker failed: ${error.stack ?? error.message}`));
    worker.on('exit', (code) => {
      if (this.worker !== worker) {
        return;
      }
      this.worker = undefined;
      this.status = { ...this.status, complete: false };
      this.endProgress();
      for (const { reject } of this.pending.values()) {
        reject(new Error('Index worker stopped'));
      }
      this.pending.clear();
      if (!this.disposed && this.restarts < MAX_RESTARTS) {
        this.restarts++;
        this.log.warn(`Index worker stopped (code ${code}); starting it again.`);
        setTimeout(() => this.start(), 1_000 * this.restarts);
      }
    });
    this.configure();
  }

  private onMessage(message: FromWorker): void {
    switch (message.type) {
      case 'response': {
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error !== undefined) {
          pending?.reject(new Error(message.error));
        } else {
          pending?.resolve(message.result);
        }
        break;
      }
      case 'progress':
        this.showProgress(message.progress);
        break;
      case 'changed':
        this.changed.fire();
        break;
      case 'log':
        this.log[message.level](message.message);
        break;
    }
  }

  /** IntelliJ's "Indexing…" in the status bar, while files are read (not for work done in a blink). */
  private showProgress(progress: IndexProgress): void {
    clearTimeout(this.progressTimer);
    this.progressTimer = undefined;
    if (progress.phase === 'idle') {
      this.lastScan = Date.now();
      void this.request({ kind: 'status' }).then(
        (status) => {
          const wasComplete = this.status.complete;
          this.status = status;
          if (status.complete && !wasComplete) {
            this.changed.fire(); // "Results may be incomplete" goes away.
          }
        },
        () => undefined,
      );
      this.endProgress();
      return;
    }
    const message =
      progress.phase === 'indexing' ? `${progress.done} / ${progress.total}` : progress.phase === 'scanning' ? t('Scanning files to index…') : t('Loading the saved index…');
    if (this.progressReport) {
      this.progressReport(message);
      return;
    }
    this.progressTimer = setTimeout(() => {
      this.progressTimer = undefined;
      void vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: t('Indexing…') }, (report) => {
        this.progressReport = (text) => report.report({ message: text });
        this.progressReport(message);
        return new Promise<void>((resolve) => (this.progressDone = resolve));
      });
    }, PROGRESS_DELAY_MS);
  }

  private endProgress(): void {
    clearTimeout(this.progressTimer);
    this.progressTimer = undefined;
    this.progressDone?.();
    this.progressDone = undefined;
    this.progressReport = undefined;
  }

  private queueEvent(event: FileEvent): void {
    this.events.push(event);
    this.eventTimer ??= setTimeout(() => {
      this.eventTimer = undefined;
      const events = this.events;
      this.events = [];
      this.post({ type: 'events', events });
    }, EVENT_DELAY_MS);
  }

  private post(message: ToWorker): void {
    this.worker?.postMessage(message);
  }

  private request<K extends Request['kind']>(request: Extract<Request, { kind: K }>): Promise<Responses[K]> {
    const worker = this.worker;
    if (!worker) {
      return Promise.reject(new Error('Index worker not running'));
    }
    const id = this.nextId++;
    return new Promise<Responses[K]>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      worker.postMessage({ type: 'request', id, request } satisfies ToWorker);
    });
  }

  dispose(): void {
    this.disposed = true;
    clearTimeout(this.eventTimer);
    this.endProgress();
    this.disposables.forEach((d) => d.dispose());
    const worker = this.worker;
    this.worker = undefined;
    if (worker) {
      // Saves what is pending, then stops (VS Code waits a little for extensions to deactivate).
      const id = this.nextId++;
      const stop = setTimeout(() => void worker.terminate(), 1_500);
      worker.on('message', (message: FromWorker) => {
        if (message.type === 'response' && message.id === id) {
          clearTimeout(stop);
          void worker.terminate();
        }
      });
      worker.postMessage({ type: 'request', id, request: { kind: 'flush' } } satisfies ToWorker);
    }
  }
}
