import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { ModalPage, ModalWindows } from '../window/modalWindows';
import { COMMIT_FORMAT, parseCommits } from './branchesLogic';
import { openCommitDiff } from './commitDiff';
import { changedFiles, commitDetails } from './commitFiles';
import { PAGE, type PaneDetails, type PaneSide } from './commitPaneProtocol';
import type { ChangedFile } from './logLogic';
import { FromPushPage, PushCommit, PushSide, PushState, PushTarget, ToPushPage } from './pushProtocol';
import { VcsService } from './vcsService';

const WINDOW_SIZE = { width: 940, height: 560 };
/** Git's tree without files: what the first commit of a repository is compared with. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/** What the page shows of a push, and what that is taken from. */
export interface PushContent {
  state: PushState;
  /** The hashes of all the commits of each side, newest first. */
  all: [string[], string[]];
  /** Those of both sides that are not `known`. */
  unknown: ReadonlySet<string>;
}

/** What a push of the branch sends, and what the remote branch has that it does not. */
export async function pushContent(vcs: VcsService, target: PushTarget): Promise<PushContent> {
  const { branch, remote, isNew } = target;
  const local = `refs/heads/${branch}`;
  const there = `refs/remotes/${remote}/${branch}`;
  const hashes = async (args: string[]) => (await vcs.git(['rev-list', ...args], false)).split('\n').filter(Boolean);
  const notOnRemote = ['--not', `--remotes=${remote}`];
  const [outgoing, fresh, incoming] = await Promise.all([
    hashes(isNew ? [local, ...notOnRemote] : [`${there}..${local}`]),
    hashes([local, ...notOnRemote]),
    isNew ? [] : hashes([`${local}..${there}`]),
  ]);
  const [withoutTwin, merges] =
    incoming.length > 0 ? await Promise.all([hashes(['--right-only', '--cherry-pick', '--no-merges', `${local}...${there}`]), hashes(['--merges', `${local}..${there}`])]) : [[], []];
  const all: PushContent['all'] = [outgoing, incoming];
  const unknown = new Set([...fresh, ...withoutTwin, ...merges]);
  const side = async (of: PaneSide): Promise<PushSide> => ({ commits: await listCommits(vcs, { all, unknown }, of, 0), total: all[of].length, known: all[of].filter((hash) => !unknown.has(hash)).length });
  return { state: { type: 'state', ...target, sides: await Promise.all([side(0), side(1)]) }, all, unknown };
}

/** A page of the commits of a side. */
async function listCommits(vcs: VcsService, { all, unknown }: Omit<PushContent, 'state'>, side: PaneSide, from: number): Promise<PushCommit[]> {
  const page = all[side].slice(from, from + PAGE);
  const commits = page.length > 0 ? parseCommits(await vcs.git(['log', '--no-walk=unsorted', `--format=${COMMIT_FORMAT}`, ...page], false)) : [];
  return commits.map((c) => ({ ...c, known: !unknown.has(c.hash) }));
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
    private content: PushContent,
    /** Runs the push, once the window is closed. */
    private readonly push: (force: boolean, target: PushTarget) => Promise<unknown>,
    /** Asks before a force push. */
    private readonly confirmForce: (target: PushTarget) => Promise<boolean>,
    private readonly onError: (error: unknown) => void,
  ) {
    this.head = `refs/heads/${content.state.branch}`;
    this.page = this.newPage();
  }

  private get state(): PushState {
    return this.content.state;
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
        this.state.selected = message.hash;
        this.page.post(await this.details(message.hash));
        break;
      case 'more':
        await this.more(message.side);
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

  private async more(side: PaneSide): Promise<void> {
    const { content } = this;
    const { commits } = content.state.sides[side];
    const next = await listCommits(this.vcs, content, side, commits.length);
    if (this.content === content) {
      commits.push(...next);
      this.page.post({ type: 'commits', side, commits: next });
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
    let next = this.content;
    try {
      next = await pushContent(this.vcs, { ...target, choices });
      next.state.selected = selected;
    } finally {
      if (chosen === this.chosen) {
        this.content = next;
        this.page.post(next.state);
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
    await openCommitDiff(this.vcs, before, after, file, { modal: true });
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
    const now = await pushContent(this.vcs, this.state);
    if (now.all.join('|') !== this.content.all.join('|')) {
      now.state.selected = this.state.selected;
      this.content = now;
      await this.reopen();
      void vscode.window.showWarningMessage(t('The branch has changed since this window was opened: check the commits again. Nothing was pushed.'));
      return;
    }
    await this.push(true, this.state);
  }

  /** The commit that the outgoing ones start from. */
  private async base(): Promise<string> {
    const { isNew, remote, branch } = this.state;
    if (!isNew) {
      return (await this.vcs.git(['merge-base', this.head, `refs/remotes/${remote}/${branch}`], false)).trim();
    }
    const oldest = this.content.all[0].at(-1);
    return oldest ? this.vcs.git(['rev-parse', '--verify', '--quiet', `${oldest}^`], false).then((hash) => hash.trim(), () => EMPTY_TREE) : this.head;
  }

  private async details(hash: string | undefined): Promise<PaneDetails> {
    const git = (args: readonly string[]) => this.vcs.git(args, false);
    if (hash) {
      return commitDetails(git, hash);
    }
    return { type: 'details', files: this.state.sides[0].total > 0 ? await changedFiles(git, ['diff', await this.base(), this.head]) : [] };
  }
}
