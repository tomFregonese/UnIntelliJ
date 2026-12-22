import * as vscode from 'vscode';
import { t } from '../i18n/i18n';

/** IntelliJ's Project Structure, reduced to what the Java extension lets others open. */
async function projectStructure(): Promise<void> {
  const known = new Set(await vscode.commands.getCommands(true));
  const items = [
    { label: t('Add JDK…'), command: 'java.runtimes.add' },
    { label: t('Source Paths'), command: 'java.project.listSourcePaths.command' },
    { label: t('Reload Java Projects'), command: 'java.projectConfiguration.update' },
  ].filter((item) => known.has(item.command));
  if (items.length === 0) {
    void vscode.window.showInformationMessage(t('Project Structure needs the Java extension, active on this project.'));
    return;
  }
  const picked = await vscode.window.showQuickPick(items, { title: t('Project Structure') });
  if (picked) {
    await vscode.commands.executeCommand(picked.command);
  }
}

/** Open files follow the disk by themselves in VS Code: only the Project view and Git may be late. */
async function reloadAll(): Promise<void> {
  await Promise.all([vscode.commands.executeCommand('unintellij.project.refresh'), vscode.commands.executeCommand('git.refresh')]);
}

export function registerProjectActions(): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand('unintellij.projectStructure', projectStructure),
    vscode.commands.registerCommand('unintellij.reloadAll', reloadAll),
  ];
}
