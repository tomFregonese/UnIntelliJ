import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import type { ProjectContext } from '../project/projectProtocol';
import { ANGULAR_COLLECTION, collectionsOf, createdFiles, extendedCollections, mainFile, optionsOf, parseCollection, Schematic } from './schematicLogic';

const CONTEXT = 'unintellij.angularProject';

type Listed = Schematic & { schemaFile?: string };

/** WebStorm's New › Angular Schematic…: the project's own Angular CLI creates a component, a service… */
export class AngularSchematics implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[];

  constructor(private readonly log: vscode.LogOutputChannel) {
    const watcher = vscode.workspace.createFileSystemWatcher('**/angular.json', false, true, false);
    const update = () => void this.updateContext();
    this.disposables = [
      watcher,
      watcher.onDidCreate(update),
      watcher.onDidDelete(update),
      vscode.workspace.onDidChangeWorkspaceFolders(update),
      vscode.commands.registerCommand('unintellij.angular.generate', (ctx?: ProjectContext) => this.generate(folderOf(ctx))),
    ];
    update();
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }

  private async updateContext(): Promise<void> {
    const found = await vscode.workspace.findFiles('**/angular.json', '**/node_modules/**', 1);
    await vscode.commands.executeCommand('setContext', CONTEXT, found.length > 0);
  }

  private async generate(folder: string | undefined): Promise<void> {
    const root = folder && angularRoot(folder);
    if (!root) {
      void vscode.window.showInformationMessage(t('This folder is not in an Angular project.'));
      return;
    }
    let cli: string;
    let schematics: Listed[];
    try {
      cli = path.join(path.dirname(createRequire(path.join(root, 'angular.json')).resolve('@angular/cli/package.json')), 'bin', 'ng.js');
      schematics = await this.list(root, cli);
    } catch (error) {
      this.log.warn(`Angular schematics of ${root}: ${String(error)}`);
      void vscode.window.showWarningMessage(t('The Angular CLI is not in the node_modules of this project: run npm install first.'));
      return;
    }
    const picked = await vscode.window.showQuickPick(
      schematics.map((schematic) => ({ label: schematic.id, description: schematic.description, schematic })),
      { title: t('New Angular Schematic'), matchOnDescription: true },
    );
    if (!picked) {
      return;
    }
    const options = picked.schematic.schemaFile ? optionsOf(await readJson(picked.schematic.schemaFile)) : [];
    const typed = await vscode.window.showInputBox({
      title: `ng generate ${picked.label}`,
      placeHolder: t('Name, then options if needed'),
      prompt: options.length > 0 ? t('Options: {0}', options.join(' ')) : undefined,
    });
    if (typed === undefined) {
      return;
    }
    // ng edits files too (a module that declares the component): it must read what is on the screen.
    await vscode.workspace.saveAll(false);
    const args = ['generate', picked.label, ...typed.split(/\s+/).filter(Boolean), '--no-interactive'];
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: `ng generate ${picked.label}` }, async () => {
      try {
        const output = await runNg(cli, args, folder);
        this.log.info(`ng ${args.join(' ')}\n${output}`);
        const file = mainFile(createdFiles(output));
        if (file) {
          await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, file)));
        } else {
          void vscode.window.showInformationMessage(t('Nothing was created: the files are already there.'));
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.log.error(`ng ${args.join(' ')}\n${message}`);
        void vscode.window.showErrorMessage(message);
      }
    });
  }

  private async list(root: string, cli: string): Promise<Listed[]> {
    const lists = await Promise.all(
      collectionsOf(await readJson(path.join(root, 'angular.json'))).map((name) =>
        this.collection(name, root, cli).catch((error) => {
          this.log.warn(`Angular schematics of ${name}: ${String(error)}`);
          return [];
        }),
      ),
    );
    const all = lists.flat();
    if (all.length === 0) {
      throw new Error('no schematics found');
    }
    return all.filter((s, i) => all.findIndex((other) => other.id === s.id) === i);
  }

  private async collection(name: string, root: string, cli: string): Promise<Listed[]> {
    // Angular's own collection is a dependency of the CLI, not of the project.
    const manifest = createRequire(name === ANGULAR_COLLECTION ? cli : path.join(root, 'angular.json')).resolve(`${name}/package.json`);
    const file = path.join(path.dirname(manifest), (await readJson<{ schematics: string }>(manifest)).schematics);
    const content = await readJson<Parameters<typeof parseCollection>[1]>(file);
    const own = parseCollection(name, content).map((s) => ({ ...s, schemaFile: s.schema && path.join(path.dirname(file), s.schema) }));
    const inherited = await Promise.all(
      extendedCollections(content)
        .filter((other) => other !== name)
        .map((other) => this.collection(other, root, cli)),
    );
    return [...own, ...inherited.flat()];
  }
}

/** Where the new files go: the row of the Project view, else the folder of the current file, else the project. */
function folderOf(ctx?: ProjectContext): string | undefined {
  const row = ctx?.ids?.[0];
  if (row) {
    const { fsPath } = vscode.Uri.parse(row);
    return ctx.webviewSection === 'folder' ? fsPath : path.dirname(fsPath);
  }
  const current = vscode.window.activeTextEditor?.document.uri;
  return current?.scheme === 'file' ? path.dirname(current.fsPath) : vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
}

function angularRoot(folder: string): string | undefined {
  for (let dir = folder; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'angular.json'))) {
      return dir;
    }
    if (dir === path.dirname(dir)) {
      return undefined;
    }
  }
}

async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(file, 'utf8')) as T;
}

/** Without a shell (what is typed stays plain arguments) and without the CLI's usage statistics. */
function runNg(cli: string, args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('node', [cli, ...args], { cwd, timeout: 120_000, windowsHide: true, env: { ...process.env, NG_CLI_ANALYTICS: 'false', NO_COLOR: '1' } }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr.trim() || error.message));
      } else {
        resolve(stdout);
      }
    });
  });
}
