import { promises as fs } from 'node:fs';
import * as vscode from 'vscode';
import { Endpoint, endpoints, MAPPING_PATTERN } from './endpointsLogic';
import { sourceFiles } from './javaFiles';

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
    const found = await sourceFiles(['java', 'kt'], MAPPING_PATTERN);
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
