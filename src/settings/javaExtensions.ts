import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { INTEGRATIONS } from '../integrations';

/** Extensions the user answered "Don't Ask Again" for. */
const DISMISSED_KEY = 'extensions.dismissed';
/** Older answer, for the Java extensions only. */
const JAVA_DISMISSED_KEY = 'java.extensionsDismissed';
/** Workspaces already asked this session (Not Now asks again next time). */
const asked = new Set<string>();

const JAVA_FILES = '{**/pom.xml,**/build.gradle,**/build.gradle.kts,**/*.java}';
const EXCLUDED = '{**/node_modules/**,**/target/**,**/build/**,**/dist/**,**/.git/**}';

interface Choice {
  id: string;
  label: string;
  detail: string;
  /** Offered when the workspace has such a file… */
  files: string;
  /** …containing this text. */
  containing?: string;
  java?: boolean;
}

/**
 * The extensions that give Ctrl+click (go to declaration) and completion where VS Code has none
 * built in; TypeScript, JavaScript, JSON and CSS are built in. Nothing else (no extension pack).
 * Spring Boot Tools is not offered: heavy, often blocked, and UnIntelliJ completes
 * application.properties itself.
 */
const CHOICES: readonly Choice[] = [
  { id: INTEGRATIONS.java.extensionId, label: 'Language Support for Java (Red Hat)', detail: 'Completion, Ctrl+click, errors, refactorings: the Java engine.', files: JAVA_FILES, java: true },
  { id: INTEGRATIONS.javaDebug.extensionId, label: 'Debugger for Java (Microsoft)', detail: 'Run and debug Java applications and Eclipse launch configurations.', files: JAVA_FILES, java: true },
  { id: INTEGRATIONS.javaTest.extensionId, label: 'Test Runner for Java (Microsoft)', detail: 'Run and debug JUnit and TestNG tests: ▶ in the gutter, Testing view.', files: JAVA_FILES, java: true },
  { id: INTEGRATIONS.xml.extensionId, label: 'XML (Red Hat)', detail: 'XML: completion, validation and Ctrl+click (pom.xml, XSD, Spring XML).', files: '**/*.xml' },
  { id: INTEGRATIONS.cssNavigation.extensionId, label: 'CSS Navigation', detail: 'Ctrl+click on a class or id in HTML, Angular, JSX or Vue goes to its CSS, SCSS or Less selector.', files: '**/*.{html,css,scss,less}' },
  { id: INTEGRATIONS.angular.extensionId, label: 'Angular Language Service', detail: 'Angular templates: completion and Ctrl+click on components, inputs and pipes.', files: '{**/angular.json,**/package.json}', containing: '@angular' },
];

/**
 * Offers, once per workspace, to install the missing extensions useful for this project's
 * languages, with checkboxes. Never installs anything without the user's choice.
 */
export class JavaExtensions {
  constructor(private readonly state: vscode.Memento) {}

  private dismissed(choice: Choice): boolean {
    return this.state.get<string[]>(DISMISSED_KEY, []).includes(choice.id) || (!!choice.java && !!this.state.get(JAVA_DISMISSED_KEY));
  }

  async onStartup(): Promise<void> {
    // Installed but disabled is not offered again: installing would not change anything.
    const candidates = CHOICES.filter((c) => !this.dismissed(c) && extensionState(c.id) === 'missing');
    const key = vscode.workspace.workspaceFolders?.map((f) => f.uri.toString()).join('|') ?? '';
    if (candidates.length === 0 || asked.has(key)) {
      return;
    }
    asked.add(key);
    const useful = await usefulHere(candidates);
    if (useful.length === 0) {
      return;
    }
    const choose = t('Choose…');
    const never = t("Don't Ask Again");
    const answer = await vscode.window.showInformationMessage(
      t('UnIntelliJ: for Ctrl+click and completion in this project, install {0}? Nothing else is installed.', useful.map((c) => t(c.label)).join(', ')),
      choose,
      t('Not Now'),
      never,
    );
    if (answer === choose) {
      await this.install(useful, t('Recommended Extensions'));
    } else if (answer === never) {
      const ids = new Set([...this.state.get<string[]>(DISMISSED_KEY, []), ...useful.map((c) => c.id)]);
      await this.state.update(DISMISSED_KEY, [...ids]);
    }
  }

  /** Checkbox list of the missing Java extensions; installs the checked ones. */
  async choose(): Promise<void> {
    await this.install(CHOICES.filter((c) => c.java), t('Java Extensions'));
  }

  /** Checkbox list of every missing recommended extension, the ones useful here checked. */
  async chooseAll(): Promise<void> {
    const useful = new Set((await usefulHere(CHOICES)).map((c) => c.id));
    await this.install(CHOICES, t('Recommended Extensions'), (c) => useful.has(c.id));
  }

