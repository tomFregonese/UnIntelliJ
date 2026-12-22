import * as vscode from 'vscode';
import { t } from '../i18n/i18n';

/** IntelliJ's Select In: where to show the file of the editor. The Project view comes first: Enter is enough. */
export async function selectIn(): Promise<void> {
  const uri = vscode.window.activeTextEditor?.document.uri;
  if (!uri) {
    return;
  }
  const run = (command: string, ...args: unknown[]) => () => vscode.commands.executeCommand(command, ...args);
  const manager = process.platform === 'darwin' ? 'Finder' : process.platform === 'win32' ? t('File Explorer') : t('File Manager');
  const targets = [
    { label: t('Project View'), run: run('unintellij.project.selectOpenedFile') },
    { label: t('File Structure'), run: run('outline.focus') },
    ...(uri.scheme === 'file'
      ? [
          { label: t('Git Log'), run: run('unintellij.git.showFileHistory', uri) },
          { label: manager, run: run('revealFileInOS', uri) },
          { label: t('Terminal'), run: run('openInIntegratedTerminal', uri) },
        ]
      : []),
  ];
  // Numbered like IntelliJ's: typing the number leaves that line alone in the list.
  const picked = await vscode.window.showQuickPick(
    targets.map((target, i) => ({ ...target, label: `${i + 1}  ${target.label}` })),
    { title: t('Select In') },
  );
  await picked?.run();
}
