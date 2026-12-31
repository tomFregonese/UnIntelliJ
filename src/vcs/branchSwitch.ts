import { rm } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { choose } from '../dialog/confirm';
import { t } from '../i18n/i18n';
import type { ModalWindows } from '../window/modalWindows';
import { isBlockedByChanges, leftMessage, leftStash } from './branchesLogic';
import type { VcsService } from './vcsService';

/** What becomes of the local changes: taken to the next branch, or left on this one (or on this commit, without branch). */
type Changes = 'take' | { leaveOn: string };

/** Where a checkout started, to come back to it when the changes are in conflict on the other side. */
interface Start {
  /** The branch, or the commit when none was checked out. */
  ref: string;
  changes: Changes;
  /** A stash of the changes taken along, none without changes. */
  snapshot: string | undefined;
  lists: Readonly<Record<string, string>>;
  /** The branch that the checkout made. */
  created: string | undefined;
  /** The stash in conflict, and where its changes had been left if they were (else they were taken along). */
  conflict?: { hash: string; leftOn: string | undefined };
}

/** No limit: Git stopped in the middle would leave changes half put aside. */
const NO_TIMEOUT = 0;

/**
 * Checks out a branch with local changes around. IntelliJ's Smart Checkout takes them along even where Git refuses
 * (stash, checkout, unstash); here they can also stay on the branch, in a stash that comes back with it.
 */
export class BranchSwitch {
  private switching: Promise<void> | undefined;
  private start: Start | undefined;

  constructor(
    private readonly vcs: VcsService,
    private readonly windows: ModalWindows,
  ) {}

  /** `run` shows the progress and the failures. Nothing is done when the question is cancelled. */
  async checkout(args: readonly string[], run: (go: () => Promise<void>) => Promise<unknown>): Promise<void> {
    await vscode.workspace.saveAll(false);
    const changes = await this.ask();
    if (changes) {
      await run(() => this.alone(() => this.go(args, changes)));
    }
  }

  /** Whether the last checkout stopped on conflicts, and can be undone. */
  get canAbort(): boolean {
    return this.start !== undefined && this.vcs.conflicts().length > 0;
  }

  /** Once the conflicts are resolved, the checkout is done. */
  onChange(): void {
    if (!this.switching && this.vcs.conflicts().length === 0) {
      this.start = undefined;
    }
  }

  /** Back to the branch and the changes there were before the checkout. */
  async abort(): Promise<void> {
    await this.switching;
    const { start } = this;
    if (start?.conflict) {
      await this.alone(() => this.goBack(start, start.conflict!));
    }
  }

  private async alone(go: () => Promise<void>): Promise<void> {
    this.switching = go();
    try {
      await this.switching;
    } finally {
      this.switching = undefined;
    }
  }

  private async goBack(start: Start, { hash, leftOn }: { hash: string; leftOn: string | undefined }): Promise<void> {
    // In the stash first: whatever fails next, nothing is lost.
    if (start.snapshot) {
      await this.stash(['store', '-m', 'UnIntelliJ: checkout', start.snapshot]);
    }
    if (leftOn !== undefined) {
      await this.removeUnversioned(hash);
    }
    await this.git(['reset', '--hard']);
    await this.git(['checkout', start.ref, '--']);
    if (start.created) {
      await this.git(['branch', '-D', start.created]);
    }
    if (start.changes !== 'take') {
      await this.restore(start.changes.leaveOn);
    } else if (start.snapshot) {
      await this.stash(['pop', '--index', `stash@{${await this.rank(start.snapshot)}}`]);
      await this.vcs.assign(start.lists);
    }
    // The copy is of no use any more, or waits for its branch again.
    await this.stash(['drop', `stash@{${await this.rank(hash)}}`]);
    if (leftOn !== undefined) {
      await this.stash(['store', '-m', leftMessage(leftOn), hash]);
    }
    this.start = undefined;
  }

  /** The unversioned files that came back from a stash, which still has them. Those edited since are kept. */
  private async removeUnversioned(hash: string): Promise<void> {
    const root = this.vcs.repository!.rootUri.fsPath;
    const files = await this.vcs.git(['ls-tree', '-r', '-z', `${hash}^3`], false).catch(() => ''); // no such parent without unversioned files
    for (const entry of files.split('\0').filter(Boolean)) {
      const [, blob, name] = /^\S+ \S+ (\S+)\t([\s\S]*)$/.exec(entry)!;
      const now = await this.vcs.git(['hash-object', '--', name], false).catch(() => undefined); // deleted since
      if (now?.trim() === blob) {
        await rm(path.join(root, name));
      }
    }
  }

  private async rank(hash: string): Promise<number> {
    return (await this.vcs.git(['stash', 'list', '--format=%H'], false)).split('\n').indexOf(hash);
  }

  /** The branch, or the commit when none is checked out. */
  private get here(): string | undefined {
    return this.vcs.branch ?? this.vcs.repository?.state.HEAD?.commit?.slice(0, 8);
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
    const { here } = this;
    // In the middle of a merge or a rebase, Git refuses by itself.
    if (files.length === 0 || !here || this.vcs.conflicts().length > 0 || (await this.vcs.refreshOperation())) {
      return 'take';
    }
    const take = t('Take Them');
    const leave = t('Leave Them on \'{0}\'', here);
    const chosen = await choose(this.windows, {
      title: t('Checkout'),
      question: files.length === 1 ? t('You have changes in 1 file. Take them with you?') : t('You have changes in {0} files. Take them with you?', files.length),
      detail: t('Left on \'{0}\', they come back when you return to it. The unversioned files are left with them.', here),
      icon: 'question',
      buttons: [take, leave],
    });
    return chosen === undefined ? undefined : chosen === leave ? { leaveOn: here } : 'take';
  }

  private async go(args: readonly string[], changes: Changes): Promise<void> {
    this.start = await this.whereWeAre(args, changes);
    try {
      if (changes === 'take') {
        await this.take(args);
      } else {
        await this.leave(args, changes.leaveOn);
      }
      // Changes in conflict come first: those left here wait for the next time.
      if (this.here && this.vcs.conflicts().length === 0) {
        await this.restore(this.here);
      }
    } finally {
      if (!this.start?.conflict) {
        this.start = undefined;
      }
    }
  }

  private async whereWeAre(args: readonly string[], changes: Changes): Promise<Start | undefined> {
    const ref = this.vcs.branch ?? this.vcs.repository?.state.HEAD?.commit;
    if (!ref) {
      return undefined;
    }
    try {
      const snapshot = changes === 'take' ? (await this.vcs.git(['stash', 'create'], false, NO_TIMEOUT)).trim() || undefined : undefined;
      const made = args.indexOf('-b');
      return { ref, changes, snapshot, lists: this.vcs.assignments, created: made < 0 ? undefined : args[made + 1] };
    } catch {
      return undefined; // Git cannot stash these changes: the checkout may do without, not its undoing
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
    if (await this.unstash(index, this.vcs.keptAssignments(branch), branch)) {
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
  private async unstash(index: number, lists: Readonly<Record<string, string>>, leftOn?: string): Promise<boolean> {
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
        if (this.start) {
          this.start.conflict = { hash, leftOn };
        }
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
