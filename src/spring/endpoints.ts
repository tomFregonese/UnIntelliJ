import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { excludedGlobs } from '../search/excludes';
import { ripgrepPath } from '../search/ripgrep';
import { Endpoint, endpoints, MAPPING_PATTERN } from './endpointsLogic';

export interface EndpointHit extends Endpoint {
  uri: vscode.Uri;
}

/**
 * The Spring endpoints of the workspace. ripgrep finds the files that declare some, each is read
 * again only when it changed.
 */
export class Endpoints {
  private readonly files = new Map<string, { modified: number; endpoints: EndpointHit[] }>();
  /** The last list: there at once when Search Everywhere opens, updated behind. */
  current: readonly EndpointHit[] = [];

  async refresh(): Promise<readonly EndpointHit[]> {
    const folders = (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === 'file').map((f) => f.uri.fsPath);
    const found = (await Promise.all(folders.map(filesWithMappings))).flat();
    const lists = await Promise.all(found.map((file) => this.read(file)));
    for (const file of this.files.keys()) {
      if (!found.includes(file)) {
        this.files.delete(file);
      }
    }
    return (this.current = lists.flat());
  }

  private async read(file: string): Promise<EndpointHit[]> {
    try {
      const modified = (await fs.stat(file)).mtimeMs;
      const known = this.files.get(file);
      if (known?.modified === modified) {
        return known.endpoints;
      }
      const uri = vscode.Uri.file(file);
      const list = endpoints(await fs.readFile(file, 'utf8')).map((endpoint) => ({ ...endpoint, uri }));
      this.files.set(file, { modified, endpoints: list });
      return list;
    } catch {
      return []; // Deleted meanwhile.
    }
  }
}

function filesWithMappings(folder: string): Promise<string[]> {
  const rg = ripgrepPath();
  if (!rg) {
    return Promise.resolve([]);
  }
  const excludes = excludedGlobs(false).flatMap((glob) => ['-g', `!${glob.replace(/^\*\*\//, '')}`]);
  return new Promise((resolve) => {
    let output = '';
    const child = spawn(rg, ['--files-with-matches', '-g', '*.java', '-g', '*.kt', ...excludes, '--', MAPPING_PATTERN, '.'], { cwd: folder });
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (output += chunk));
    child.on('error', () => resolve([]));
    child.on('close', () => resolve(output.split(/\r?\n/).filter(Boolean).sort().map((file) => path.join(folder, file))));
  });
}
