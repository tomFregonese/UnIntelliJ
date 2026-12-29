import { askText } from '../dialog/dialog';
import { t } from '../i18n/i18n';
import type { ModalWindows } from '../window/modalWindows';
import { newBranchArgs, validateBranchName } from './branchesLogic';

/** IntelliJ's Create New Branch dialog: the branch named there, and the `git` arguments that create it from `from` (HEAD when absent). */
export async function askNewBranch(windows: ModalWindows, title: string, from?: string): Promise<{ name: string; args: string[] } | undefined> {
  const answer = await askText(windows, { title, label: t('New branch name'), validate: validateBranchName, button: t('Create'), checkbox: { label: t('Checkout branch'), checked: true } });
  return answer && { name: answer.text, args: newBranchArgs(answer.text, answer.checked, from) };
}