  private async install(choices: readonly Choice[], title: string, picked: (choice: Choice) => boolean = () => true): Promise<void> {
    const disabled = choices.filter((c) => extensionState(c.id) === 'disabled');
    if (disabled.length > 0) {
      void showDisabled(disabled.map((c) => t(c.label)));
    }
    const missing = choices.filter((c) => extensionState(c.id) === 'missing');
    if (missing.length === 0) {
      if (disabled.length > 0) {
        return;
      }
      void vscode.window.showInformationMessage(t('These extensions are already installed.'));
      return;
    }
    const chosen = await vscode.window.showQuickPick(
      missing.map((c) => ({ label: t(c.label), detail: t(c.detail), description: c.id, picked: picked(c), id: c.id })),
      { canPickMany: true, title, placeHolder: t('Check the extensions to install') },
    );
    if (!chosen || chosen.length === 0) {
      return;
    }
    const failed: { label: string; id: string; error: string }[] = [];
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Installing extensions…') }, async () => {
      for (const extension of chosen) {
        try {
          await vscode.commands.executeCommand('workbench.extensions.installExtension', extension.id);
        } catch (error) {
          failed.push({ label: extension.label, id: extension.id, error: error instanceof Error ? error.message : String(error) });
        }
      }
    });
    const installed = chosen.filter((p) => !failed.some((f) => f.id === p.id));
    if (installed.length > 0) {
      void vscode.window.showInformationMessage(t('{0} installed.', installed.map((p) => p.label).join(', ')));
    }
    for (const failure of failed) {
      void this.reportFailure(failure);
    }
  }

  /** Says why VS Code refused the install, with the manual way out: a .vsix downloaded by hand. */
  private async reportFailure(failure: { label: string; id: string; error: string }): Promise<void> {
    const marketplace = t('Download .vsix');
    const vsix = t('Install from VSIX…');
    const answer = await vscode.window.showErrorMessage(t('{0} could not be installed: {1}', failure.label, failure.error), marketplace, vsix);
    if (answer === marketplace) {
      await vscode.env.openExternal(vscode.Uri.parse(`https://open-vsx.org/extension/${failure.id.replace('.', '/')}`));
    } else if (answer === vsix) {
      await vscode.commands.executeCommand('workbench.extensions.action.installVSIX');
    }
  }
}

/** Folder of the installed extensions (UnIntelliJ's own parent folder), set at activation. */
let extensionsFolder: string | undefined;

export function setExtensionsFolder(ownPath: string): void {
  extensionsFolder = dirname(ownPath);
}

/**
 * `enabled`, `disabled` (installed but turned off in this window: disabled by hand, by the
 * organization's extension policy, or not supported here) or `missing`. VS Code's API only sees
 * enabled extensions, so installed ones are read from the extensions folder's list.
 */
export function extensionState(id: string): 'enabled' | 'disabled' | 'missing' {
  if (vscode.extensions.getExtension(id)) {
    return 'enabled';
  }
  try {
    const installed = JSON.parse(readFileSync(join(extensionsFolder ?? '', 'extensions.json'), 'utf8')) as { identifier?: { id?: string } }[];
    return installed.some((e) => e.identifier?.id?.toLowerCase() === id.toLowerCase()) ? 'disabled' : 'missing';
  } catch {
    return 'missing';
  }
}

/** Says which extensions are installed but disabled, with the way to turn them back on. */
export async function showDisabled(names: readonly string[]): Promise<void> {
  const show = t('Show Disabled Extensions');
  const answer = await vscode.window.showWarningMessage(
    t('{0}: installed but disabled in this window (turned off in the Extensions view, in this VS Code profile, or by your organization). Enable it there, then reload the window.', names.join(', ')),
    show,
  );
  if (answer === show) {
    await vscode.commands.executeCommand('workbench.extensions.action.showDisabledExtensions');
  }
}

async function hasFile(glob: string, containing?: string): Promise<boolean> {
  if (containing === undefined) {
    return (await vscode.workspace.findFiles(glob, EXCLUDED, 1)).length > 0;
  }
  for (const uri of await vscode.workspace.findFiles(glob, EXCLUDED, 50)) {
    const bytes = await Promise.resolve(vscode.workspace.fs.readFile(uri)).catch(() => undefined);
    if (bytes && Buffer.from(bytes).toString('utf8').includes(containing)) {
      return true;
    }
  }
  return false;
}

export function isJavaProject(): Promise<boolean> {
  return hasFile(JAVA_FILES);
}

/** The choices whose files are in the workspace. */
async function usefulHere(choices: readonly Choice[]): Promise<Choice[]> {
  const present = await Promise.all(choices.map((c) => hasFile(c.files, c.containing)));
  return choices.filter((_, i) => present[i]);
}
