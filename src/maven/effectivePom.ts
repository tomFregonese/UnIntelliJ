import { mkdtemp, readFile, rm } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { mavenExecution } from '../run/shell';

const SCHEME = 'unintellij-effective-pom';

/** IntelliJ's Show Effective POM: what Maven's help plugin gives (parents, profiles and defaults merged), read-only. */
export class EffectivePom implements vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.changed.event;
  private readonly contents = new Map<string, string>();
  private readonly registration = vscode.workspace.registerTextDocumentContentProvider(SCHEME, this);

  provideTextDocumentContent(uri: vscode.Uri): string {
    return this.contents.get(uri.toString()) ?? '';
  }

  /** `argsFor`: the Maven arguments of the window (profiles, offline…) for these goals. */
  async show(project: { name: string; pom: vscode.Uri; folder: vscode.WorkspaceFolder | undefined }, cwd: string, argsFor: (goals: string[]) => string[]): Promise<void> {
    const temporary = await mkdtemp(path.join(os.tmpdir(), 'unintellij-pom-'));
    try {
      const output = path.join(temporary, 'effective-pom.xml');
      // The project alone: from an aggregator, Maven would write all the modules.
      const args = argsFor(['help:effective-pom', '-N', `-Doutput=${output}`]);
      const title = t('Effective POM of {0}', project.name);
      const code = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title }, () => run(title, project.folder, mavenExecution(cwd, args)));
      const content = await readFile(output, 'utf8').catch(() => undefined);
      if (content === undefined) {
        void vscode.window.showErrorMessage(t('Maven could not give the effective POM (exit code {0}). See the Run panel for details.', code ?? '?'));
        return;
      }
      const uri = vscode.Uri.from({ scheme: SCHEME, path: `/${project.name}-effective-pom.xml`, query: project.pom.toString() });
      this.contents.set(uri.toString(), content);
      this.changed.fire(uri);
      await vscode.window.showTextDocument(uri, { preview: false });
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  }

  dispose(): void {
    this.registration.dispose();
    this.changed.dispose();
  }
}

/** Runs Maven behind the scenes: its terminal shows only when it fails. */
async function run(name: string, folder: vscode.WorkspaceFolder | undefined, execution: vscode.ShellExecution): Promise<number | undefined> {
  const task = new vscode.Task({ type: 'unintellij-maven', args: execution.args }, folder ?? vscode.TaskScope.Workspace, name, 'maven', execution);
  task.presentationOptions = { reveal: vscode.TaskRevealKind.Silent, panel: vscode.TaskPanelKind.Dedicated, clear: true };
  const started = await vscode.tasks.executeTask(task);
  return new Promise((resolve) => {
    const listener = vscode.tasks.onDidEndTaskProcess((e) => {
      if (e.execution === started) {
        listener.dispose();
        resolve(e.exitCode);
      }
    });
  });
}

const EMPTY_SETTINGS = `<?xml version="1.0" encoding="UTF-8"?>
<settings xmlns="http://maven.apache.org/SETTINGS/1.2.0"
          xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"
          xsi:schemaLocation="http://maven.apache.org/SETTINGS/1.2.0 https://maven.apache.org/xsd/settings-1.2.0.xsd">
</settings>
`;

/** IntelliJ's Open settings.xml: Maven's user settings, created when asked. */
export async function openMavenSettings(): Promise<void> {
  const file = vscode.Uri.file(path.join(os.homedir(), '.m2', 'settings.xml'));
  const exists = await vscode.workspace.fs.stat(file).then(
    () => true,
    () => false,
  );
  if (!exists) {
    const create = t('Create');
    if ((await vscode.window.showInformationMessage(t('{0} does not exist.', file.fsPath), create)) !== create) {
      return;
    }
    await vscode.workspace.fs.writeFile(file, Buffer.from(EMPTY_SETTINGS));
  }
  await vscode.window.showTextDocument(file);
}
