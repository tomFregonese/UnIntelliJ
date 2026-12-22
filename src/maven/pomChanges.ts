import * as path from 'node:path';
import * as vscode from 'vscode';
import { INTEGRATIONS } from '../integrations';
import { pomSignature } from './pomLogic';

/** The part of the Java extension's API used here. */
interface JavaApi {
  onDidClasspathUpdate?: vscode.Event<vscode.Uri>;
}

const isPom = (uri: vscode.Uri): boolean => uri.scheme === 'file' && path.basename(uri.fsPath) === 'pom.xml';

export const readText = async (uri: vscode.Uri): Promise<string> => Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8');

/**
 * The pom.xml files that changed since the Java extension last loaded them, typed or changed on disk
 * (a branch switch): the "Load Maven Changes" icon shows as long as there is one.
 */
export class PomChanges implements vscode.Disposable {
  /** What was last loaded, per pom.xml. */
  private readonly loaded = new Map<string, string>();
  private readonly changed = new Map<string, vscode.Uri>();
  private readonly disposables: vscode.Disposable[];
  private following: vscode.Disposable | undefined;

  constructor() {
    this.disposables = [
      vscode.workspace.onDidChangeTextDocument((e) => isPom(e.document.uri) && this.compare(e.document.uri, e.document.getText())),
      vscode.workspace.onDidCloseTextDocument((document) => isPom(document.uri) && void this.onFileChanged(document.uri)),
      vscode.workspace.onDidChangeConfiguration((e) => e.affectsConfiguration('java.configuration.updateBuildConfiguration') && this.updateContext()),
      vscode.extensions.onDidChange(() => this.updateContext()),
    ];
  }

  /** A pom.xml was read: the first time, that is what the Java extension loaded too. */
  read(uri: vscode.Uri, text: string): void {
    if (!this.loaded.has(uri.toString())) {
      this.loaded.set(uri.toString(), pomSignature(text));
    }
  }

  async onFileChanged(uri: vscode.Uri): Promise<void> {
    const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString() && d.isDirty);
    try {
      this.compare(uri, open?.getText() ?? (await readText(uri)));
    } catch {
      this.loaded.delete(uri.toString());
      this.changed.delete(uri.toString());
      this.updateContext();
    }
  }

  private compare(uri: vscode.Uri, text: string): void {
    const loaded = this.loaded.get(uri.toString());
    if (loaded === undefined) {
      return;
    }
    this.followJava();
    if (loaded === pomSignature(text)) {
      this.changed.delete(uri.toString());
    } else {
      this.changed.set(uri.toString(), uri);
    }
    this.updateContext();
  }

  /** Saves the pom.xml files being edited, which are read from the disk by everyone. */
  async save(): Promise<void> {
    await Promise.all(vscode.workspace.textDocuments.filter((d) => d.isDirty && isPom(d.uri)).map((d) => d.save()));
  }

  /** Has the Java extension load the changed pom.xml files, or every one of `all` when asked to or when none changed. */
  async load(all: readonly vscode.Uri[], everything: boolean): Promise<void> {
    const uris = everything || this.changed.size === 0 ? [...all] : [...this.changed.values()];
    await Promise.all(uris.map((uri) => this.markLoaded(uri)));
    // Not started yet: it reads the files as they are when it starts.
    if (uris.length > 0 && this.java?.isActive) {
      await vscode.commands.executeCommand('java.projectConfiguration.update', uris);
    }
  }

  private async markLoaded(uri: vscode.Uri): Promise<void> {
    this.loaded.set(uri.toString(), pomSignature(await readText(uri)));
    await this.onFileChanged(uri);
  }

  private get java(): vscode.Extension<JavaApi> | undefined {
    return vscode.extensions.getExtension<JavaApi>(INTEGRATIONS.java.extensionId);
  }

  /** Its own "a build file was modified" question may have been answered: the changes are loaded then. */
  private followJava(): void {
    if (!this.following && this.java?.isActive) {
      this.following = this.java.exports?.onDidClasspathUpdate?.((project) => {
        const pom = vscode.Uri.joinPath(project, 'pom.xml');
        if (this.changed.has(vscode.Uri.file(pom.fsPath).toString())) {
          void this.markLoaded(vscode.Uri.file(pom.fsPath));
        }
      });
    }
  }

  /** Nothing to load by hand without the Java extension, or when it does it at each save. */
  private updateContext(): void {
    const byHand = this.java !== undefined && vscode.workspace.getConfiguration('java').get('configuration.updateBuildConfiguration') !== 'automatic';
    void vscode.commands.executeCommand('setContext', 'unintellij.maven.changes', byHand && this.changed.size > 0);
  }

  dispose(): void {
    this.following?.dispose();
    this.disposables.forEach((d) => d.dispose());
  }
}
