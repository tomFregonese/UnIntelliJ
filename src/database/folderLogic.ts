/**
 * Data source folders of the Database tool window (IntelliJ's data source groups), nested to any
 * depth. A data source stores its folder as a path of names; a folder exists while a data source
 * is in it or in one of its sub-folders. Pure: no `vscode` import.
 */
import type { DataSource } from './dataSourceLogic';

export type FolderPath = readonly string[];

/** Separator typed and shown between folder names. */
export const FOLDER_SEPARATOR = '/';

/** The source's folder, cleaned: names trimmed, empty names dropped. */
export function folderOf(source: DataSource): string[] {
  return cleanPath(source.folder ?? []);
}

function cleanPath(path: readonly unknown[]): string[] {
  return path.filter((name): name is string => typeof name === 'string').map((name) => name.trim()).filter(Boolean);
}

/** `a / b` typed by the user → `['a', 'b']`. */
export function parseFolder(text: string): string[] {
  return cleanPath(text.split(FOLDER_SEPARATOR));
}

/** `['a', 'b']` → `a/b` (what {@link parseFolder} reads back). */
export function formatFolder(path: FolderPath): string {
  return path.join(FOLDER_SEPARATOR);
}

function startsWith(path: FolderPath, prefix: FolderPath): boolean {
  return prefix.length <= path.length && prefix.every((name, i) => path[i] === name);
}

export function samePath(a: FolderPath, b: FolderPath): boolean {
  return a.length === b.length && startsWith(a, b);
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });

/** What a folder (`[]`: the root) shows: its sub-folders by name, then its data sources in their order. */
export function folderContent(sources: readonly DataSource[], path: FolderPath): { folders: string[]; sources: DataSource[] } {
  const folders = new Set<string>();
  const direct: DataSource[] = [];
  for (const source of sources) {
    const folder = folderOf(source);
    if (!startsWith(folder, path)) {
      continue;
    }
    if (folder.length === path.length) {
      direct.push(source);
    } else {
      folders.add(folder[path.length]);
    }
  }
  return { folders: [...folders].sort(byName), sources: direct };
}

/** Data sources in the folder or any of its sub-folders. */
export function sourcesUnder(sources: readonly DataSource[], path: FolderPath): DataSource[] {
  return sources.filter((s) => startsWith(folderOf(s), path));
}

/** Every folder, sub-folders included, in tree order. */
export function allFolders(sources: readonly DataSource[]): string[][] {
  const result: string[][] = [];
  const walk = (path: string[]) => {
    for (const name of folderContent(sources, path).folders) {
      const child = [...path, name];
      result.push(child);
      walk(child);
    }
  };
  walk([]);
  return result;
}

function withFolder(source: DataSource, path: FolderPath): DataSource {
  const next = { ...source };
  if (path.length === 0) {
    delete next.folder;
  } else {
    next.folder = [...path];
  }
  return next;
}

/** Puts the data sources `ids` in `path` (`[]`: out of any folder). */
export function moveSources(sources: readonly DataSource[], ids: readonly string[], path: FolderPath): DataSource[] {
  const target = cleanPath(path);
  return sources.map((s) => (ids.includes(s.id) ? withFolder(s, target) : s));
}

/** Replaces the `from` prefix of the folders under it by `to`. */
function reparent(sources: readonly DataSource[], from: FolderPath, to: FolderPath): DataSource[] {
  return sources.map((s) => {
    const folder = folderOf(s);
    return startsWith(folder, from) ? withFolder(s, [...to, ...folder.slice(from.length)]) : s;
  });
}

/**
 * Moves the folder `path` (with its content) into `parent`. Refused (undefined) into itself or one
 * of its sub-folders. A folder of the same name already there is merged with it.
 */
export function moveFolder(sources: readonly DataSource[], path: FolderPath, parent: FolderPath): DataSource[] | undefined {
  if (path.length === 0 || startsWith(parent, path)) {
    return undefined;
  }
  return reparent(sources, path, [...cleanPath(parent), path[path.length - 1]]);
}

/** Renames the folder's last name (a name of a sibling merges both). Undefined for an empty name. */
export function renameFolder(sources: readonly DataSource[], path: FolderPath, name: string): DataSource[] | undefined {
  const clean = name.trim();
  if (path.length === 0 || !clean || clean.includes(FOLDER_SEPARATOR)) {
    return undefined;
  }
  return reparent(sources, path, [...path.slice(0, -1), clean]);
}

/** Removes the folder: its data sources and sub-folders move up to its parent. */
export function removeFolder(sources: readonly DataSource[], path: FolderPath): DataSource[] {
  return path.length === 0 ? [...sources] : reparent(sources, path, path.slice(0, -1));
}
