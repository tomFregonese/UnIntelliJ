import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { fileIcons } from '../search/fileIconTheme';
import { ModalPage, ModalWindows } from '../window/modalWindows';
import { COMMIT_FORMAT, parseCommits } from './branchesLogic';
import { openCommitDiff } from './commitDiff';
import { ChangedFile, parseNameStatus } from './logLogic';
import { FromPushPage, PushCommit, PushDetails, PushState, PushTarget, ToPushPage } from './pushProtocol';
import { VcsService } from './vcsService';

const WINDOW_SIZE = { width: 940, height: 560 };
const MAX_COMMITS = 300;
/** Git's tree without files: what the first commit of a repository is compared with. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/** What a push of the branch sends, and what the remote branch has that it does not. */
export async function pushState(vcs: VcsService, target: PushTarget): Promise<PushState> {
  const { branch, remote, isNew } = target;
  const local = `refs/heads/${branch}`;
  const there = `refs/remotes/${remote}/${branch}`;
  const log = async (args: string[]) => parseCommits(await vcs.git(['log', `--format=${COMMIT_FORMAT}`, '-n', String(MAX_COMMITS + 1), ...args], false));
  const hashes = async (args: string[]) => new Set((await vcs.git(['rev-list', ...args], false)).split('\n').filter(Boolean));
  const notOnRemote = ['--not', `--remotes=${remote}`];
  const [sent, fresh, received] = await Promise.all([
    log(isNew ? [local, ...notOnRemote] : [`${there}..${local}`]),
    hashes([local, ...notOnRemote]),
    isNew ? [] : log([`${local}..${there}`]),
  ]);
  const withoutTwin = received.length > 0 ? await hashes(['--right-only', '--cherry-pick', '--no-merges', `${local}...${there}`]) : new Set<string>();
  const merges = received.length > 0 ? await hashes(['--merges', `${local}..${there}`]) : new Set<string>();
  const listed = (commits: Omit<PushCommit, 'known'>[], known: (hash: string) => boolean): PushCommit[] => commits.slice(0, MAX_COMMITS).map((c) => ({ ...c, known: known(c.hash) }));
  return {
    type: 'state',
    ...target,
    outgoing: listed(sent, (hash) => !fresh.has(hash)),
    incoming: listed(received, (hash) => !withoutTwin.has(hash) && !merges.has(hash)),
    more: sent.length > MAX_COMMITS,
  };
}

/** IntelliJ's Push Commits dialog. */
export class PushWindow {
  private page: ModalPage<ToPushPage, FromPushPage>;
  private readonly head: string;
  /** Remotes chosen so far: only the last one is shown. */
  private chosen = 0;

  constructor(
    private readonly vcs: VcsService,
    private readonly windows: ModalWindows,
    private state: PushState,
    /** Runs the push, once the window is closed. */
    private readonly push: (force: boolean, target: PushTarget) => Promise<unknown>,
    /** Asks before a force push. */
    private readonly confirmForce: (target: PushTarget) => Promise<boolean>,
    private readonly onError: (error: unknown) => void,
  ) {
    this.head = `refs/heads/${state.branch}`;
    this.page = this.newPage();
  }

  private newPage(): ModalPage<ToPushPage, FromPushPage> {
    return new ModalPage(this.windows, 'push', WINDOW_SIZE, (message) => void this.receive(message).catch(this.onError));
  }

  /** False where VS Code has no such window. */
  open(): Promise<boolean> {
    this.page.post(this.state);
    return this.page.open(this.title);
  }

  private get title(): string {
    return t('Push Commits to {0}', `${this.state.remote}/${this.state.branch}`);
  }

  private async receive(message: FromPushPage): Promise<void> {
    switch (message.type) {
      case 'select':
        this.state = { ...this.state, selected: message.hash };
        this.page.post(await this.details(message.hash));
        break;
      case 'openDiff':
        await this.openDiff(message.hash, message.file);
        break;
      case 'remote':
        await this.changeRemote(message.remote);
        break;
      case 'push':
        await this.page.close();
        await this.push(false, this.state);
        break;
      case 'force':
        await this.force();
        break;
    }
  }

