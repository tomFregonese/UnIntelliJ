/**
 * Keeps the project index up to date, like IntelliJ's indexing: the saved index is loaded, the
 * workspace scanned (only new or modified files are read again), then file events update it.
 *
 * Node only: no `vscode` import. Runs in the indexing worker (or in the extension host when a
 * worker cannot start), tested on temporary folders.
 */

import { Dirent, promises as fs, Stats } from 'node:fs';
import * as path from 'node:path';
import { ParsedQuery } from '../search/matcher';
import { EXTRACTOR_VERSION, extractSymbols, MAX_PARSED_BYTES } from './extract';
import { Exclusions } from './glob';
import { Persistence } from './persistence';
import { FileHit, IndexStore, Root, SymbolHit } from './store';
import { languageOf } from './symbols';

/** Files listed at most (the rest are left out, and the log says so). */
export const MAX_FILES = 300_000;
/** Files read at the same time. */
const PARALLEL = 16;
/** Files handled between two pauses (searches are answered in between). */
const BATCH = 200;

export interface IndexConfig {
  roots: Root[];
  /** Glob patterns excluded in every folder (VS Code syntax, relative to the folder). */
  excludes: string[];
  /** Exclusions ignore case (Windows). */
  ignoreCase?: boolean;
}

export type FileEventKind = 'created' | 'changed' | 'deleted';

export interface FileEvent {
  kind: FileEventKind;
  path: string;
}

export interface IndexProgress {
  /** loading: reading the saved index; scanning: listing the folders; indexing: reading files; idle: up to date. */
  phase: 'loading' | 'scanning' | 'indexing' | 'idle';
  done: number;
  total: number;
}

export interface IndexStatus {
  /** A scan of the whole workspace finished in this session: the index matches the disk. */
  complete: boolean;
  files: number;
  symbols: number;
}

export interface EngineListener {
  progress?(progress: IndexProgress): void;
  /** Files or declarations changed (shown results may be out of date). */
  changed?(): void;
  log?(level: 'info' | 'warn' | 'error', message: string): void;
}

interface Found {
  path: string;
  mtime: number;
  size: number;
}

export class IndexEngine {
  private readonly store = new IndexStore();
  private readonly persistence: Persistence | undefined;
  private config: IndexConfig = { roots: [], excludes: [] };
  private exclusions = new Exclusions([]);
  /** Paths to check again (file events). */
  private readonly queue = new Set<string>();
  private scanRequested = false;
  private running: Promise<void> | undefined;
  private loaded: Promise<void> | undefined;
  /** Changes go to the journal once a snapshot exists (the first build is saved whole at its end). */
  private journaling = false;
  private complete = false;
  private disposed = false;
  private changedTimer: ReturnType<typeof setTimeout> | undefined;
  private lastProgress = 0;

  constructor(
    storageDir: string | undefined,
    private readonly listener: EngineListener = {},
  ) {
    this.persistence = storageDir ? new Persistence(storageDir, (message) => this.log('warn', message)) : undefined;
  }

  /** New workspace folders or exclusions: the index follows, then the workspace is scanned again. */
  configure(config: IndexConfig): void {
    const rootsChanged = JSON.stringify(config.roots) !== JSON.stringify(this.config.roots);
    const excludesChanged = JSON.stringify([config.excludes, config.ignoreCase]) !== JSON.stringify([this.config.excludes, this.config.ignoreCase]);
    this.config = config;
    this.exclusions = new Exclusions(config.excludes, config.ignoreCase);
    if (rootsChanged) {
      this.store.setRoots(config.roots);
    }
    if (rootsChanged || excludesChanged || !this.loaded) {
      this.complete = false;
      this.scanRequested = true;
      this.kick();
    }
  }

  /** Files created, changed or deleted: checked again soon. */
  notify(events: readonly FileEvent[]): void {
    for (const event of events) {
      this.queue.add(event.path);
    }
    this.kick();
  }

  /** Checks the whole workspace against the disk again (changes the watcher missed). */
  rescan(): void {
    this.scanRequested = true;
    this.kick();
  }

  /** Forgets everything and builds the index again (Invalidate Caches). */
  async invalidate(): Promise<void> {
    await this.running;
    await this.persistence?.clear();
    this.store.clear();
    this.journaling = false;
    this.complete = false;
    this.fireChanged();
    this.rescan();
  }

  status(): IndexStatus {
    return { complete: this.complete, files: this.store.size, symbols: this.store.symbolCount() };
  }

  /** Resolves when no work is left (tests, and the final save). */
  async idle(): Promise<void> {
    while (this.running) {
      await this.running;
    }
  }

