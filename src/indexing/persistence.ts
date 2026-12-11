/**
 * The index on disk, in the extension's storage for the workspace (never in the workspace itself):
 * a snapshot of every file, and a journal of the changes since, replayed at load. The snapshot is
 * rewritten (to a temporary file, then renamed) when the journal grows, so a crash at any moment
 * leaves a readable index; a broken last journal line is ignored.
 *
 * Node only: no `vscode` import (runs in the indexing worker).
 */

import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import type { FileRecord } from './store';

/** Bumped when the files' layout changes: older indexes are rebuilt. */
const FORMAT = 1;
const SNAPSHOT = 'snapshot.json';
const JOURNAL = 'journal.jsonl';
/** Changes kept in memory at most this long before they are written. */
const FLUSH_MS = 2_000;

interface Snapshot {
  format: number;
  files: FileRecord[];
}

/** `["p", …record]` puts a file, `["d", path]` deletes one. */
type JournalLine = ['p', ...FileRecord] | ['d', string];

export interface Loaded {
  files: FileRecord[];
  /** Journal lines replayed (they make the next compaction worth it). */
  journalLines: number;
}

export class Persistence {
  private pending: string[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** File writes, one after the other. */
  private io: Promise<void> = Promise.resolve();
  /** Journal lines written since the snapshot. */
  journalLines = 0;

  constructor(
    private readonly dir: string,
    private readonly onError: (message: string) => void = () => undefined,
  ) {}

  /** The saved files, or undefined when there is no usable index. */
  async load(): Promise<Loaded | undefined> {
    let snapshot: Snapshot;
    try {
      snapshot = JSON.parse(await fs.readFile(path.join(this.dir, SNAPSHOT), 'utf8')) as Snapshot;
    } catch {
      return undefined;
    }
    if (snapshot.format !== FORMAT || !Array.isArray(snapshot.files)) {
      return undefined;
    }
    const files = new Map<string, FileRecord>(snapshot.files.map((f) => [f[0], f]));
    let lines = 0;
    try {
      const journal = await fs.readFile(path.join(this.dir, JOURNAL), 'utf8');
      for (const text of journal.split('\n')) {
        if (text === '') {
          continue;
        }
        let line: JournalLine;
        try {
          line = JSON.parse(text) as JournalLine;
        } catch {
          continue; // Cut short by a crash: the files it named are checked again anyway.
        }
        lines++;
        if (line[0] === 'p') {
          const record = line.slice(1) as FileRecord;
          files.set(record[0], record);
        } else if (line[0] === 'd') {
          files.delete(line[1]);
        }
      }
    } catch {
      // No journal: nothing changed since the snapshot.
    }
    this.journalLines = lines;
    return { files: [...files.values()], journalLines: lines };
  }

  put(record: FileRecord): void {
    this.add(JSON.stringify(['p', ...record]));
  }

  delete(fsPath: string): void {
    this.add(JSON.stringify(['d', fsPath]));
  }

  private add(line: string): void {
    this.pending.push(line);
    this.timer ??= setTimeout(() => void this.flush(), FLUSH_MS);
  }

  /** Writes the pending changes to the journal. */
  flush(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (this.pending.length === 0) {
      return this.io;
    }
    const lines = this.pending;
    this.pending = [];
    return this.queue(async () => {
      await fs.mkdir(this.dir, { recursive: true });
      await fs.appendFile(path.join(this.dir, JOURNAL), lines.join('\n') + '\n', 'utf8');
      this.journalLines += lines.length;
    });
  }

  /** Replaces the snapshot with `files` and empties the journal. */
  compact(files: () => FileRecord[]): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    // The snapshot holds every change: pending journal lines are not needed any more.
    this.pending = [];
    return this.queue(async () => {
      await fs.mkdir(this.dir, { recursive: true });
      const target = path.join(this.dir, SNAPSHOT);
      const temporary = `${target}.tmp`;
      const snapshot: Snapshot = { format: FORMAT, files: files() };
      await fs.writeFile(temporary, JSON.stringify(snapshot), 'utf8');
      await fs.rename(temporary, target);
      await fs.writeFile(path.join(this.dir, JOURNAL), '', 'utf8');
      this.journalLines = 0;
    });
  }

  /** Deletes the saved index (Invalidate Caches). */
  clear(): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.pending = [];
    return this.queue(async () => {
      await fs.rm(path.join(this.dir, SNAPSHOT), { force: true });
      await fs.rm(path.join(this.dir, JOURNAL), { force: true });
      this.journalLines = 0;
    });
  }

  private queue(work: () => Promise<void>): Promise<void> {
    this.io = this.io.then(work).catch((error: unknown) => this.onError(`Index not saved: ${String(error)}`));
    return this.io;
  }
}
