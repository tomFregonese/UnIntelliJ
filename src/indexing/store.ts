/**
 * The project index in memory: every project file with its size, modification time and
 * declarations, and the searches on it. Pure: no `vscode` or file system access (runs in the
 * indexing worker; tested without VS Code).
 */

import * as path from 'node:path';
import { matchFile, matchName, ParsedQuery } from '../search/matcher';
import { CLASS_KINDS, IndexedSymbol } from './symbols';

export interface Root {
  /** File system path of the workspace folder. */
  path: string;
  /** Folder name, shown in front of paths in multi-root workspaces. */
  name: string;
}

interface StoredSymbol extends IndexedSymbol {
  /** Letters of the name ({@link charMask}): most names are skipped without matching. */
  mask: number;
}

export interface FileEntry {
  path: string;
  /** Index of the workspace folder in the roots. */
  root: number;
  /** Path relative to the folder, `/` separated. */
  rel: string;
  mtime: number;
  size: number;
  /** Extractor version of the declarations; 0 when the file's language has none. */
  version: number;
  symbols?: StoredSymbol[];
}

/** What is saved for a file: path, mtime, size, extractor version, declarations or 0. */
export type FileRecord = [string, number, number, number, SymbolRecord[] | 0];
/** name, kind, line, character, container? */
export type SymbolRecord = [string, number, number, number, string?];

export interface FileHit {
  path: string;
  name: string;
  /** Folder of the file relative to its workspace folder (prefixed with the folder name in multi-root workspaces). */
  relativeDir: string;
}

export interface SymbolHit extends IndexedSymbol {
  path: string;
  /** Path relative to the workspace folder (prefixed with the folder name in multi-root workspaces). */
  relativePath: string;
}

/** Bits for the letters, digits and `_$` a name contains (lower-cased). */
export function charMask(text: string): number {
  let mask = 0;
  for (let i = 0; i < text.length; i++) {
    let c = text.charCodeAt(i);
    if (c >= 65 && c <= 90) {
      c += 32;
    }
    if (c >= 97 && c <= 122) {
      mask |= 1 << (c - 97);
    } else if (c >= 48 && c <= 57) {
      mask |= 1 << 26;
    } else if (c === 95) {
      mask |= 1 << 27;
    } else if (c === 36) {
      mask |= 1 << 28;
    } else if (c > 127) {
      mask |= 1 << 29;
    }
  }
  return mask;
}

interface Candidate {
  file: FileEntry;
  symbol: StoredSymbol;
}

export class IndexStore {
  private readonly files = new Map<string, FileEntry>();
  private roots: Root[] = [];
  /** Bumped on every change: cached searches are dropped. */
  private generation = 0;
  /** Last symbol search: a longer text only searches among its matches (typing narrows). */
  private lastSearch: { pattern: string; classesOnly: boolean; generation: number; matches: Candidate[] } | undefined;

  constructor(private readonly caseInsensitivePaths = process.platform === 'win32' || process.platform === 'darwin') {}

  get size(): number {
    return this.files.size;
  }

  get rootList(): readonly Root[] {
    return this.roots;
  }

  symbolCount(): number {
    let count = 0;
    for (const file of this.files.values()) {
      count += file.symbols?.length ?? 0;
    }
    return count;
  }

  /** Changes the workspace folders: files outside them are dropped. */
  setRoots(roots: readonly Root[]): void {
    this.roots = [...roots];
    for (const [key, file] of this.files) {
      const placed = this.place(file.path);
      if (placed) {
        file.root = placed.root;
        file.rel = placed.rel;
      } else {
        this.files.delete(key);
      }
    }
    this.generation++;
  }

