import * as vscode from 'vscode';
import { confirm } from '../dialog/confirm';
import type { ModalWindows } from '../window/modalWindows';
import type { BranchSwitch } from './branchSwitch';
import { ConflictsPanel } from './conflictsPanel';
import { showGitError } from './gitErrors';
import { MergeWindow } from './mergeWindow';
import { canSkip, OperationAction, OperationKind, Side } from './operationLogic';
import { VcsService } from './vcsService';
import { t } from '../i18n/i18n';

export function operationLabel(kind: OperationKind): string {
  switch (kind) {
    case 'merge':
      return t('Merge');
    case 'rebase':
      return t('Rebase');
    case 'cherry-pick':
      return t('Cherry-pick');
    case 'revert':
      return t('Revert');
  }
}

/**
 * IntelliJ's conflict handling: the Conflicts dialog (Accept Yours, Accept Theirs, Merge…) and the
 * Continue / Skip / Abort of a merge, rebase, cherry-pick or revert that stopped on conflicts. A checkout whose local
 * changes are in conflict can be aborted too.
 */
export class Conflicts implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private readonly panel: ConflictsPanel;
  private readonly mergeWindow: MergeWindow;
  /** About the conflicts there are now. */
  private warned = false;

  constructor(
    private readonly vcs: VcsService,
    private readonly log: vscode.LogOutputChannel,
    extensionUri: vscode.Uri,
    private readonly windows: ModalWindows,
    private readonly branchSwitch: BranchSwitch,
  ) {
    this.panel = new ConflictsPanel(extensionUri, vcs, branchSwitch, {
      accept: (side, paths) => this.accept(side, paths),
      merge: (path) => this.merge(path),
      run: (action) => this.run(action),
    });
    this.mergeWindow = new MergeWindow(vcs, windows);
    this.disposables.push(
      this.panel,
      this.mergeWindow,
      vcs.onDidChange(() => this.onChange()),
      vscode.commands.registerCommand('unintellij.git.resolveConflicts', (path?: unknown) => this.show(typeof path === 'string' ? path : undefined)),
      vscode.commands.registerCommand('unintellij.git.continueOperation', () => this.run('continue')),
      vscode.commands.registerCommand('unintellij.git.abortOperation', () => this.run('abort')),
      vscode.commands.registerCommand('unintellij.git.skipOperation', () => this.run('skip')),
    );
  }

  private onChange(): void {
    const count = this.vcs.conflicts().length;
    const operation = this.vcs.operation;
    void vscode.commands.executeCommand('setContext', 'unintellij.hasConflicts', count > 0);
    void vscode.commands.executeCommand('setContext', 'unintellij.gitOperation', operation ?? '');
    if (count > 0 && !this.warned) {
      // Git's extension tells the conflicts before the operation is known: read now, for one warning that names it.
      void this.vcs.refreshOperation().then((known) => this.vcs.conflicts().length > 0 && this.warn(this.vcs.conflicts().length, known));
    }
    this.warned = count > 0;
    if (count === 0 && !operation) {
      this.panel.close(); // done, or aborted, here or in a terminal
    }
  }

  private warn(count: number, operation: OperationKind | undefined): void {
    const resolve = t('Resolve…');
    const abort = operation ? t('Abort {0}', operationLabel(operation)) : this.branchSwitch.canAbort ? t('Abort Checkout') : undefined;
    const message = operation ? t('{0} stopped on conflicts in {1} file{2}', operationLabel(operation), count, count === 1 ? '' : 's') : t('Merge conflicts in {0} file{1}', count, count === 1 ? '' : 's');
    void vscode.window.showWarningMessage(message, ...(abort ? [resolve, abort] : [resolve])).then((answer) => {
      if (answer === resolve) {
        void this.show();
      } else if (answer && answer === abort) {
        void this.run('abort');
      }
    });
  }

  async show(path?: string): Promise<void> {
    if (this.vcs.conflicts().length === 0) {
      void vscode.window.showInformationMessage(t('No merge conflicts.'));
      return;
    }
    await this.panel.show();
    if (path) {
      await this.merge(path);
    }
  }

  private async merge(path: string): Promise<void> {
    try {
      const outcome = await this.mergeWindow.merge(path);
      if (outcome === 'unsupported') {
        await vscode.commands.executeCommand('git.openMergeEditor', vscode.Uri.file(path));
      } else if (outcome === 'resolved' && this.vcs.conflicts().length === 0) {
        await this.resolved();
      }
    } catch (error) {
      void showGitError(error, this.log);
    }
  }

  private async accept(side: Side, paths: string[]): Promise<void> {
    try {
      await this.vcs.acceptSide(side, paths);
    } catch (error) {
      void showGitError(error, this.log);
      return;
    }
    if (this.vcs.conflicts().length === 0) {
      await this.resolved();
    }
  }

  /** Last conflict resolved: IntelliJ goes on with the operation. */
  private async resolved(): Promise<void> {
    this.panel.close();
    const operation = this.vcs.operation;
    if (!operation) {
      return;
    }
    const proceed = t('Continue {0}', operationLabel(operation));
    if ((await vscode.window.showInformationMessage(t('All conflicts are resolved.'), proceed)) === proceed) {
      await this.run('continue');
    }
  }

  private async run(action: OperationAction): Promise<void> {
    const operation = await this.vcs.refreshOperation();
    if (!operation && action === 'abort' && this.branchSwitch.canAbort) {
      await this.abortCheckout();
      return;
    }
    if (!operation) {
      void vscode.window.showInformationMessage(t('No merge, rebase, cherry-pick or revert is under way.'));
      return;
    }
    if (action === 'skip' && !canSkip(operation)) {
      return;
    }
    // Read again: Git's extension does not look at the files while the window has no focus.
    if (action === 'continue' && (await this.vcs.stoppedOnConflicts())) {
      void vscode.window.showWarningMessage(t('Resolve the conflicts first.'));
      await this.show();
      return;
    }
    if (action === 'abort') {
      const question = { title: t('Abort'), question: t('Abort the {0}?', operationLabel(operation).toLowerCase()), detail: t('Its changes so far are discarded.'), button: t('Abort'), irreversible: true };
      if (!(await confirm(this.windows, question))) {
        return;
      }
    }
    const title = { continue: t('Continuing {0}', operationLabel(operation)), skip: t('Skipping a commit of the {0}', operationLabel(operation).toLowerCase()), abort: t('Aborting {0}', operationLabel(operation)) }[action];
    try {
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, () => this.vcs.runOperation(action));
    } catch (error) {
      // A rebase or cherry-pick that stops again on the next commit is not a failure.
      if (!(await this.vcs.stoppedOnConflicts())) {
        void showGitError(error, this.log, title);
      }
    }
  }

  private async abortCheckout(): Promise<void> {
    const question = { title: t('Abort'), question: t('Abort the checkout?'), detail: t('You go back to where you were, with your changes as they were. What you did in the files since the checkout is discarded.'), button: t('Abort'), irreversible: true };
    if (!(await confirm(this.windows, question))) {
      return;
    }
    const title = t('Aborting the checkout');
    try {
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, () => this.branchSwitch.abort());
    } catch (error) {
      void showGitError(error, this.log, title);
    }
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
