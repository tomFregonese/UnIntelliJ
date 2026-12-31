import * as vscode from 'vscode';
import { showGitError } from './gitErrors';
import { getSetting } from '../config/settings';
import { shortcutFor } from '../search/actions';
import { BranchInfo, listRefsSkippingBroken, localNameForRemote, parseRefs, REF_FORMAT, validateBranchName } from './branchesLogic';
import { firstPushTarget, pushTarget, type PushTarget } from './pushProtocol';
import { PushWindow, pushContent } from './pushWindow';
import type { BranchSwitch } from './branchSwitch';
import { CompareTab } from './compareTab';
import { VcsService } from './vcsService';
import { ModalWindows } from '../window/modalWindows';
import { confirm } from '../dialog/confirm';
import { askText } from '../dialog/dialog';
import { askNewBranch } from './newBranch';
import { chooseInMenu, Menu, MenuGroup, MenuItem } from '../menu/menu';
import { t } from '../i18n/i18n';

const RECENT_KEY = 'vcs.recentBranches';
const FORCE_WITH_LEASE = 1; // ForcePushMode.ForceWithLease in git.d.ts

/** The branch widget: where the menus open. */
export const BRANCH_ENTRY = 'unintellij.branch.name';

type Action = vscode.QuickPickItem & { run?: () => Thenable<unknown> };

const separator = (label: string): Action => ({ label, kind: vscode.QuickPickItemKind.Separator });
const withShortcut = (label: string, command: string): string => {
  const shortcut = shortcutFor(command);
  return shortcut ? `${label}  ·  ${shortcut}` : label;
};

