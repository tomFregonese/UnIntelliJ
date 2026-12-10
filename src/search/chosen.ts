import * as vscode from 'vscode';
import { ChosenEntry, chosenAfterRename, chosenFor, recordChoice } from './chosenLogic';

const KEY = 'searchEverywhere.chosen';

/** Search Everywhere results chosen in this workspace, kept across sessions. */
export class ChosenResults implements vscode.Disposable {
  private entries: ChosenEntry[];
  private readonly disposables: vscode.Disposable[] = [];
  private saveTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly state: vscode.Memento) {
    this.entries = state.get<ChosenEntry[]>(KEY, []);
    this.disposables.push(
      vscode.workspace.onDidDeleteFiles((event) => {
        for (const uri of event.files) {
          this.entries = chosenAfterRename(this.entries, uri.toString(), undefined);
        }
        this.scheduleSave();
      }),
      vscode.workspace.onDidRenameFiles((event) => {
        for (const { oldUri, newUri } of event.files) {
          this.entries = chosenAfterRename(this.entries, oldUri.toString(), newUri.toString());
        }
        this.scheduleSave();
      }),
    );
    void this.forgetMissing();
  }

  /** Files deleted outside VS Code (git, another tool) while it was closed. */
  private async forgetMissing(): Promise<void> {
    const uris = [...new Set(this.entries.flatMap((e) => (e.uri ? [e.uri] : [])))];
    const missing = new Set<string>();
    await Promise.all(
      uris.map(async (uri) => {
        try {
          await vscode.workspace.fs.stat(vscode.Uri.parse(uri));
        } catch (error) {
          if (error instanceof vscode.FileSystemError && error.code === 'FileNotFound') {
            missing.add(uri);
          }
        }
      }),
    );
    if (missing.size > 0) {
      this.entries = this.entries.filter((e) => !e.uri || !missing.has(e.uri));
      this.scheduleSave();
    }
  }

  for(raw: string): ChosenEntry[] {
    return chosenFor(this.entries, raw, Date.now());
  }

  record(entry: Omit<ChosenEntry, 'queries'>, raw: string): void {
    this.entries = recordChoice(this.entries, entry, raw, Date.now());
    this.scheduleSave();
  }

  private scheduleSave(): void {
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => void this.state.update(KEY, this.entries), 1000);
  }

  dispose(): void {
    clearTimeout(this.saveTimer);
    void this.state.update(KEY, this.entries);
    this.disposables.forEach((d) => d.dispose());
  }
}
