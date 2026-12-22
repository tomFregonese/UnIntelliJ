/** What Build Project (Ctrl+F9) has to build. Pure: no `vscode` import. */
import * as path from 'node:path';

/** The outermost of these directories: a parent pom.xml builds its modules. */
export function outermost(dirs: readonly string[]): string[] {
  return dirs.filter((dir) => !dirs.some((other) => other !== dir && dir.startsWith(other + path.sep)));
}

/**
 * The TypeScript configuration to check in each directory: `tsconfig.app.json` when there is one
 * (Angular and Vite, whose `tsconfig.json` only points to it).
 */
export function tsconfigs(files: readonly string[]): string[] {
  const byDir = new Map<string, string>();
  for (const file of files) {
    const dir = path.dirname(file);
    if (path.basename(file) === 'tsconfig.app.json' || !byDir.has(dir)) {
      byDir.set(dir, file);
    }
  }
  return [...byDir.values()];
}

/** Errors and warnings of `ngc` (NG codes, templates) on top of `tsc`'s, and javac's as Maven prints them. */
export const PROBLEM_MATCHERS = [
  {
    name: 'unintellij-typescript',
    label: 'TypeScript and Angular',
    owner: 'unintellij-build',
    source: 'build',
    applyTo: 'allDocuments',
    fileLocation: ['relative', '${workspaceFolder}'],
    pattern: { regexp: '^(\\S.*?)[(:](\\d+)[,:](\\d+)\\)?\\s*[:-]\\s+(error|warning)\\s+((?:TS|NG)-?\\d+)\\s*:\\s*(.*)$', file: 1, line: 2, column: 3, severity: 4, code: 5, message: 6 },
  },
  {
    name: 'unintellij-maven',
    label: 'Maven',
    owner: 'unintellij-build',
    source: 'build',
    applyTo: 'allDocuments',
    fileLocation: 'absolute',
    pattern: { regexp: '^\\[(ERROR|WARNING)\\]\\s+(?:/(?=[A-Za-z]:))?(.*\\.java):\\[(\\d+),(\\d+)\\]\\s+(.*)$', severity: 1, file: 2, line: 3, column: 4, message: 5 },
  },
];