/** IntelliJ's branches popup, Push dialog, VCS Operations popup and branch widget. */
export class Branches implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private lastHead: string | undefined;
  /** The tabs of Compare, by repository and branches. */
  private readonly comparisons = new Map<string, CompareTab>();

  constructor(
    private readonly vcs: VcsService,
    private readonly state: vscode.Memento,
    private readonly log: vscode.LogOutputChannel,
    private readonly windows: ModalWindows,
    private readonly branchSwitch: BranchSwitch,
  ) {
    this.disposables.push(vcs.onDidChange(() => this.onChange()));
    this.onChange();
  }

  private onChange(): void {
    // Remembers recently used branches for the popup (the widget itself is BranchWidget).
    const head = this.vcs.repository?.state.HEAD;
    if (head?.name && head.name !== this.lastHead) {
      this.lastHead = head.name;
      const recent = [head.name, ...this.state.get<string[]>(RECENT_KEY, []).filter((b) => b !== head.name)].slice(0, 10);
      void this.state.update(RECENT_KEY, recent);
      if (this.vcs.branch) {
        this.branchSwitch.offer(head.name).catch((error) => this.log.warn(`Changes left on ${head.name}: ${String(error)}`));
      }
    }
  }

  private requireRepository(): boolean {
    if (!this.vcs.available) {
      void vscode.window.showWarningMessage(t('Git is not available: the built-in Git extension is disabled.'));
      return false;
    }
    if (!this.vcs.repository) {
      void vscode.window.showWarningMessage(t('No Git repository in this workspace.'));
      return false;
    }
    return true;
  }

  private async branches(): Promise<BranchInfo[]> {
    try {
      return parseRefs(await this.vcs.git(['for-each-ref', `--format=${REF_FORMAT}`, 'refs/heads', 'refs/remotes'], false));
    } catch (error) {
      // Typically a ref pointing to a missing commit: list the others (ref names alone need no object).
      const names = (await this.vcs.git(['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes'], false).catch(() => Promise.reject(error))).split('\n').filter(Boolean);
      const { output, skipped } = await listRefsSkippingBroken(names, (refs) => this.vcs.git(['for-each-ref', `--format=${REF_FORMAT}`, ...refs], false));
      this.warnBrokenRefs(skipped);
      return parseRefs(output);
    }
  }

  private warnedBrokenRefs = false;

  /** Once per session: says which branches point to missing commits and how to repair them. */
  private warnBrokenRefs(skipped: readonly string[]): void {
    if (skipped.length === 0 || this.warnedBrokenRefs) {
      return;
    }
    this.warnedBrokenRefs = true;
    const names = skipped.map((r) => r.replace(/^refs\/(heads|remotes)\//, ''));
    void vscode.window.showWarningMessage(
      t('{0} branch(es) point to commits missing from this repository and are not shown: {1}. The .git folder is incomplete (an interrupted copy?). Remote branches come back after deleting them and fetching: git update-ref -d <ref>, then git fetch.', skipped.length, names.join(', ')),
    );
  }

  private current(): string | undefined {
    return this.vcs.branch;
  }

  /** Runs a git operation, shown live in the status bar and the console, and reports failures. */
  private async operation(title: string, run: () => Thenable<unknown>): Promise<boolean> {
    try {
      await this.vcs.console.action(title, run);
      return true;
    } catch (error) {
      // Stopped on conflicts: the conflicts warning and the Commit tool window take it from here.
      if (!(await this.vcs.stoppedOnConflicts())) {
        void showGitError(error, this.log, title);
      }
      return false;
    }
  }

  private checkout(title: string, args: readonly string[]): Promise<void> {
    return this.branchSwitch.checkout(args, (go) => this.operation(title, go));
  }

  // --- Branches popup ----------------------------------------------------------------------------

  async showBranches(): Promise<void> {
    if (!this.requireRepository()) {
      return;
    }
    const branches = await this.branches();
    const current = this.current();
    const recentNames = this.state.get<string[]>(RECENT_KEY, []).filter((b) => b !== current);
    const local = branches.filter((b) => !b.remote);
    const branchItem = (b: BranchInfo): MenuItem => ({
      label: b.name,
      icon: b.name === current ? 'check' : 'git-branch',
      badges: [
        { text: `↙${b.behind}`, color: 'unintellij.incomingCommits', count: b.behind },
        { text: `↗${b.ahead}`, color: 'unintellij.outgoingCommits', count: b.ahead },
      ].filter(({ count }) => count > 0),
      detail: b.upstream,
      submenu: () => this.branchActions(b, current),
    });
    const command = (label: string, icon: string, id: string): MenuItem => ({ label, icon, detail: shortcutFor(id), run: () => vscode.commands.executeCommand(id) });
    await this.choose({
      id: 'branches',
      title: t('Git Branches · {0}', current ?? 'detached HEAD'),
      placeholder: t('Type to search branches and actions'),
      groups: [
        {
          items: [
            command(t('Update Project…'), 'repo-pull', 'unintellij.updateProject'),
            command(t('Commit…'), 'git-commit', 'unintellij.commit'),
            command(t('Push…'), 'repo-push', 'unintellij.push'),
            command(t('Fetch'), 'repo-fetch', 'unintellij.fetch'),
            { label: t('New Branch…'), icon: 'add', run: () => this.newBranch(current) },
            { label: t('Checkout Tag or Revision…'), icon: 'tag', run: () => this.checkoutRevision() },
            command(t('Git Console'), 'output', 'unintellij.git.showConsole'),
          ],
        },
        { label: t('Recent'), items: recentNames.flatMap((name) => local.filter((b) => b.name === name)).map(branchItem) },
        { label: t('Local'), items: local.map(branchItem) },
        { label: t('Remote'), items: branches.filter((b) => b.remote).map(branchItem) },
      ],
    });
  }

  /** Opens a menu at the branch widget and runs what is chosen. */
  private async choose(menu: Omit<Menu, 'entry'>): Promise<void> {
    await (await chooseInMenu(this.windows, { ...menu, entry: BRANCH_ENTRY }))?.run?.();
  }

  private branchActions(branch: BranchInfo, current: string | undefined): MenuGroup[] {
    const { name } = branch;
    const git = (label: string, title: string, ...args: string[]): MenuItem => ({ label, run: () => this.operation(title, () => this.vcs.git(args)) });
    const newBranch: MenuItem = { label: t('New Branch from \'{0}\'…', name), run: () => this.newBranch(name) };
    const rename: MenuItem = { label: t('Rename…'), run: () => this.rename(name) };
    if (name === current && !branch.remote) {
      return [{ items: [newBranch, { label: t('Update'), run: () => vscode.commands.executeCommand('unintellij.updateProject') }, { label: t('Push…'), run: () => this.push() }] }, { items: [rename] }];
    }
    const withCurrent: MenuItem[] = current
      ? [
          { label: t('Compare with \'{0}\'', current), run: () => this.compare(name, current) },
          git(t('Rebase \'{0}\' onto \'{1}\'', current, name), t('Rebasing {0}', current), 'rebase', name),
          git(t('Merge \'{0}\' into \'{1}\'', name, current), t('Merging {0}', name), 'merge', name),
        ]
      : [];
    if (branch.remote) {
      return [{ items: [{ label: t('Checkout'), run: () => this.checkoutRemote(branch) }, newBranch] }, { items: withCurrent }, { items: [{ label: t('Delete…'), run: () => this.deleteRemoteBranch(branch) }] }];
    }
    return [
      {
        items: [
          { label: t('Checkout'), run: () => this.checkout(t('Checking out {0}', name), ['checkout', name]) },
          newBranch,
          ...(current ? [git(t('Checkout and Rebase onto \'{0}\'', current), t('Rebasing {0}', name), 'rebase', current, name)] : []),
        ],
      },
      { items: withCurrent },
      {
        items: [
          ...(branch.upstream ? [{ label: t('Update'), run: () => this.updateBranch(branch) }] : []),
          { label: t('Push…'), run: () => this.push(name) },
          rename,
          { label: t('Delete'), run: () => this.deleteBranch(name) },
        ],
      },
    ];
  }

  async newBranch(from?: string): Promise<void> {
    if (!this.requireRepository()) {
      return;
    }
    const branch = await askNewBranch(this.windows, from ? t('Create New Branch from \'{0}\'', from) : t('Create New Branch'), from);
    if (branch) {
      const title = t('Creating branch {0}', branch.name);
      await (branch.args[0] === 'checkout' ? this.checkout(title, branch.args) : this.operation(title, () => this.vcs.git(branch.args)));
    }
  }

  private async checkoutRemote(branch: BranchInfo): Promise<void> {
    const local = localNameForRemote(branch.name);
    const exists = (await this.branches()).some((b) => !b.remote && b.name === local);
    if (exists) {
      await this.checkout(t('Checking out {0}', local), ['checkout', local]);
      return;
    }
    await this.checkout(t('Checking out {0}', branch.name), ['checkout', '--track', '-b', local, branch.name]);
  }

  private async checkoutRevision(): Promise<void> {
    const ref = (
      await askText(this.windows, {
        title: t('Checkout Tag or Revision'),
        label: t('Tag, commit hash or any revision'),
        validate: (value) => (value.trim() ? undefined : t('A tag or a revision is required')),
        button: t('Checkout'),
      })
    )?.text;
    if (ref) {
      await this.checkout(t('Checking out {0}', ref), ['checkout', ref]);
    }
  }

  private async rename(name: string): Promise<void> {
    const next = (await askText(this.windows, { title: t('Rename Branch \'{0}\'', name), label: t('New branch name'), value: name, validate: validateBranchName, button: t('Rename') }))?.text;
    if (next && next !== name) {
      await this.operation(t('Renaming {0}', name), () => this.vcs.git(['branch', '-m', name, next]));
    }
  }

  private async deleteBranch(name: string): Promise<void> {
    const ok = await this.operation(t('Deleting {0}', name), () => this.vcs.git(['branch', '-d', name]));
    if (!ok) {
      const question = { title: t('Delete'), question: t('Delete the branch \'{0}\' anyway?', name), detail: t('It is not fully merged: its commits that are nowhere else will be lost.'), button: t('Delete'), irreversible: true };
      if (await confirm(this.windows, question)) {
        await this.operation(t('Deleting {0}', name), () => this.vcs.git(['branch', '-D', name]));
      }
    }
  }

  private async deleteRemoteBranch({ name, remoteName = '' }: BranchInfo): Promise<void> {
    const question = { title: t('Delete'), question: t('Delete the branch \'{0}\' from \'{1}\'?', localNameForRemote(name), remoteName), detail: t('It is removed for everyone.'), button: t('Delete'), irreversible: true };
    if (await confirm(this.windows, question)) {
      // Pushing nothing to a branch deletes it.
      await this.operation(t('Deleting {0}', name), () => {
        const ref = `:refs/heads/${localNameForRemote(name)}`;
        return this.vcs.remote([['push', remoteName, ref]], () => this.vcs.repository!.push(remoteName, ref));
      });
    }
  }

  private async updateBranch(branch: BranchInfo): Promise<void> {
    const repository = this.vcs.repository!;
    const [remote, ...rest] = (branch.upstream ?? '').split('/');
    const ref = `${rest.join('/')}:${branch.name}`;
    await this.operation(t('Updating {0}', branch.name), () => this.vcs.remote([['fetch', remote, ref]], () => repository.fetch({ remote, ref })));
  }

  private compare(branch: string, current: string): void {
    const root = this.vcs.repository!.rootUri;
    const key = [root.fsPath, branch, current].join('\n');
    const open = this.comparisons.get(key);
    if (open) {
      open.reveal();
      return;
    }
    const sides = [{ name: branch, ref: branch }, { name: current, ref: `refs/heads/${current}` }] as const;
    const tab = new CompareTab(this.vcs, this.windows.extensionUri, root, sides, (error) => void showGitError(error, this.log));
    this.comparisons.set(key, tab);
    tab.onDidClose(() => this.comparisons.delete(key));
  }

  // --- Push dialog --------------------------------------------------------------------------------

  async push(branchName?: string): Promise<void> {
    if (!this.requireRepository()) {
      return;
    }
    const repository = this.vcs.repository!;
    const branch = branchName ?? this.current();
    if (!branch) {
      void vscode.window.showWarningMessage(t('Cannot push a detached HEAD.'));
      return;
    }
    const branches = await this.branches();
    const followed = branches.find((b) => !b.remote && b.name === branch)?.upstream?.split('/')[0];
    const remotes = followed ? [followed] : repository.state.remotes.map((r) => r.name);
    if (remotes.length === 0) {
      void vscode.window.showWarningMessage(t('No remote configured for this repository.'));
      return;
    }
    let content = await pushContent(this.vcs, firstPushTarget(branch, remotes, branches));
    const push = (force: boolean, { remote, setUpstream }: PushTarget) =>
      this.operation(force ? t('Force pushing {0}', branch) : t('Pushing {0}', branch), () =>
        this.vcs.remote([['push', ...(force ? ['--force-with-lease'] : []), ...(setUpstream ? ['-u'] : []), remote, branch]], () => repository.push(remote, branch, setUpstream, force ? FORCE_WITH_LEASE : undefined)),
      );
    const confirmForce = ({ remote }: PushTarget) =>
      confirm(this.windows, { title: t('Force Push'), question: t('Force push \'{0}\' to \'{1}\'?', branch, remote), detail: t('Remote commits not in your branch will be lost.'), button: t('Force Push'), irreversible: true });
    if (await new PushWindow(this.vcs, this.windows, content, push, confirmForce, (error) => void showGitError(error, this.log)).open()) {
      return;
    }
    if (content.state.choices) {
      const chosen = await chooseInMenu(this.windows, { title: t('Push to remote'), placeholder: t('Type to filter'), groups: [{ items: remotes.map((label) => ({ label, run: () => undefined })) }], entry: BRANCH_ENTRY });
      if (!chosen) {
        return;
      }
      content = await pushContent(this.vcs, pushTarget(branch, chosen.label, branches));
    }
    const { state } = content;
    const target = `${state.remote}/${branch}`;
    const { commits, total } = state.sides[0];
    const items: Action[] = [
      { label: t('$(repo-push) Push'), description: `${branch} → ${target}${state.isNew ? ' (new)' : ''}`, run: () => push(false, state) },
      { label: t('$(warning) Force Push'), description: t('with lease'), run: async () => (await confirmForce(state)) && push(true, state) },
      separator(total === 0 ? t('Nothing to push') : total === 1 ? t('1 commit to push') : t('{0} commits to push', total)),
      ...commits.map((c) => ({ label: `$(git-commit) ${c.subject}`, description: `${c.hash.slice(0, 8)} · ${c.author} · ${c.relativeDate}` })),
      ...(commits.length < total ? [separator(t('Only the first {0} are listed', commits.length))] : []),
    ];
    const picked = await vscode.window.showQuickPick(items, { title: t('Push Commits to {0}', target), placeHolder: t('Select Push to confirm') });
    await picked?.run?.();
  }

  // --- Fetch, update project and VCS operations popup ---------------------------------------------

  /** Fetches all remotes; `silent` is the background fetch (no progress, errors only logged). */
  async fetch(silent = false): Promise<void> {
    const repository = this.vcs.repository;
    const run = () => this.vcs.remote([['fetch', '--all', '--prune']], () => repository!.fetch({ all: true, prune: true }));
    if (silent) {
      if (repository) {
        await this.vcs.console.action(t('Fetching in the background'), run, { silent });
      }
      return;
    }
    if (this.requireRepository()) {
      await this.operation(t('Fetching'), run);
    }
  }

  async updateProject(): Promise<void> {
    if (!this.requireRepository()) {
      return;
    }
    const rebase = getSetting('vcs.updateMethod') === 'rebase';
    const viaVsCode = () => vscode.commands.executeCommand(rebase ? 'git.pullRebase' : 'git.pull');
    const { rootUri, state } = this.vcs.repository!;
    const upstream = state.HEAD?.upstream;
    if (!upstream) {
      await viaVsCode(); // it says what is missing
      return;
    }
    const config = vscode.workspace.getConfiguration('git', rootUri);
    const pull = ['pull', ...(config.get('pullTags') ? ['--tags'] : []), ...(config.get('autoStash') ? ['--autostash'] : []), ...(rebase ? ['-r'] : []), upstream.remote, upstream.name];
    // The fetch first, on its own: it is the long part, and can be stopped.
    await this.operation(t('Updating {0}', state.HEAD?.name), () => this.vcs.remote([...(upstream.remote === '.' ? [] : [['fetch', upstream.remote]]), pull], viaVsCode));
  }

  async vcsOperations(): Promise<void> {
    if (!this.requireRepository()) {
      return;
    }
    const file = vscode.window.activeTextEditor?.document.uri;
    const items: Action[] = [
      { label: withShortcut('$(git-commit) Commit…', 'unintellij.commit'), run: () => vscode.commands.executeCommand('unintellij.commit') },
      { label: withShortcut('$(repo-push) Push…', 'unintellij.push'), run: () => this.push() },
      { label: withShortcut('$(repo-pull) Update Project…', 'unintellij.updateProject'), run: () => this.updateProject() },
      { label: t('$(repo-fetch) Fetch'), run: () => vscode.commands.executeCommand('unintellij.fetch') },
      { label: t('$(warning) Resolve Conflicts…'), run: () => vscode.commands.executeCommand('unintellij.git.resolveConflicts') },
      ...(this.vcs.operation
        ? [
            { label: t('$(debug-continue) Continue'), description: this.vcs.operation, run: () => vscode.commands.executeCommand('unintellij.git.continueOperation') },
            ...(this.vcs.operation === 'merge' ? [] : [{ label: t('$(debug-step-over) Skip'), description: this.vcs.operation, run: () => vscode.commands.executeCommand('unintellij.git.skipOperation') }]),
            { label: t('$(debug-stop) Abort'), description: this.vcs.operation, run: () => vscode.commands.executeCommand('unintellij.git.abortOperation') },
          ]
        : []),
      { label: t('$(history) Show Git Log'), run: () => vscode.commands.executeCommand('unintellij.git.showLog') },
      { label: t('$(output) Git Console'), run: () => vscode.commands.executeCommand('unintellij.git.showConsole') },
      separator(''),
      file && { label: t('$(discard) Rollback File…'), run: () => vscode.commands.executeCommand('unintellij.commit.rollback', { webviewSection: 'file', paths: [file.fsPath], preventDefaultContextMenuItems: true }) },
      file && { label: t('$(history) Show History'), run: () => vscode.commands.executeCommand('unintellij.git.showFileHistory', file) },
      file && { label: t('$(account) Annotate with Git Blame'), run: () => this.toggleBlame() },
      separator(''),
      { label: withShortcut('$(git-branch) Branches…', 'unintellij.branches'), run: () => this.showBranches() },
      { label: t('$(add) New Branch…'), run: () => this.newBranch(this.current()) },
      { label: t('$(archive) Stash Changes…'), run: () => vscode.commands.executeCommand('git.stash') },
      { label: t('$(desktop-download) Unstash Changes…'), run: () => vscode.commands.executeCommand('git.stashPop') },
    ].filter((i): i is Action => Boolean(i));
    const picked = await vscode.window.showQuickPick(items, { title: t('VCS Operations') });
    await picked?.run?.();
  }

  private async toggleBlame(): Promise<void> {
    const config = vscode.workspace.getConfiguration('git');
    await config.update('blame.editorDecoration.enabled', !config.get<boolean>('blame.editorDecoration.enabled'), vscode.ConfigurationTarget.Global);
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
    this.comparisons.forEach((tab) => tab.dispose());
  }
}
