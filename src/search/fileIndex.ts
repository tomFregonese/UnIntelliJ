import * as path from 'node:path';
import * as vscode from 'vscode';
import { excludedGlobs, toExcludeGlob } from './excludes';

export interface IndexedFile {
  uri: vscode.Uri;
  name: string;
  /** Directory relative to its workspace folder, prefixed with the folder name in multi-root workspaces. */
  relativeDir: string;
}

const MAX_FILES = 200_000;

/**
 * List of workspace files, one per "include non-project items" mode, kept in memory: the files
 * Search Everywhere shows with non-project items, and the project's when the project index is not
 * available (folders not on the local disk).
 *
 * - Created files make the list rebuild behind; until then searches use the previous list, and
 *   `onDidUpdate` tells when the new one is there. Deleted files leave the list at once.
 * - Folders or exclusions changed: the list is rebuilt before use (never a wrong exclusion).
 */
export class FileIndex implements vscode.Disposable {
  private readonly lists = new Map<boolean, IndexedFile[]>();
  private readonly builds = new Map<boolean, Promise<IndexedFile[]>>();
  /** Modes whose list misses created files. */
  private readonly stale = new Set<boolean>();
  private readonly updated = new vscode.EventEmitter<void>();
  /** A list was rebuilt with changes the previous searches did not see. */
  readonly onDidUpdate = this.updated.event;
  private readonly disposables: vscode.Disposable[] = [];

  constructor() {
    const watcher = vscode.workspace.createFileSystemWatcher('**/*', false, true, false);
    const forget = (): void => {
      this.lists.clear();
      this.builds.clear();
      this.stale.clear();
    };
    this.disposables.push(
      watcher,
      this.updated,
      watcher.onDidCreate(() => {
        this.stale.add(true).add(false);
      }),
      watcher.onDidDelete((uri) => {
        const removed = uri.toString();
        const folder = `${removed}/`;
        for (const [mode, files] of this.lists) {
          this.lists.set(
            mode,
            files.filter((f) => {
              const s = f.uri.toString();
              return s !== removed && !s.startsWith(folder);
            }),
          );
        }
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(forget),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (['files.exclude', 'search.exclude', 'unintellij.searchEverywhere.excludePatterns'].some((s) => e.affectsConfiguration(s))) {
          forget();
        }
      }),
    );
  }

  async files(includeNonProjectItems: boolean): Promise<IndexedFile[]> {
    const list = this.lists.get(includeNonProjectItems);
    if (list && !this.stale.has(includeNonProjectItems)) {
      return list;
    }
    const build = this.rebuild(includeNonProjectItems);
    // A previous list answers at once; the new one comes with onDidUpdate.
    return list ?? build;
  }

  /** Whether the list was built in this session and no file was created since (else it may list moved files). */
  isFresh(includeNonProjectItems: boolean): boolean {
    return !this.stale.has(includeNonProjectItems) && !this.builds.has(includeNonProjectItems);
  }

  private rebuild(mode: boolean): Promise<IndexedFile[]> {
    let build = this.builds.get(mode);
    if (!build) {
      this.stale.delete(mode);
      const before = this.lists.get(mode);
      build = this.build(mode).then(
        (files) => {
          if (this.builds.get(mode) === build) {
            this.builds.delete(mode);
            this.lists.set(mode, files);
            if (before && !sameFiles(before, files)) {
              this.updated.fire();
            }
          }
          return files;
        },
        (error: unknown) => {
          this.builds.delete(mode);
          throw error;
        },
      );
      this.builds.set(mode, build);
    }
    return build;
  }

  private async build(includeNonProjectItems: boolean): Promise<IndexedFile[]> {
    const exclude = toExcludeGlob(excludedGlobs(includeNonProjectItems));
    // `null` disables files.exclude; we pass our own complete list instead.
    const uris = await vscode.workspace.findFiles('**/*', exclude ?? null, MAX_FILES);
    return uris.map(indexed);
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

function indexed(uri: vscode.Uri): IndexedFile {
  const multiRoot = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
  const relative = vscode.workspace.asRelativePath(uri, multiRoot);
  const dir = path.posix.dirname(relative.replace(/\\/g, '/'));
  return { uri, name: path.posix.basename(uri.path), relativeDir: dir === '.' ? '' : dir };
}

function sameFiles(a: readonly IndexedFile[], b: readonly IndexedFile[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  const set = new Set(a.map((f) => f.uri.toString()));
  return b.every((f) => set.has(f.uri.toString()));
}
