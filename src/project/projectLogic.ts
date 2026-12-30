/**
 * Project view rules (IntelliJ's Project tool window): modules, source/test/resource roots,
 * excluded folders, Java packages. Pure: no `vscode` import. Paths use '/' separators.
 */

import { t } from '../i18n/i18n';

export type ProjectMode = 'project' | 'packages' | 'files' | 'openFiles' | 'changedFiles';

export const PROJECT_MODES: { id: ProjectMode; label: string; description: string }[] = [
  { id: 'project', label: 'Project', description: 'Modules with their source roots' },
  { id: 'packages', label: 'Packages', description: 'Java packages' },
  { id: 'files', label: 'Project Files', description: 'All files, as on disk' },
  { id: 'openFiles', label: 'Open Files', description: 'Files open in the editor' },
  { id: 'changedFiles', label: 'Changed Files', description: 'Files with local changes' },
];

/** Build files that make a folder a module. */
export const MODULE_MARKERS = ['pom.xml', 'build.gradle', 'build.gradle.kts', 'package.json', 'angular.json'];

/** Folders IntelliJ marks as excluded (orange) in a typical Maven / Angular project. */
export const EXCLUDED_FOLDERS = new Set(['node_modules', 'target', 'dist', 'out', 'build', '.angular', '.idea', '.gradle', 'coverage']);

export type RootKind = 'source' | 'test' | 'resources' | 'testResources' | 'excluded' | undefined;

/** Kind of a folder from its path relative to its module (Maven / Angular conventions). */
export function rootKind(relativeToModule: string, name: string): RootKind {
  if (EXCLUDED_FOLDERS.has(name)) {
    return 'excluded';
  }
  switch (relativeToModule) {
    case 'src/main/java':
    case 'src/main/kotlin':
      return 'source';
    case 'src/test/java':
    case 'src/test/kotlin':
      return 'test';
    case 'src/main/resources':
      return 'resources';
    case 'src/test/resources':
      return 'testResources';
    default:
      // Angular: `src` of a module with angular.json is the source root.
      return undefined;
  }
}

/** Whether Run Tests is offered on a row: folders, packages, spec files and Java files of a test source root. */
export function mayHaveTests(node: { id: string; name: string; kind: string }): boolean {
  return node.kind === 'folder' || node.kind === 'package' || (node.kind === 'file' && (/\.(spec|test)\.[cm]?[jt]sx?$/.test(node.name) || /\/src\/\w*test\w*\/.*\.java$/i.test(node.id)));
}

/** Icon file (in icons/files) for a folder kind. */
export function folderIcon(kind: RootKind, isModule: boolean): string | undefined {
  if (isModule) {
    return 'rootFolder';
  }
  switch (kind) {
    case 'source':
      return 'folder_sourceRoot';
    case 'test':
      return 'folder_testRoot';
    case 'resources':
    case 'testResources':
      return 'folder_resourcesRoot';
    case 'excluded':
      return 'folder_excludeRoot';
    default:
      return undefined;
  }
}

/** IntelliJ order: folders first, then files, each alphabetical (case-insensitive). */
export function compareEntries(a: { name: string; directory: boolean }, b: { name: string; directory: boolean }): number {
  if (a.directory !== b.directory) {
    return a.directory ? -1 : 1;
  }
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
}

/** Path shown dimmed next to a module root, `~` for the home directory. */
export function displayPath(fsPath: string, home: string): string {
  const normalized = fsPath.replace(/\\/g, '/');
  const homeNormalized = home.replace(/\\/g, '/');
  return homeNormalized && normalized.startsWith(`${homeNormalized}/`) ? `~${normalized.slice(homeNormalized.length)}` : normalized;
}

/**
 * Java packages from source files relative to a source root (`com/acme/App.java`):
 * package name → files, sorted. Files at the root are in the default package ('').
 */
