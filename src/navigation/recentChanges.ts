import { readdir, readFile, stat } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { fileIconPath } from '../search/fileIcons';
import { NavigationHistory } from '../search/history';
import { getGitApi } from '../vcs/gitApi';
import { Change, Copy, FileCopies, folderName, readCopies, recentChanges } from './recentChangesLogic';

const SCHEME = 'unintellij-local-history';
const INDEX = 'entries.json';
/** Folders of the history read, the last changed first: it holds the files of every project. */
const MAX_FOLDERS = 500;
const MAX_CHANGES = 50;

/** IntelliJ's Recent Changes: the last saved changes of the project, each opening its diff. */
export class RecentChanges implements vscode.Disposable {
  /** `User/History`, next to the storage of the extensions. */
  private readonly root: string;
  private readonly disposables: vscode.Disposable[];

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly history: NavigationHistory,
  ) {
    this.root = path.join(context.globalStorageUri.fsPath, '..', '..', 'History');
    this.disposables = [
      // Read-only copies, under the name of the file for its language and icon.
      vscode.workspace.registerTextDocumentContentProvider(SCHEME, { provideTextDocumentContent: (uri) => readFile(path.join(this.root, uri.query), 'utf8') }),
      vscode.commands.registerCommand('unintellij.recentChanges', () => this.show()),
    ];
  }

  async show(): Promise<void> {
    const changes = await this.changes();
    if (changes.length === 0) {
      void vscode.window.showInformationMessage(t('No recent changes in the local history of VS Code.'));
      return;
    }
    const multiRoot = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
    const items: (vscode.QuickPickItem & { change?: Change })[] = [];
    let day = '';
    for (const change of changes) {
      const changeDay = dayOf(change.after.time);
      if (changeDay !== day) {
        day = changeDay;
        items.push({ label: day, kind: vscode.QuickPickItemKind.Separator });
      }
      const relative = vscode.workspace.asRelativePath(vscode.Uri.parse(change.uri), multiRoot);
      const name = path.posix.basename(relative);
      items.push({ label: name, description: [timeOf(change.after), path.posix.dirname(relative)].filter((d) => d !== '.').join(' · '), iconPath: fileIconPath(this.context.extensionUri, name), change });
    }
    const picked = await vscode.window.showQuickPick(items, { title: t('Recent Changes'), placeHolder: t('Choose a change to see its diff'), matchOnDescription: true });
    if (picked?.change) {
      await this.open(picked.change);
    }
  }

  /** The last changes of the files of the project. */
  async changes(): Promise<Change[]> {
    const names = await readdir(this.root).catch(() => []);
    const folders = await Promise.all(names.map(async (name) => ({ name, time: await modified(path.join(this.root, name)) })));
    const latest = folders.sort((a, b) => b.time - a.time).slice(0, MAX_FOLDERS);
    // The index of a folder is written some minutes after the first save: until then, only its name tells the file.
    const known = new Map([...this.history.files().map((f) => f.uri), ...vscode.workspace.textDocuments.map((d) => d.uri.toString())].map((uri) => [folderName(uri), uri]));
    const files = await Promise.all(latest.map(({ name }) => this.read(name, known.get(name))));
    return recentChanges(
      files.filter((f) => f !== undefined),
      MAX_CHANGES,
    );
  }

  private async read(folder: string, knownUri: string | undefined): Promise<FileCopies | undefined> {
    const directory = path.join(this.root, folder);
    const index = await readFile(path.join(directory, INDEX), 'utf8').catch(() => undefined);
    const uri = readCopies(index, []).uri ?? knownUri;
    if (!uri || !vscode.workspace.getWorkspaceFolder(vscode.Uri.parse(uri))) {
      return undefined;
    }
    const ids = (await readdir(directory).catch(() => [])).filter((id) => id !== INDEX);
    const files = await Promise.all(ids.map(async (id) => ({ id, time: await modified(path.join(directory, id)) })));
    return { uri, copies: readCopies(index, files).copies };
  }

  private async open(change: Change): Promise<void> {
    const file = vscode.Uri.parse(change.uri);
    const copy = ({ id }: Copy): vscode.Uri => file.with({ scheme: SCHEME, authority: '', query: `${folderName(change.uri)}/${id}` });
    const isCurrent = change.latest && (await modified(file.fsPath)) > 0;
    const right = isCurrent ? file : copy(change.after);
    const head = change.before ? undefined : await committed(file);
    const from = change.before ?? change.first;
    if (!head && from === change.after) {
      await vscode.commands.executeCommand('vscode.open', right); // A file with one save and no commit: all of it is new.
      return;
    }
    const title = `${path.posix.basename(file.path)} (${head ? 'HEAD' : timeOf(from)} ↔ ${isCurrent ? t('Current') : timeOf(change.after)})`;
    await vscode.commands.executeCommand('vscode.diff', head ?? copy(from), right, title, { preview: true });
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

/** Time of the last change of a file or folder; 0 when there is none. */
const modified = (file: string): Promise<number> => stat(file).then(
  (s) => s.mtimeMs,
  () => 0,
);

/** The file in the last commit: VS Code keeps no copy of what was there before the first save. */
async function committed(file: vscode.Uri): Promise<vscode.Uri | undefined> {
  const uri = (await getGitApi())?.toGitUri(file, 'HEAD');
  return uri && vscode.workspace.openTextDocument(uri).then(
    () => uri,
    () => undefined,
  );
}

const timeOf = ({ time }: Copy): string => new Date(time).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

function dayOf(time: number): string {
  const day = new Date(time).toDateString();
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  return day === new Date().toDateString() ? t('Today') : day === yesterday.toDateString() ? t('Yesterday') : new Date(time).toLocaleDateString();
}
