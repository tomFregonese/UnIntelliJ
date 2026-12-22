import { spawn } from 'node:child_process';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { excludedGlobs } from '../search/excludes';
import { ripgrepPath } from '../search/ripgrep';

/** Files of the workspace with these extensions, only those containing `pattern` when given. Found by VS Code's ripgrep. */
export async function sourceFiles(extensions: readonly string[], pattern?: string): Promise<string[]> {
  const folders = (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file').map((f) => f.uri.fsPath);
  const args = pattern === undefined ? ['--files'] : ['--files-with-matches'];
  return (await Promise.all(folders.map((folder) => ripgrep(folder, [...args, ...extensions.flatMap((e) => ['-g', `*.${e}`])], pattern)))).flat();
}

function ripgrep(folder: string, args: readonly string[], pattern?: string): Promise<string[]> {
  const rg = ripgrepPath();
  if (!rg) {
    return Promise.resolve([]);
  }
  const excludes = excludedGlobs(false).flatMap((glob) => ['-g', `!${glob.replace(/^\*\*\//, '')}`]);
  return new Promise((resolve) => {
    let output = '';
    const child = spawn(rg, [...args, ...excludes, '--', ...(pattern === undefined ? [] : [pattern]), '.'], { cwd: folder });
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (output += chunk));
    child.on('error', () => resolve([]));
    child.on('close', () => resolve(output.split(/\r?\n/).filter(Boolean).sort().map((file) => path.join(folder, file))));
  });
}
