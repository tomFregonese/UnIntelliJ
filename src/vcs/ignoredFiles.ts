import { stat } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { openLocation } from '../search/searchEverywhere';
import { showGitError } from './gitErrors';
import { VcsService } from './vcsService';

/**
 * A new file that a rule of .gitignore covers is in no list of changes, and nothing says why: it is
 * told when the file is created, with the rule. Add to Git, in the Project view, tells it too.
 */
export class IgnoredFiles implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[];

  constructor(
    private readonly vcs: VcsService,
    private readonly log: vscode.LogOutputChannel,
  ) {
    this.disposables = [
      vscode.workspace.onDidCreateFiles((e) => void this.warn(e.files)),
      // Files created without VS Code's own event (a paste in the Project view).
      vscode.commands.registerCommand('unintellij.vcs.warnIgnored', (uris: vscode.Uri[]) => this.warn(uris)),
      vscode.commands.registerCommand('unintellij.vcs.addNew', (uris: vscode.Uri[]) => this.add(uris)),
    ];
  }

  /** Adds unversioned files; for ignored ones, says which rule and lets the user choose. */
  private async add(uris: readonly vscode.Uri[]): Promise<void> {
    try {
      const ignored = new Set((await this.vcs.ignoreRules(uris)).map((rule) => rule.path));
      await this.vcs.addNew(uris.filter((uri) => !ignored.has(uri.fsPath)), false);
      await this.warn(uris);
    } catch (error) {
      void showGitError(error, this.log);
    }
  }

  private async warn(uris: readonly vscode.Uri[]): Promise<void> {
    try {
      const rules = await this.vcs.ignoreRules(uris);
      if (rules.length === 0) {
        return;
      }
      const [first] = rules;
      const source = vscode.workspace.asRelativePath(first.source, false);
      const message =
        rules.length === 1
          ? t('{0} is ignored by Git: rule "{1}", line {2} of {3}.', path.basename(first.path), first.pattern, first.line, source)
          : t('{0} files are ignored by Git. {1}: rule "{2}", line {3} of {4}.', rules.length, path.basename(first.path), first.pattern, first.line, source);
      const add = t('Add Anyway');
      const open = t('Open Rule');
      // Not for a folder: forced, Git would also take what other rules ignore in it (build output…).
      const files = await Promise.all(rules.map((rule) => stat(rule.path).then((s) => s.isFile(), () => false)));
      const answer = await vscode.window.showWarningMessage(message, ...(files.every(Boolean) ? [add] : []), open, t('Leave Ignored'));
      if (answer === add) {
        await this.vcs.addNew(rules.map((rule) => vscode.Uri.file(rule.path)), true);
      } else if (answer === open) {
        await openLocation(vscode.Uri.file(first.source), false, new vscode.Position(first.line - 1, 0), first.pattern.length);
      }
    } catch (error) {
      void showGitError(error, this.log);
    }
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
