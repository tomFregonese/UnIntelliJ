import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { ExtensionPack, PackStatus, packById, packStatus, PACKS } from './extensionPacks';

/** Packs already offered in this window (Not Now asks again at the next start). */
const asked = new Set<string>();

const EXCLUDED = '{**/node_modules/**,**/target/**,**/build/**,**/dist/**,**/.git/**}';

/**
 * Offers the extension packs the project's files call for, and installs a whole pack at once.
 * Never installs anything without the user's click.
 */
export class ExtensionPacks {
  /**
   * At start: one notification per pack the project's files call for and that is not installed.
   * VS Code closes a notification as soon as one of its buttons is clicked, so several packs each
   * get their own notification, shown and answered independently.
   */
  async onStartup(): Promise<void> {
    const key = vscode.workspace.workspaceFolders?.map((f) => f.uri.toString()).join('|') ?? '';
    for (const pack of PACKS) {
      if (asked.has(`${key}:${pack.id}`)) {
        continue;
      }
      const status = packStatus(pack, extensionState);
      if (status.state !== 'installed' && (await hasFile(pack.files))) {
        asked.add(`${key}:${pack.id}`);
        void this.offer(pack, status);
      }
    }
  }

  /** One notification for `pack`; its buttons only act on that pack. */
  private async offer(pack: ExtensionPack, status: PackStatus): Promise<void> {
    const install = t('Install {0} Pack', t(pack.name));
    const answer = await vscode.window.showInformationMessage(
      t('UnIntelliJ: install the {0} extension pack? It adds {1}. Nothing else is installed.', t(pack.name), status.missing.map((e) => e.label).join(', ')),
      install,
      t('Not Now'),
    );
    if (answer === install) {
      await this.install(pack);
    }
  }

  /** The catalog: every pack with its state; picking one installs what it misses. */
  async showCatalog(): Promise<void> {
    const items = PACKS.map((pack) => {
      const status = packStatus(pack, extensionState);
      const state = status.state === 'installed' ? t('Installed') : t('{0} of {1} installed', status.installed, status.total);
      return { label: `${status.state === 'installed' ? '$(check) ' : ''}${t(pack.name)}`, description: state, detail: `${t(pack.description)} (${pack.extensions.map((e) => e.label).join(', ')})`, pack };
    });
    const picked = await vscode.window.showQuickPick(items, { title: t('Extension Packs'), placeHolder: t('Pick a pack to install what it is missing') });
    if (picked) {
      await this.install(picked.pack);
    }
  }

  async installById(id: string): Promise<void> {
    const pack = packById(id);
    if (pack) {
      await this.install(pack);
    }
  }

  private async install(pack: ExtensionPack): Promise<void> {
    const disabled = pack.extensions.filter((e) => extensionState(e.id) === 'disabled');
    if (disabled.length > 0) {
      void showDisabled(disabled.map((e) => e.label));
    }
    const { missing } = packStatus(pack, extensionState);
    if (missing.length === 0) {
      if (disabled.length === 0) {
        vscode.window.setStatusBarMessage(t('The {0} pack is already installed.', t(pack.name)), 5000);
      }
      return;
    }
    const failed: { label: string; id: string; error: string }[] = [];
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: t('Installing the {0} pack…', t(pack.name)) }, async () => {
      for (const extension of missing) {
        try {
          await vscode.commands.executeCommand('workbench.extensions.installExtension', extension.id);
        } catch (error) {
          failed.push({ label: extension.label, id: extension.id, error: error instanceof Error ? error.message : String(error) });
        }
      }
    });
    const installed = missing.filter((e) => !failed.some((f) => f.id === e.id));
    if (installed.length > 0) {
      vscode.window.setStatusBarMessage(t('$(check) {0} installed.', installed.map((e) => e.label).join(', ')), 5000);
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

async function hasFile(glob: string): Promise<boolean> {
  return (await vscode.workspace.findFiles(glob, EXCLUDED, 1)).length > 0;
}

export function isJavaProject(): Promise<boolean> {
  return hasFile(packById('java')!.files);
}
