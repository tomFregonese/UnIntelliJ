import * as vscode from 'vscode';
import { choose } from '../dialog/confirm';
import { t } from '../i18n/i18n';
import type { ModalWindows } from '../window/modalWindows';
import { isBlockedByChanges, leftMessage, leftStash } from './branchesLogic';
import type { VcsService } from './vcsService';

/** What becomes of the local changes: taken to the next branch, or left on this one. */
type Changes = 'take' | { leaveOn: string };

/** No limit: Git stopped in the middle would leave changes half put aside. */
const NO_TIMEOUT = 0;

/**
 * Checks out a branch with local changes around. IntelliJ's Smart Checkout takes them along even where Git refuses
 * (stash, checkout, unstash); here they can also stay on the branch, in a stash that comes back with it.
 */
export class BranchSwitch {
  private switching = false;

  constructor(
    private readonly vcs: VcsService,
    private readonly windows: ModalWindows,
  ) {}

  /** `run` shows the progress and the failures. Nothing is done when the question is cancelled. */
  async checkout(args: readonly string[], run: (go: () => Promise<void>) => Promise<unknown>): Promise<void> {
    await vscode.workspace.saveAll(false);
    const changes = await this.ask();
    if (changes) {
      await run(() => this.go(args, changes));
    }
  }

  /** The branch was checked out elsewhere, in a terminal for instance: the changes left on it only come back on demand. */
  async offer(branch: string): Promise<void> {
    if (this.switching || (await this.left(branch)) === undefined) {
      return;
    }
    const restore = t('Bring Them Back');
    if ((await vscode.window.showInformationMessage(t('You left changes on \'{0}\'.', branch), restore)) === restore && this.vcs.branch === branch) {
      await this.restore(branch);
    }
  }

  private async ask(): Promise<Changes | undefined> {
    await this.vcs.repository?.status();
    const files = this.vcs.changes().filter((c) => c.status !== 'U');
    const { branch } = this.vcs;
    // In the middle of a merge or a rebase, Git refuses by itself.
    if (files.length === 0 || !branch || this.vcs.conflicts().length > 0 || (await this.vcs.refreshOperation())) {
      return 'take';
    }
    const take = t('Take Them');
    const leave = t('Leave Them on \'{0}\'', branch);
    const chosen = await choose(this.windows, {
      title: t('Checkout'),
      question: files.length === 1 ? t('You have changes in 1 file. Take them to the other branch?') : t('You have changes in {0} files. Take them to the other branch?', files.length),
      detail: t('Left on \'{0}\', they come back when you return to it. The unversioned files are left with them.', branch),
      icon: 'question',
      buttons: [take, leave],
    });
    return chosen === undefined ? undefined : chosen === leave ? { leaveOn: branch } : 'take';
  }

  private async go(args: readonly string[], changes: Changes): Promise<void> {
    this.switching = true;
    try {
      if (changes === 'take') {
        await this.take(args);
      } else {
        await this.leave(args, changes.leaveOn);
      }
      const { branch } = this.vcs;
      if (branch && (await this.left(branch)) !== undefined) {
        await this.restore(branch);
      }
    } finally {
      this.switching = false;
    }
  }

  private async take(args: readonly string[]): Promise<void> {
    try {
      await this.git(args);
    } catch (error) {
      if (!isBlockedByChanges(String(error))) {
        throw error;
      }
      const lists = this.vcs.assignments;
      await this.stash(['push', '-m', 'UnIntelliJ: checkout']);
      try {
        await this.git(args);
      } finally {
        await this.unstash(0, lists);
      }
    }
  }

  private async leave(args: readonly string[], branch: string): Promise<void> {
    const lists = this.vcs.assignments;
    await this.stash(['push', '--include-untracked', '-m', leftMessage(branch)]);
    try {
      await this.git(args);
    } catch (error) {
      await this.unstash(0, lists);
      throw error;
    }
    await this.vcs.keepAssignments(branch, lists);
  }

  private async restore(branch: string): Promise<void> {
    const index = await this.left(branch);
    if (index === undefined) {
      return;
    }
    if (await this.unstash(index, this.vcs.keptAssignments(branch))) {
      void vscode.window.setStatusBarMessage(t('$(check) The changes left on \'{0}\' are back', branch), 5000);
    }
  }

  /** The rank in the stash of the changes left on a branch. */
  private async left(branch: string): Promise<number | undefined> {
    return this.vcs.repository && leftStash(await this.vcs.git(['stash', 'list', '--format=%gs'], false), branch);
  }

  /**
   * Puts the changes back, in their changelists. In conflict with the branch, they are to be resolved like those of a
   * merge; where Git cannot put them back, they stay in the stash. True when all went well.
   */
  private async unstash(index: number, lists: Readonly<Record<string, string>>): Promise<boolean> {
    const ref = `stash@{${index}}`;
    try {
      await this.stash(['pop', ref]);
      return true;
    } catch (error) {
      if (this.vcs.conflicts().length > 0) {
        // Git keeps the stash then: under another name, or it would come back again with the branch.
        const hash = (await this.vcs.git(['rev-parse', ref], false)).trim();
        await this.stash(['drop', ref]);
        await this.stash(['store', '-m', 'UnIntelliJ: copy of changes in conflict', hash]);
        // The notification of the conflicts opens them.
        void vscode.window.setStatusBarMessage(t('$(archive) The stash has a copy of your changes, until you delete it'), 15_000);
      } else {
        void vscode.window.showWarningMessage(t('Your changes could not be put back: they are in the stash (Unstash Changes…). {0}', error instanceof Error ? error.message : String(error)));
      }
      return false;
    } finally {
      await this.vcs.assign(lists);
    }
  }

  private stash(args: readonly string[]): Promise<string> {
    return this.git(['stash', ...args]);
  }

  private git(args: readonly string[]): Promise<string> {
    return this.vcs.git(args, true, NO_TIMEOUT);
  }
}
