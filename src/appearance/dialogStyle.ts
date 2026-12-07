import * as vscode from 'vscode';
import { t } from '../i18n/i18n';

const ASKED_KEY = 'appearance.dialogStyleAsked';

/**
 * IntelliJ draws its confirmations (Delete…) in the IDE's own style; VS Code uses the system
 * dialogs unless `window.dialogStyle` is `custom`. That setting is application-wide, which VS Code
 * does not let an extension contribute as a default: it is offered once and written only if the
 * user accepts. A value the user already set is left alone.
 */
export async function offerIntelliJDialogs(state: vscode.Memento): Promise<void> {
  const config = vscode.workspace.getConfiguration('window');
  if (state.get(ASKED_KEY) || config.inspect('dialogStyle')?.globalValue !== undefined) {
    return;
  }
  const use = t('Use IntelliJ Dialogs');
  const never = t("Don't Ask Again");
  const answer = await vscode.window.showInformationMessage(
    t('Show confirmations (Delete…) in IntelliJ-style dialogs instead of the system ones?'),
    use,
    t('Not Now'),
    never,
  );
  if (answer === use) {
    await state.update(ASKED_KEY, true);
    await config.update('dialogStyle', 'custom', vscode.ConfigurationTarget.Global);
  } else if (answer === never) {
    await state.update(ASKED_KEY, true);
  }
}