  /** The page does not push until it is given a state: the former one when the new one cannot be read. */
  private async changeRemote(remote: string): Promise<void> {
    const { choices, selected } = this.state;
    const target = choices?.find((choice) => choice.remote === remote);
    if (!target) {
      return;
    }
    const chosen = ++this.chosen;
    let next = this.state;
    try {
      next = { ...(await pushState(this.vcs, { ...target, choices })), selected };
    } finally {
      if (chosen === this.chosen) {
        this.state = next;
        this.page.post(next);
        this.page.rename(this.title);
      }
    }
  }

  /** The diff takes the place of the window, which comes back once it is closed (not when it is moved to the editors). */
  private async openDiff(hash: string | undefined, file: ChangedFile): Promise<void> {
    const [before, after] = hash ? [`${hash}^`, hash] : [await this.base(), this.head];
    const fileOf = ({ input }: vscode.Tab) => (input instanceof vscode.TabInputTextDiff ? input.modified.toString() : input instanceof vscode.TabInputText ? input.uri.toString() : undefined);
    const tabs = () => vscode.window.tabGroups.all.flatMap((group) => group.tabs);
    const others = tabs().map(fileOf);
    await openCommitDiff(this.vcs, before, after, file, true);
    const shown = vscode.window.tabGroups.activeTabGroup.activeTab;
    const opened = shown && fileOf(shown);
    if (!opened) {
      return;
    }
    await this.page.close();
    const listener = vscode.window.tabGroups.onDidChangeTabs(({ closed }) => {
      if (closed.some((tab) => fileOf(tab) === opened)) {
        listener.dispose();
        setTimeout(() => {
          if (tabs().filter((tab) => fileOf(tab) === opened).length <= others.filter((name) => name === opened).length) {
            void this.reopen().catch(this.onError);
          }
        }, 150);
      }
    });
  }

  private reopen(): Promise<boolean> {
    this.page = this.newPage();
    return this.open();
  }

  /**
   * The lease only protects from what was not fetched: what a fetch brought since the window was shown is shown first.
   * VS Code has one window at a time: the question takes the place of this one, which comes back unless the push starts.
   */
  private async force(): Promise<void> {
    await this.page.close();
    if (!(await this.confirmForce(this.state))) {
      await this.reopen();
      return;
    }
    const now = await pushState(this.vcs, this.state);
    const list = (s: PushState) => [...s.incoming, ...s.outgoing].map((c) => c.hash).join();
    if (list(now) !== list(this.state)) {
      this.state = { ...now, selected: this.state.selected };
      await this.reopen();
      void vscode.window.showWarningMessage(t('The branch has changed since this window was opened: check the commits again. Nothing was pushed.'));
      return;
    }
    await this.push(true, this.state);
  }

  /** The commit that the outgoing ones start from. */
  private async base(): Promise<string> {
    const { outgoing, isNew, remote, branch } = this.state;
    if (!isNew) {
      return (await this.vcs.git(['merge-base', this.head, `refs/remotes/${remote}/${branch}`], false)).trim();
    }
    const oldest = outgoing.at(-1);
    return oldest ? this.vcs.git(['rev-parse', '--verify', '--quiet', `${oldest.hash}^`], false).then((hash) => hash.trim(), () => EMPTY_TREE) : this.head;
  }

  private async details(hash: string | undefined): Promise<PushDetails> {
    const changed = async (args: string[]): Promise<ChangedFile[]> => parseNameStatus(await this.vcs.git(['-c', 'core.quotePath=false', ...args], false));
    const [files, message] = hash
      ? await Promise.all([changed(['show', '--name-status', '--format=', '-M', '--first-parent', hash]), this.vcs.git(['show', '--no-patch', '--format=%B', hash], false)])
      : [this.state.outgoing.length > 0 ? await changed(['diff', '--name-status', '-M', await this.base(), this.head]) : [], undefined];
    return { type: 'details', hash, message: message?.trim(), files: files.map((file) => ({ ...file, icon: fileIcons(path.posix.basename(file.path)) })) };
  }
}