  async queryFiles(query: ParsedQuery, limit: number): Promise<FileHit[]> {
    await this.loaded;
    return this.store.queryFiles(query, limit);
  }

  async querySymbols(pattern: string, classesOnly: boolean, limit: number): Promise<SymbolHit[]> {
    await this.loaded;
    return this.store.querySymbols(pattern, classesOnly, limit);
  }

  async covered(paths: readonly string[]): Promise<boolean[]> {
    await this.loaded;
    return this.store.covered(paths);
  }

  /** Writes what is not saved yet. */
  async flush(): Promise<void> {
    await this.persistence?.flush();
  }

  dispose(): Promise<void> {
    this.disposed = true;
    clearTimeout(this.changedTimer);
    return this.flush();
  }

  private log(level: 'info' | 'warn' | 'error', message: string): void {
    this.listener.log?.(level, message);
  }

  private kick(): void {
    if (this.running || this.disposed) {
      return;
    }
    this.running = this.work()
      .catch((error: unknown) => this.log('error', `Indexing failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`))
      .finally(() => {
        this.running = undefined;
        if (!this.disposed && (this.scanRequested || this.queue.size > 0)) {
          this.kick();
        }
      });
  }

  private async work(): Promise<void> {
    this.loaded ??= this.load();
    await this.loaded;
    while (!this.disposed && (this.scanRequested || this.queue.size > 0)) {
      if (this.scanRequested) {
        this.scanRequested = false;
        const started = Date.now();
        const count = await this.scan();
        this.complete = !this.scanRequested;
        this.log('info', `Index up to date: ${this.store.size} files, ${this.store.symbolCount()} declarations (${count} files read, ${Date.now() - started} ms).`);
      } else {
        await this.checkQueued();
      }
    }
    this.progress({ phase: 'idle', done: 0, total: 0 }, true);
    if (this.persistence && !this.disposed) {
      // The first build is saved whole; then the journal is folded in once it is long enough.
      if (!this.journaling || this.persistence.journalLines > Math.max(2_000, this.store.size / 4)) {
        await this.persistence.compact(() => this.store.records());
        this.journaling = true;
      }
    }
  }

  private async load(): Promise<void> {
    if (!this.persistence) {
      return;
    }
    this.progress({ phase: 'loading', done: 0, total: 0 }, true);
    const started = Date.now();
    const saved = await this.persistence.load();
    if (saved) {
      this.store.load(saved.files);
      this.journaling = true;
      this.log('info', `Index loaded: ${this.store.size} files, ${this.store.symbolCount()} declarations (${Date.now() - started} ms).`);
      this.fireChanged();
    }
  }

  /** Lists every folder, drops what disappeared, reads what is new or modified. */
  private async scan(): Promise<number> {
    this.progress({ phase: 'scanning', done: 0, total: 0 }, true);
    const found: Found[] = [];
    let truncated = false;
    for (const root of this.config.roots) {
      truncated = (await this.walk(root.path, root.path, found)) || truncated;
    }
    if (truncated) {
      this.log('warn', `More than ${MAX_FILES} files: the index lists the first ${MAX_FILES} only.`);
    }
    const present = new Set(found.map((f) => this.store.get(f.path)?.path ?? f.path));
    let removed = 0;
    for (const existing of this.store.pathsUnder()) {
      if (!present.has(existing)) {
        this.remove(existing);
        removed++;
      }
    }
    if (removed > 0) {
      this.fireChanged();
    }
    const stale = found.filter((f) => this.isStale(f));
    await this.index(stale);
    return stale.length;
  }

  /** Files of a folder (excluded folders skipped); true when the file limit was reached. */
  private async walk(root: string, start: string, found: Found[]): Promise<boolean> {
    const folders = [start];
    while (folders.length > 0) {
      const batch = folders.splice(0, PARALLEL);
      const listings = await Promise.all(batch.map((dir) => fs.readdir(dir, { withFileTypes: true }).catch(() => [] as Dirent[])));
      const files: string[] = [];
      batch.forEach((dir, i) => {
        for (const entry of listings[i]) {
          const full = path.join(dir, entry.name);
          const rel = path.relative(root, full).split(path.sep).join('/');
          if (this.exclusions.matches(rel)) {
            continue;
          }
          if (entry.isDirectory()) {
            folders.push(full);
          } else if (entry.isFile() || entry.isSymbolicLink()) {
            files.push(full); // Links to folders are not followed (loops); stat tells.
          }
        }
      });
      const stats = await mapLimit(files, PARALLEL * 4, (file) => fs.stat(file).catch(() => undefined));
      files.forEach((file, i) => {
        const stat = stats[i];
        if (stat?.isFile()) {
          found.push({ path: file, mtime: stat.mtimeMs, size: stat.size });
        }
      });
      if (found.length >= MAX_FILES) {
        found.length = MAX_FILES;
        return true;
      }
      await pause();
    }
    return false;
  }

