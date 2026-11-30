import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { findEclipseLaunches } from './configurations';

/**
 * Runs or debugs an Eclipse `.launch` file through the Run widget (selected there; Stop and rerun
 * work as for the widget's ▶).
 */
export async function startLaunchFile(file: vscode.Uri, debug: boolean): Promise<void> {
  const configuration = (await findEclipseLaunches()).find((c) => c.kind === 'eclipse' && c.file.toString() === file.toString());
  if (!configuration) {
    throw new Error(t('This launch configuration is not in an open workspace folder (or is under target/, bin/ or build/).'));
  }
  await vscode.commands.executeCommand('unintellij.runConfiguration', configuration, debug);
}

/**
 * `▶ Run` and `Debug` side by side above `<launchConfiguration>` of an Eclipse launch file (the
 * gutter holds a single icon per line), and the same two buttons in the editor title bar.
 */
export function registerLaunchFileActions(): vscode.Disposable {
  const start = (debug: boolean) => async (uri?: vscode.Uri) => {
    const file = uri ?? vscode.window.activeTextEditor?.document.uri;
    if (!file) {
      return;
    }
    try {
      await startLaunchFile(file, debug);
    } catch (error) {
      void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error));
    }
  };
  return vscode.Disposable.from(
    vscode.commands.registerCommand('unintellij.eclipse.run', start(false)),
    vscode.commands.registerCommand('unintellij.eclipse.debug', start(true)),
    vscode.languages.registerCodeLensProvider(
      { scheme: 'file', pattern: '**/*.launch' },
      {
        provideCodeLenses(document) {
          const at = document.getText().indexOf('<launchConfiguration');
          if (at < 0) {
            return [];
          }
          const line = document.positionAt(at).line;
          const range = new vscode.Range(line, 0, line, 0);
          return [
            new vscode.CodeLens(range, { title: `$(play) ${t('Run')}`, command: 'unintellij.eclipse.run', arguments: [document.uri] }),
            new vscode.CodeLens(range, { title: `$(debug-alt) ${t('Debug')}`, command: 'unintellij.eclipse.debug', arguments: [document.uri] }),
          ];
        },
      },
    ),
  );
}