  /** The workspace folder and relative path of `fsPath`, or undefined outside the folders. */
  place(fsPath: string): { root: number; rel: string } | undefined {
    let best: { root: number; rel: string } | undefined;
    let bestLength = -1;
    this.roots.forEach((root, index) => {
      const relative = path.relative(root.path, fsPath);
      if (relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative) && root.path.length > bestLength) {
        best = { root: index, rel: relative.split(path.sep).join('/') };
        bestLength = root.path.length;
      }
    });
    return best;
  }

  private key(fsPath: string): string {
    return this.caseInsensitivePaths ? fsPath.toLowerCase() : fsPath;
  }

  get(fsPath: string): FileEntry | undefined {
    return this.files.get(this.key(fsPath));
  }

  /** Adds or replaces a file; false when it is outside the workspace folders. */
  put(fsPath: string, mtime: number, size: number, version: number, symbols: readonly IndexedSymbol[] | undefined): boolean {
    const placed = this.place(fsPath);
    if (!placed) {
      return false;
    }
    this.files.set(this.key(fsPath), {
      path: fsPath,
      root: placed.root,
      rel: placed.rel,
      mtime,
      size,
      version,
      symbols: symbols?.map((s) => ({ ...s, mask: charMask(s.name) })),
    });
    this.generation++;
    return true;
  }

  delete(fsPath: string): boolean {
    const deleted = this.files.delete(this.key(fsPath));
    if (deleted) {
      this.generation++;
    }
    return deleted;
  }

  /** Deletes the files under a folder; returns their paths. */
  deleteUnder(folder: string): string[] {
    const prefix = this.key(folder.endsWith(path.sep) ? folder : folder + path.sep);
    const deleted: string[] = [];
    for (const [key, file] of this.files) {
      if (key.startsWith(prefix)) {
        this.files.delete(key);
        deleted.push(file.path);
      }
    }
    if (deleted.length > 0) {
      this.generation++;
    }
    return deleted;
  }

  /** Paths of the files under a folder (the whole index without one). */
  pathsUnder(folder?: string): string[] {
    const prefix = folder === undefined ? '' : this.key(folder.endsWith(path.sep) ? folder : folder + path.sep);
    const paths: string[] = [];
    for (const [key, file] of this.files) {
      if (key.startsWith(prefix)) {
        paths.push(file.path);
      }
    }
    return paths;
  }

  clear(): void {
    this.files.clear();
    this.generation++;
  }

  /** Whether the declarations of these files come from the index (language servers' answers for them are not needed). */
  covered(paths: readonly string[]): boolean[] {
    return paths.map((p) => this.get(p)?.symbols !== undefined);
  }

  private displayDir(file: FileEntry): { shown: string; searched: string } {
    const slash = file.rel.lastIndexOf('/');
    const dir = slash < 0 ? '' : file.rel.slice(0, slash);
    const root = this.roots[file.root]?.name ?? '';
    const prefixed = dir === '' ? root : `${root}/${dir}`;
    // Single folder: its name is still searched (`bridge application.properties`), not shown.
    return { shown: this.roots.length > 1 ? prefixed : dir, searched: prefixed };
  }

  /** Files matching an IntelliJ file query, best first. */
  queryFiles(query: ParsedQuery, limit: number): FileHit[] {
    if (query.name === '' && !query.path) {
      return [];
    }
    const scored: { hit: FileHit; score: number; text: string }[] = [];
    for (const file of this.files.values()) {
      const slash = file.rel.lastIndexOf('/');
      const name = file.rel.slice(slash + 1);
      const dir = this.displayDir(file);
      const match = matchFile(query, name, dir.searched);
      if (match) {
        scored.push({ hit: { path: file.path, name, relativeDir: dir.shown }, score: match.score, text: dir.shown + name });
      }
    }
    return top(scored, limit).map((s) => s.hit);
  }

  /** Declarations whose name matches `typed` (IntelliJ camel humps), best first. */
  querySymbols(typed: string, classesOnly: boolean, limit: number): SymbolHit[] {
    const pattern = typed.trim();
    if (pattern === '') {
      return [];
    }
    const mask = charMask(pattern.replace(/\s+/g, ''));
    const last = this.lastSearch;
    const narrowing = last && last.generation === this.generation && last.classesOnly === classesOnly && pattern.startsWith(last.pattern);
    const scores = new Map<string, number | undefined>();
    const score = (name: string): number | undefined => {
      if (scores.has(name)) {
        return scores.get(name);
      }
      const s = matchName(pattern, name)?.score;
      scores.set(name, s);
      return s;
    };
    const matches: Candidate[] = [];
    const scored: { hit: Candidate; score: number; text: string }[] = [];
    const consider = (file: FileEntry, symbol: StoredSymbol) => {
      if ((symbol.mask & mask) !== mask || (classesOnly && !CLASS_KINDS.has(symbol.kind))) {
        return;
      }
      const s = score(symbol.name);
      if (s !== undefined) {
        matches.push({ file, symbol });
        scored.push({ hit: { file, symbol }, score: s, text: symbol.name });
      }
    };
    if (narrowing) {
      for (const c of last.matches) {
        consider(c.file, c.symbol);
      }
    } else {
      for (const file of this.files.values()) {
        for (const symbol of file.symbols ?? []) {
          consider(file, symbol);
        }
      }
    }
    this.lastSearch = { pattern, classesOnly, generation: this.generation, matches };
    return top(scored, limit).map(({ hit: { file, symbol } }) => {
      const root = this.roots[file.root]?.name ?? '';
      const { mask: _mask, ...plain } = symbol;
      void _mask;
      return { ...plain, path: file.path, relativePath: this.roots.length > 1 ? `${root}/${file.rel}` : file.rel };
    });
  }

  /** Everything, to save. */
  records(): FileRecord[] {
    const records: FileRecord[] = [];
    for (const file of this.files.values()) {
      records.push(toRecord(file));
    }
    return records;
  }

  record(fsPath: string): FileRecord | undefined {
    const file = this.get(fsPath);
    return file && toRecord(file);
  }

  /** Restores saved files (those outside the workspace folders are left out). */
  load(records: Iterable<FileRecord>): void {
    for (const [fsPath, mtime, size, version, symbols] of records) {
      this.put(
        fsPath,
        mtime,
        size,
        version,
        symbols === 0 ? undefined : symbols.map(([name, kind, line, character, container]) => (container ? { name, kind, line, character, container } : { name, kind, line, character })),
      );
    }
  }
}

function toRecord(file: FileEntry): FileRecord {
  return [file.path, file.mtime, file.size, file.version, file.symbols ? file.symbols.map((s) => (s.container ? [s.name, s.kind, s.line, s.character, s.container] : [s.name, s.kind, s.line, s.character])) : 0];
}

/** The `limit` best: higher score, then shorter text, then alphabetical. */
function top<T extends { score: number; text: string }>(items: T[], limit: number): T[] {
  items.sort((a, b) => b.score - a.score || a.text.length - b.text.length || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));
  return items.length > limit ? items.slice(0, limit) : items;
}
