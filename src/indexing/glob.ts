/**
 * VS Code glob patterns (`files.exclude`, `search.exclude`) as regular expressions. Pure: no `vscode`
 * import (runs in the indexing worker).
 *
 * Patterns apply to paths relative to a workspace folder, with `/` separators. Like VS Code's
 * explorer, a folder that matches excludes everything inside it (`**∕node_modules` hides its files).
 */

/** One pattern as a regular expression source (anchored by the caller). */
export function globToRegExp(glob: string): string {
  let out = '';
  let i = 0;
  let braces = 0;
  while (i < glob.length) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        const atStart = i === 0 || glob[i - 1] === '/';
        const atEnd = i + 2 === glob.length || glob[i + 2] === '/';
        if (atStart && glob[i + 2] === '/') {
          out += '(?:.*/)?'; // `**/` : any folders, or none
          i += 3;
          continue;
        }
        if (atStart && atEnd) {
          out += '.*';
          i += 2;
          continue;
        }
        out += '.*';
        i += 2;
        continue;
      }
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
      const end = glob.indexOf(']', i + 1);
      if (end < 0) {
        out += '\\[';
      } else {
        let inner = glob.slice(i + 1, end);
        if (inner.startsWith('!')) {
          inner = `^${inner.slice(1)}`;
        }
        out += `[${inner.replace(/\\/g, '\\\\')}]`;
        i = end;
      }
    } else if (c === '/' && glob.slice(i) === '/**') {
      out += '(?:/.*)?'; // `dir/**` also matches `dir` itself
      i += 3;
      continue;
    } else {
      out += c.replace(/[.+^$()|\\]/g, '\\$&');
    }
    i++;
  }
  return out;
}

/** Excluded paths of a workspace folder, from glob patterns. */
export class Exclusions {
  private readonly pattern: RegExp | undefined;

  constructor(globs: readonly string[], ignoreCase = false) {
    const sources = globs
      .map((g) => g.trim().replace(/\\/g, '/').replace(/^\.\//, ''))
      .filter((g) => g !== '' && !g.startsWith('/') && !/^[a-zA-Z]:/.test(g))
      .map(globToRegExp);
    this.pattern = sources.length === 0 ? undefined : new RegExp(`^(?:${sources.join('|')})$`, ignoreCase ? 'i' : '');
  }

  /** Whether `relative` (no leading slash) matches a pattern itself. Folders: check before walking in. */
  matches(relative: string): boolean {
    return this.pattern !== undefined && this.pattern.test(relative);
  }

  /** Whether `relative` or one of its parent folders is excluded. */
  excludes(relative: string): boolean {
    if (!this.pattern) {
      return false;
    }
    if (this.pattern.test(relative)) {
      return true;
    }
    for (let slash = relative.indexOf('/'); slash > 0; slash = relative.indexOf('/', slash + 1)) {
      if (this.pattern.test(relative.slice(0, slash))) {
        return true;
      }
    }
    return false;
  }
}
