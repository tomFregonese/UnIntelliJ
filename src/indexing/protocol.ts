/** Messages between the extension host and the indexing worker. */

import type { ParsedQuery } from '../search/matcher';
import type { FileEvent, IndexConfig, IndexProgress, IndexStatus } from './engine';
import type { FileHit, SymbolHit } from './store';

export interface WorkerData {
  /** Folder of the saved index (the workspace's extension storage), or undefined to keep it in memory. */
  storageDir?: string;
}

export type Request =
  | { kind: 'files'; query: ParsedQuery; limit: number }
  | { kind: 'symbols'; pattern: string; classesOnly: boolean; limit: number }
  | { kind: 'covered'; paths: string[] }
  | { kind: 'status' }
  | { kind: 'invalidate' }
  | { kind: 'flush' };

export interface Responses {
  files: FileHit[];
  symbols: SymbolHit[];
  covered: boolean[];
  status: IndexStatus;
  invalidate: void;
  flush: void;
}

export type ToWorker =
  | { type: 'configure'; config: IndexConfig }
  | { type: 'events'; events: FileEvent[] }
  | { type: 'rescan' }
  | { type: 'request'; id: number; request: Request };

export type FromWorker =
  | { type: 'response'; id: number; result?: unknown; error?: string }
  | { type: 'progress'; progress: IndexProgress }
  | { type: 'changed' }
  | { type: 'log'; level: 'info' | 'warn' | 'error'; message: string };