export function groupPackages(relativeFiles: readonly string[]): Map<string, string[]> {
  const packages = new Map<string, string[]>();
  for (const file of [...relativeFiles].sort()) {
    const slash = file.lastIndexOf('/');
    const pkg = slash < 0 ? '' : file.slice(0, slash).replace(/\//g, '.');
    const list = packages.get(pkg) ?? [];
    list.push(file);
    packages.set(pkg, list);
  }
  return new Map([...packages.entries()].sort(([a], [b]) => a.localeCompare(b)));
}

/** Rejects names that cannot be created (IntelliJ shows the same kind of inline error). */
export function validateFileName(name: string): string | undefined {
  if (!name.trim()) {
    return t('Name cannot be empty');
  }
  if (/[<>:"|?*\\]/.test(name) || name.split('/').some((part) => part === '..')) {
    return t('Invalid characters in name');
  }
  return undefined;
}

/** What a rename selects: the name without its extension. */
export function stemRange(name: string): [number, number] {
  const dot = name.lastIndexOf('.');
  return [0, dot > 0 ? dot : name.length];
}

/**
 * The names from `root` down to `file` (both file system paths), undefined when `file` is not
 * under `root`. `ignoreCase` on Windows, where `C:\Dev` and `c:\dev` are the same folder: VS Code
 * gives files opened from other extensions (Java's Ctrl+click…) differently cased drive letters.
 */
export function pathSegments(root: string, file: string, ignoreCase: boolean): string[] | undefined {
  const normalize = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
  const base = normalize(root);
  const target = normalize(file);
  const same = (a: string, b: string) => (ignoreCase ? a.toLowerCase() === b.toLowerCase() : a === b);
  if (same(base, target)) {
    return [];
  }
  if (!same(target.slice(0, base.length + 1), `${base}/`)) {
    return undefined;
  }
  return target.slice(base.length + 1).split('/').filter(Boolean);
}

/** Whether a directory entry is the path segment looked for (case-insensitive on Windows). */
export function sameName(entry: string, segment: string, ignoreCase: boolean): boolean {
  return ignoreCase ? entry.toLowerCase() === segment.toLowerCase() : entry === segment;
}

/** A `files.exclude` glob (`**`, `*`, `?`, `{a,b}`, `[abc]`) as a regular expression on a '/' path. */
export function globToRegExp(glob: string): RegExp {
  let out = '';
  let braces = 0;
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') {
      const slash = glob[i + 2] === '/';
      out += slash ? '(?:.*/)?' : '.*';
      i += slash ? 2 : 1;
    } else if (c === '*') {
      out += '[^/]*';
    } else if (c === '?') {
      out += '[^/]';
    } else if (c === '{') {
      braces++;
      out += '(?:';
    } else if (c === '}' && braces > 0) {
      braces--;
      out += ')';
    } else if (c === ',' && braces > 0) {
      out += '|';
    } else if (c === '[') {
      const end = glob.indexOf(']', i);
      if (end > i) {
        out += `[${glob.slice(i + 1, end).replace(/^!/, '^').replace(/\\/g, '\\\\')}]`;
        i = end;
      } else {
        out += '\\[';
      }
    } else {
      out += c.replace(/[.+^$()|\\/]/g, '\\$&');
    }
  }
  return new RegExp(`^${out}$`);
}

/** Whether `files.exclude` hides the path (relative to its workspace folder, '/' separators). */
export function isHiddenPath(relative: string, patterns: readonly string[]): boolean {
  const path = relative.replace(/\\/g, '/').replace(/^\.\//, '');
  return patterns.some((p) => globToRegExp(p.replace(/^\.\//, '').replace(/\/$/, '')).test(path));
}

/**
 * Runs `task` one at a time: the calls made while it runs share one more run after it. The task is always
 * awaited, so the "running" state is cleared after it was set, even for a task that has nothing to do.
 */
export function oneAtATime(task: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | undefined;
  let again = false;
  return () => {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await task();
        } while (again);
      } finally {
        running = undefined;
      }
    })();
    return running;
  };
}

/** The top row that Collapse All leaves open, like IntelliJ: the only one of the tree, when it is open. */
export function topLeftOpen(tops: readonly string[], open: ReadonlySet<string>): string | undefined {
  return tops.length === 1 && open.has(tops[0]) ? tops[0] : undefined;
}

/** The row still shown after Collapse All for a selected one, given the rows from the top of the tree down to it. */
export function rowAfterCollapse(path: readonly string[], topOpen: string | undefined): string {
  return path[0] === topOpen && path.length > 1 ? path[1] : path[0];
}
