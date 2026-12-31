import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { GitCancelled } from './gitAction';
import { isInConsole } from './gitConsole';
import { describeGitFailure, GitFailureHint } from './gitErrorLogic';

function hintText(hint: GitFailureHint): string {
  switch (hint) {
    case 'identity':
      return t('Git does not know your name and email: run git config --global user.name "Your Name" and git config --global user.email you@example.com.');
    case 'hook':
      return t("A Git hook of the project (pre-commit, Husky, lint-staged…) refused the operation: its output is in the details.");
    case 'lock':
      return t('Another Git operation is running, or a stopped one left .git/index.lock behind: wait, or delete that file.');
    case 'signing':
      return t('Signing the commit failed: check your GPG or SSH signing setup (git config commit.gpgsign).');
    case 'longPath':
      return t('A path is too long for Windows: run git config --global core.longpaths true.');
    case 'permission':
      return t('Git cannot write in the repository: a file is locked by another program or read-only.');
    case 'nothingToCommit':
      return t('Nothing to commit: the selected files have no changes.');
  }
}

/**
 * Reports a failed git operation with git's own reason (not just "Failed to execute git"), logs
 * everything in UnIntelliJ's output, and offers the details: in the console of the Git tool window when it has
 * them, else in that output or the Git extension's.
 */
export async function showGitError(error: unknown, log: vscode.LogOutputChannel, title?: string): Promise<void> {
  if (error instanceof GitCancelled) {
    return;
  }
  const failure = describeGitFailure(error);
  log.error(`${title ?? 'Git'}: ${failure.details}`);
  const reason = title ? t('{0} failed: {1}', title, failure.summary) : failure.summary;
  const details = t('Show Details');
  const gitOutput = t('Show Git Output');
  const inConsole = isInConsole(error);
  const answer = await vscode.window.showErrorMessage(failure.hint ? `${reason} ${hintText(failure.hint)}` : reason, ...(inConsole ? [details] : [details, gitOutput]));
  if (answer === details && inConsole) {
    await vscode.commands.executeCommand('unintellij.git.showConsole');
  } else if (answer === details) {
    log.show(true);
  } else if (answer === gitOutput) {
    await vscode.commands.executeCommand('git.showOutput');
  }
}