  /** Whether a file must be read: new, modified, or read by an older extractor. */
  private isStale(file: Found): boolean {
    const known = this.store.get(file.path);
    if (!known || known.mtime !== file.mtime || known.size !== file.size) {
      return true;
    }
    const parsed = languageOf(file.path) !== undefined && file.size <= MAX_PARSED_BYTES;
    return parsed ? known.version !== EXTRACTOR_VERSION : known.version !== 0;
  }

  /** Checks queued paths: deleted, created folders, modified files. */
  private async checkQueued(): Promise<void> {
    const paths = [...this.queue];
    this.queue.clear();
    const stats = await mapLimit(paths, PARALLEL * 4, (p) => fs.stat(p).catch(() => undefined));
    const stale: Found[] = [];
    let changed = false;
    for (let i = 0; i < paths.length; i++) {
      const p = paths[i];
      const stat = stats[i];
      const placed = this.store.place(p);
      if (!stat || !placed || this.exclusions.excludes(placed.rel)) {
        changed = this.remove(p) || changed;
        for (const under of this.store.pathsUnder(p)) {
          changed = this.remove(under) || changed;
        }
        continue;
      }
      if (stat.isDirectory()) {
        // A folder appeared (moved, unzipped, checked out): its files, and what it no longer has.
        const found: Found[] = [];
        await this.walk(this.config.roots[placed.root].path, p, found);
        const present = new Set(found.map((f) => f.path));
        for (const under of this.store.pathsUnder(p)) {
          if (!present.has(under)) {
            changed = this.remove(under) || changed;
          }
        }
        stale.push(...found.filter((f) => this.isStale(f)));
      } else if (stat.isFile()) {
        const file = { path: p, mtime: stat.mtimeMs, size: stat.size };
        if (this.isStale(file)) {
          stale.push(file);
        }
      }
    }
    if (changed) {
      this.fireChanged();
    }
    await this.index(stale);
  }

  /** Reads files and stores their declarations, a batch at a time. */
  private async index(files: Found[]): Promise<void> {
    const showProgress = files.length >= 20;
    for (let start = 0; start < files.length && !this.disposed; start += BATCH) {
      if (showProgress) {
        this.progress({ phase: 'indexing', done: start, total: files.length });
      }
      const batch = files.slice(start, start + BATCH);
      const results = await mapLimit(batch, PARALLEL, (file) => this.read(file));
      batch.forEach((file, i) => {
        const result = results[i];
        if (!result) {
          return;
        }
        if (this.store.put(file.path, result.mtime, result.size, result.version, result.symbols)) {
          const record = this.store.record(file.path);
          if (record && this.journaling) {
            this.persistence?.put(record);
          }
        }
      });
      this.fireChanged();
      await pause();
    }
  }

  /** A file's declarations (undefined when it vanished in between). */
  private async read(file: Found): Promise<{ mtime: number; size: number; version: number; symbols?: ReturnType<typeof extractSymbols> } | undefined> {
    if (languageOf(file.path) === undefined || file.size > MAX_PARSED_BYTES) {
      return { mtime: file.mtime, size: file.size, version: 0 };
    }
    let text: string;
    let stat: Stats;
    try {
      [text, stat] = await Promise.all([fs.readFile(file.path, 'utf8'), fs.stat(file.path)]);
    } catch {
      return undefined;
    }
    try {
      return { mtime: stat.mtimeMs, size: stat.size, version: EXTRACTOR_VERSION, symbols: extractSymbols(file.path, text) ?? [] };
    } catch (error) {
      this.log('warn', `Declarations of ${file.path} not read: ${String(error)}`);
      return { mtime: stat.mtimeMs, size: stat.size, version: EXTRACTOR_VERSION, symbols: [] };
    }
  }

  private remove(fsPath: string): boolean {
    const known = this.store.get(fsPath);
    if (!known || !this.store.delete(fsPath)) {
      return false;
    }
    if (this.journaling) {
      this.persistence?.delete(known.path);
    }
    return true;
  }

  private progress(progress: IndexProgress, force = false): void {
    const now = Date.now();
    if (force || now - this.lastProgress > 200) {
      this.lastProgress = now;
      this.listener.progress?.(progress);
    }
  }

  /** Tells the listener, at most every 300 ms. */
  private fireChanged(): void {
    this.changedTimer ??= setTimeout(() => {
      this.changedTimer = undefined;
      if (!this.disposed) {
        this.listener.changed?.();
      }
    }, 300);
  }
}

/** Lets messages (searches) be handled between batches. */
function pause(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return results;
}
