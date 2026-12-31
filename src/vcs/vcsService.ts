import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { AMEND_LOG_FORMAT, AMEND_TARGETS, fixupTodo, parseAmendTargets, sequenceEditor } from './amendLogic';
import type { AmendTarget } from './commitProtocol';
import { currentAction, GitCancelled } from './gitAction';
import { needsSignIn } from './gitOutputLogic';
import { GitConsole } from './gitConsole';
import { squashTodo } from './historyRewriteLogic';
import { getSetting } from '../config/settings';
import {
  GIT_STATUS,
  Changelist,
  ChangelistState,
  createChangelist,
  deleteChangelist,
  FileChange,
  initialChangelists,
  mergeChanges,
  moveToChangelist,
  otherChangelists,
  planCommit,
  RawChange,
  renameChangelist,
  setActiveChangelist,
  syncAssignments,
  IgnoreRule, parseCheckIgnore,
} from './changesLogic';
import { getGitApi, GitApi, Repository } from './gitApi';
import { readGit, runGit } from './gitCli';
import { acceptAction, detectOperation, gitSide, OPERATION_MARKERS, OperationAction, OperationKind, operationArgs, rebasedBranch, Side } from './operationLogic';
import { pickRepository } from './repositoryLogic';
import { t } from '../i18n/i18n';

const CHANGELISTS_KEY = 'vcs.changelists';
/** The changelists of the changes left on branches, by repository and branch. */
const LEFT_KEY = 'vcs.leftChangelists';
const TAG = 2; // RefType.Tag in git.d.ts

/** The versions of a file in conflict, as a checkout would write them. */
export interface ConflictStages {
  /** Those of another conflict have another one. */
  id: string;
  /** None when both sides added the file. */
  base: Buffer | undefined;
  yours: Buffer;
  theirs: Buffer;
}

export interface ChangelistView extends Changelist {
  active: boolean;
  files: FileChange[];
}

/**
 * Current repository and IntelliJ-style operations on it. Emits `onDidChange` when the
 * repository state or changelists change.
 */
/** Paths per git command line (Windows limits a command line to 32,767 characters). */
const GIT_ARGS_BATCH = 100;

export class VcsService implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private api: GitApi | undefined;
  private changelists: ChangelistState;
  private readonly disposables: vscode.Disposable[] = [this.changed];
  private repositoryListeners: vscode.Disposable[] = [];
  /** Root of the repository shown last, kept while the active file is outside the workspace. */
  private shownRoot: string | undefined;
  readonly ready: Promise<void>;
  /** The merge, rebase, cherry-pick or revert under way (kept up to date by {@link refreshOperation}). */
  private currentOperation: OperationKind | undefined;
  /** The branch a rebase is replaying (HEAD is detached meanwhile). */
  private currentRebasedBranch: string | undefined;
  private readonly gitDirs = new Map<string, string>();

  /** What Git does for the user, live. */
  readonly console = new GitConsole(() => this.stoppedOnConflicts());

  constructor(private readonly state: vscode.Memento) {
    this.changelists = state.get<ChangelistState>(CHANGELISTS_KEY) ?? initialChangelists();
    this.ready = this.initialize();
  }

  private async initialize(): Promise<void> {
    this.api = await getGitApi(() => void this.initialize());
    if (!this.api) {
      return;
    }
    const listen = (): void => {
      this.repositoryListeners.forEach((d) => d.dispose());
      this.repositoryListeners = this.api!.repositories.map((r) => r.state.onDidChange(() => this.onRepositoryChange()));
      this.onRepositoryChange();
    };
    this.disposables.push(this.api.onDidOpenRepository(listen), this.api.onDidCloseRepository(listen), this.api.onDidChangeState(listen), vscode.window.onDidChangeActiveTextEditor(() => this.changed.fire()));
    listen();
  }

  get available(): boolean {
    return this.api !== undefined;
  }

  get gitApi(): GitApi | undefined {
    return this.api;
  }

  /**
   * Repository of the workspace (of the active file when the workspace has several); a file opened
   * from another repository or from outside Git does not change it. See {@link pickRepository}.
   */
  get repository(): Repository | undefined {
    if (!this.api || this.api.repositories.length === 0) {
      return undefined;
    }
    const repositories = this.api.repositories;
    const roots = repositories.map((r) => r.rootUri.fsPath);
    const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath);
    const active = vscode.window.activeTextEditor?.document.uri;
    const activeRoot = active?.scheme === 'file' ? this.api.getRepository(active)?.rootUri.fsPath : undefined;
    const root = pickRepository(roots, folders, activeRoot, this.shownRoot, (r) => repositories[roots.indexOf(r)].state.HEAD !== undefined);
    this.shownRoot = root;
    return repositories[roots.indexOf(root!)];
  }

  /** The checked-out branch: none on a commit or a tag, whose name the Git extension gives as HEAD's. */
  get branch(): string | undefined {
    const head = this.repository?.state.HEAD;
    return head?.type === TAG ? undefined : head?.name;
  }

  /** HEAD is a commit, not a branch. */
  get isDetached(): boolean {
    return this.repository?.state.HEAD?.commit !== undefined && this.branch === undefined;
  }

  /** What the Git extension reports, for the log when no branch can be shown. */
  describe(): string {
    if (!this.api) {
      return 'Git extension not available';
    }
    const repositories = this.api.repositories.map((r) => `${r.rootUri.fsPath} (HEAD ${r.state.HEAD ? (r.state.HEAD.name ?? r.state.HEAD.commit ?? '?') : 'not loaded'})`);
    return `Git API state ${this.api.state}, ${repositories.length} repositories${repositories.length ? `: ${repositories.join(', ')}` : ''}`;
  }

  /** All changed files of the current repository, one entry per file. */
  changes(): FileChange[] {
    const repository = this.repository;
    if (!repository) {
      return [];
    }
    const { indexChanges, workingTreeChanges, untrackedChanges, mergeChanges: conflicts } = repository.state;
    const raw: RawChange[] = [
      ...indexChanges.map((c) => ({ path: c.uri.fsPath, status: c.status, staged: true })),
      ...workingTreeChanges.map((c) => ({ path: c.uri.fsPath, status: c.status, staged: false })),
      ...(untrackedChanges ?? []).map((c) => ({ path: c.uri.fsPath, status: c.status, staged: false })),
      ...conflicts.map((c) => ({ path: c.uri.fsPath, status: c.status, staged: false })),
    ];
    return mergeChanges(raw);
  }

  /** Tracked changes grouped by changelist (a single "Changes" list when changelists are disabled), plus unversioned files. */
  groupedChanges(): { lists: ChangelistView[]; unversioned: FileChange[] } {
    const changes = this.changes();
    const tracked = changes.filter((c) => c.status !== 'U');
    const unversioned = changes.filter((c) => c.status === 'U');
    if (!getSetting('vcs.changelists.enabled')) {
      return { lists: [{ id: 'default', name: t('Changes'), active: true, files: tracked }], unversioned };
    }
    const assignments = this.changelists.assignments;
    return {
      lists: this.changelists.lists.map((list) => ({
        ...list,
        active: list.id === this.changelists.activeId,
        files: tracked.filter((c) => (assignments[c.path] ?? this.changelists.activeId) === list.id),
      })),
      unversioned,
    };
  }

  private onRepositoryChange(): void {
    const tracked = this.changes()
      .filter((c) => c.status !== 'U')
      .map((c) => c.path);
    void this.saveChangelists(syncAssignments(this.changelists, tracked), false);
    this.changed.fire();
    void this.refreshOperation();
  }

  /** The operation stopped on conflicts or waiting for `--continue`, if any. */
  get operation(): OperationKind | undefined {
    return this.currentOperation;
  }

  /** The branch being rebased while a rebase is under way. */
  get rebasedBranch(): string | undefined {
    return this.currentRebasedBranch;
  }

  /** Files in conflict, with git's own status of each (what each side did). */
  conflicts(): { path: string; status: number }[] {
    return (this.repository?.state.mergeChanges ?? []).map((c) => ({ path: c.uri.fsPath, status: c.status }));
  }

  /** Reads the git directory (never cached: a rebase starts and ends there without notice). */
  async refreshOperation(): Promise<OperationKind | undefined> {
    const root = this.repository?.rootUri.fsPath;
    let operation: OperationKind | undefined;
    let branch: string | undefined;
    if (root && this.api) {
      try {
        let gitDir = this.gitDirs.get(root);
        if (!gitDir) {
          gitDir = (await runGit(this.api.git.path, root, ['rev-parse', '--absolute-git-dir'])).stdout.trim();
          this.gitDirs.set(root, gitDir);
        }
        const present = new Set((await readdir(gitDir)).filter((name) => (OPERATION_MARKERS as readonly string[]).includes(name)));
        operation = detectOperation(present);
        if (operation === 'rebase') {
          const dir = present.has('rebase-merge') ? 'rebase-merge' : 'rebase-apply';
          branch = rebasedBranch(await readFile(path.join(gitDir, dir, 'head-name'), 'utf8').catch(() => ''));
        }
      } catch {
        operation = undefined;
      }
    }
    if (operation !== this.currentOperation || branch !== this.currentRebasedBranch) {
      this.currentOperation = operation;
      this.currentRebasedBranch = branch;
      this.changed.fire();
    }
    return operation;
  }

  /** Takes one side of each conflicted file (the file is removed when that side has none), then stages it. */
  async acceptSide(side: Side, paths: readonly string[]): Promise<void> {
    const wanted = new Set(paths);
    const files = this.conflicts().filter((c) => wanted.has(c.path));
    const remove = files.filter((c) => acceptAction(c.status, side) === 'remove').map((c) => c.path);
    const checkout = files.filter((c) => acceptAction(c.status, side) === 'checkout').map((c) => c.path);
    try {
      if (checkout.length > 0) {
        await this.git(['checkout', gitSide(side), '--', ...checkout], false);
        await this.git(['add', '--', ...checkout], false);
      }
      if (remove.length > 0) {
        await this.git(['rm', '--force', '--quiet', '--', ...remove], false);
      }
    } finally {
      await this.repository?.status();
      await this.refreshOperation();
    }
  }

  /** Undefined unless both sides have the file, as a regular one (not a link nor a submodule). */
  async conflictStages(file: string): Promise<ConflictStages | undefined> {
    const read = (args: string[]) => readGit(this.api!.git.path, this.requireRepository().rootUri.fsPath, args);
    const id = await this.conflictId(file);
    const oids = new Map(id.split('\0').filter(Boolean).map((entry) => /^(\d+) (\w+) (\d)\t/.exec(entry)!).map(([, mode, oid, stage]) => [stage, mode.startsWith('100') ? oid : undefined]));
    const [base, yours, theirs] = ['1', '2', '3'].map((stage) => oids.get(stage));
    if (!yours || !theirs || (oids.has('1') && !base)) {
      return undefined;
    }
    const content = (oid: string) => read(['cat-file', '--filters', `--path=${this.gitPath(file)}`, oid]);
    const [ofBase, ofYours, ofTheirs] = await Promise.all([base === undefined ? undefined : content(base), content(yours), content(theirs)]);
    return { id, base: ofBase, yours: ofYours, theirs: ofTheirs };
  }

  /** What Git has of the conflict of a file: empty once it is resolved, another one for another conflict. */
  async conflictId(file: string): Promise<string> {
    return this.git(['--literal-pathspecs', 'ls-files', '--unmerged', '-z', '--', this.gitPath(file)], false);
  }

  /**
   * The files with markers that Git may have written for a conflict. A merge compares lines with the `histogram`
   * algorithm, which versions of Git before 2.44 cannot be asked for here.
   */
  async conflictFiles({ base, yours, theirs }: ConflictStages): Promise<Buffer[]> {
    const root = this.requireRepository().rootUri.fsPath;
    const dir = await mkdtemp(path.join(os.tmpdir(), 'unintellij-merge-'));
    try {
      const files = await Promise.all(
        [yours, base ?? Buffer.alloc(0), theirs].map(async (content, i) => {
          const file = path.join(dir, String(i));
          await writeFile(file, content, { mode: 0o600 });
          return file;
        }),
      );
      const written = await Promise.all([['--diff-algorithm=histogram'], []].map((options) => readGit(this.api!.git.path, root, ['merge-file', '-p', ...options, ...files]).catch(() => undefined)));
      return written.filter((content) => content !== undefined);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }

  /** Writes the result of a merge, then stages it: the conflict of this file is resolved. */
  async resolveWith(file: string, content: Uint8Array): Promise<void> {
    try {
      await vscode.workspace.fs.writeFile(vscode.Uri.file(file), content);
      await this.git(['--literal-pathspecs', 'add', '--', this.gitPath(file)], false);
    } finally {
      await this.repository?.status();
      await this.refreshOperation();
    }
  }

  /** As Git names a file, from the root of the repository. */
  private gitPath(file: string): string {
    return path.relative(this.requireRepository().rootUri.fsPath, file).split(path.sep).join('/');
  }

  /** Whether a failed git command left an operation stopped on conflicts: not an error to report, files to resolve. */
  async stoppedOnConflicts(): Promise<boolean> {
    await this.repository?.status();
    return (await this.refreshOperation()) !== undefined && this.conflicts().length > 0;
  }

  /**
   * Continues, skips or aborts the operation under way. Git's editor is replaced by a no-op so that the
   * commit message already prepared is kept instead of opening an editor nobody can see.
   */
  async runOperation(action: OperationAction): Promise<void> {
    const operation = await this.refreshOperation();
    if (!operation) {
      return;
    }
    const repository = this.requireRepository();
    try {
      await runGit(this.api!.git.path, repository.rootUri.fsPath, operationArgs(operation, action), 120_000, { GIT_EDITOR: 'true', GIT_SEQUENCE_EDITOR: 'true' });
    } finally {
      await repository.status();
      await this.refreshOperation();
    }
  }

  private async saveChangelists(next: ChangelistState, notify = true): Promise<void> {
    this.changelists = next;
    await this.state.update(CHANGELISTS_KEY, next);
    if (notify) {
      this.changed.fire();
    }
  }

  // --- Changelists -------------------------------------------------------------------------------

  newChangelist(name: string, makeActive: boolean): Promise<void> {
    return this.saveChangelists(createChangelist(this.changelists, name, `cl-${Date.now().toString(36)}`, makeActive));
  }

  renameChangelist(id: string, name: string): Promise<void> {
    return this.saveChangelists(renameChangelist(this.changelists, id, name));
  }

  deleteChangelist(id: string): Promise<void> {
    return this.saveChangelists(deleteChangelist(this.changelists, id));
  }

  setActiveChangelist(id: string): Promise<void> {
    return this.saveChangelists(setActiveChangelist(this.changelists, id));
  }

  moveToChangelist(paths: string[], id: string): Promise<void> {
    return this.saveChangelists(moveToChangelist(this.changelists, paths, id));
  }

  /** The changelist of each changed file, by path. */
  get assignments(): Readonly<Record<string, string>> {
    return this.changelists.assignments;
  }

  /** Puts files that changed again back in their changelists. */
  async assign(assignments: Readonly<Record<string, string>>): Promise<void> {
    const changed = new Set(this.changes().map((c) => c.path));
    const known = Object.entries(assignments).filter(([path]) => changed.has(path));
    await this.saveChangelists(known.reduce((state, [path, id]) => moveToChangelist(state, [path], id), this.changelists));
  }

  /** Remembers the changelists of the changes left on a branch. */
  async keepAssignments(branch: string, assignments: Readonly<Record<string, string>>): Promise<void> {
    await this.state.update(LEFT_KEY, { ...this.state.get(LEFT_KEY, {}), [this.leftKey(branch)]: assignments });
  }

  keptAssignments(branch: string): Readonly<Record<string, string>> {
    return this.state.get<Record<string, Record<string, string>>>(LEFT_KEY, {})[this.leftKey(branch)] ?? {};
  }

  private leftKey(branch: string): string {
    return `${this.repository?.rootUri.fsPath}\n${branch}`;
  }

  otherChangelists(paths: readonly string[]): Changelist[] {
    return otherChangelists(this.changelists, paths);
  }

  changelistNames(): Changelist[] {
    return this.changelists.lists;
  }

  // --- Operations --------------------------------------------------------------------------------

  private requireRepository(): Repository {
    const repository = this.repository;
    if (!repository) {
      throw new Error(t('No Git repository in this workspace.'));
    }
    return repository;
  }

  /** Commits exactly `paths` (IntelliJ ignores the staging area), optionally amending. */
  async commit(paths: readonly string[], message: string, amend: boolean): Promise<void> {
    await this.stage(paths);
    try {
      await this.commitIndex(message, amend);
    } catch (error) {
      // Refused, by a hook for instance. A merge under way keeps its resolved files in the index.
      if (!(await this.refreshOperation())) {
        await this.unstageModified();
      }
      throw error;
    }
  }

  /** With the options of the Git extension's own commit. */
  private async commitIndex(message: string, amend: boolean): Promise<void> {
    const repository = this.requireRepository();
    const requireIdentity = vscode.workspace.getConfiguration('git', repository.rootUri).get<boolean>('requireGitUserConfig', true);
    const head = repository.state.HEAD?.commit;
    const args = [...(requireIdentity ? ['-c', 'user.useConfigOnly=true'] : []), 'commit', ...(amend ? ['--amend'] : []), '--allow-empty-message', '--file', '-'];
    try {
      await runGit(this.api!.git.path, repository.rootUri.fsPath, args, 0, {}, message);
    } catch (error) {
      await repository.status();
      // Stopped in a post-commit hook: the commit is made.
      if (!(error instanceof GitCancelled) || repository.state.HEAD?.commit === head) {
        throw error;
      }
    }
    await repository.status();
  }

  /**
   * Runs commands that talk to a remote. Git signs in by itself (credential manager, SSH agent); where it cannot, VS Code's
   * Git extension does the whole thing: it has the accounts of VS Code and asks for passwords, but its output is not live.
   */
  async remote(commands: readonly (readonly string[])[], viaVsCode: () => Thenable<unknown>): Promise<void> {
    try {
      for (const args of commands) {
        await this.git(args);
      }
    } catch (error) {
      if (!needsSignIn(String(error))) {
        throw error;
      }
      currentAction()?.note(t('Git could not sign in by itself: VS Code does it, without live output.'));
      await viaVsCode();
    }
  }

  /** The former paths of the files renamed in the index: Git keeps their deletion apart from the new file. */
  private renamedFrom(paths: readonly string[]): string[] {
    const renamed = this.requireRepository().state.indexChanges.filter((c) => c.status === GIT_STATUS.INDEX_RENAMED && paths.includes(c.uri.fsPath));
    return renamed.map((c) => c.originalUri.fsPath);
  }

  /** Stages exactly `paths`, unstaging the rest. */
  private async stage(paths: readonly string[]): Promise<void> {
    const repository = this.requireRepository();
    const plan = planCommit(this.changes(), new Set(paths));
    if (plan.unstage.length > 0) {
      await repository.revert([...plan.unstage, ...this.renamedFrom(plan.unstage)]);
    }
    // Not the Git extension's add (`git add -A`): it refuses tracked files in a folder a .gitignore
    // ignores, which IntelliJ commits like any other. Batches keep Windows command lines short.
    for (let i = 0; i < plan.stageTracked.length; i += GIT_ARGS_BATCH) {
      await this.git(['--literal-pathspecs', 'add', '-u', '--', ...plan.stageTracked.slice(i, i + GIT_ARGS_BATCH)], false);
    }
    for (let i = 0; i < plan.stageDeleted.length; i += GIT_ARGS_BATCH) {
      await this.git(['--literal-pathspecs', 'rm', '--cached', '--quiet', '--ignore-unmatch', '--', ...plan.stageDeleted.slice(i, i + GIT_ARGS_BATCH)], false);
    }
    if (plan.stageUntracked.length > 0) {
      await repository.add(plan.stageUntracked);
    }
  }

  /**
   * IntelliJ's Drop Commit: the commit leaves the branch and its changes are lost, the commits after
   * it and the local changes kept. If the later commits conflict without it, everything is undone and
   * git's output is returned; undefined when dropped.
   */
  async dropCommit(hash: string): Promise<string | undefined> {
    const later = await this.commitsAfter(hash);
    return this.rewriteFrom(hash, [`drop ${hash}`, ...later.map((c) => `pick ${c}`)]);
  }

  /** The files of a commit that also have local changes: these could not be put back without the commit. */
  async localChangesIn(hash: string): Promise<string[]> {
    const names = async (args: string[]) => (await this.git([...args, '-z'], false)).split('\0').filter(Boolean);
    const [changed, untracked, inCommit] = await Promise.all([
      names(['diff', '--name-only', '--no-renames', 'HEAD']),
      names(['ls-files', '--others', '--exclude-standard', '--full-name', ':/']),
      names(['diff-tree', '--no-commit-id', '--name-only', '--no-renames', '-r', hash]),
    ]);
    const local = new Set([...changed, ...untracked]);
    return inCommit.filter((name) => local.has(name));
  }

  /**
   * Undo Commit, of any commit of the branch: it leaves the branch and its changes are local changes
   * again, the commits after it kept. An older commit is first moved last by a rebase; if the later
   * commits conflict without it, everything is undone and git's output is returned.
   */
  async undoCommit(hash: string): Promise<string | undefined> {
    const repository = this.requireRepository();
    const later = await this.commitsAfter(hash);
    if (later.length > 0) {
      const failure = await this.rewriteFrom(hash, [...later, hash].map((c) => `pick ${c}`));
      if (failure !== undefined) {
        return failure;
      }
    }
    const first = (await this.git(['rev-list', '--count', 'HEAD'], false)).trim() === '1';
    // `--soft`: a file the commit added stays an added file, not an unversioned one.
    await this.git(first ? ['update-ref', '-d', 'HEAD'] : ['reset', '--soft', 'HEAD~1'], false);
    await this.unstageModified();
    await repository.status();
    return undefined;
  }

  /**
   * Takes the modified files out of the index, where a soft reset or a refused commit leaves them: VS Code compares an open file
   * with the index first, so its change bars would only show what is typed from now on.
   */
  private async unstageModified(): Promise<void> {
    const names = (await this.git(['diff', '--cached', '--name-only', '--no-renames', '--diff-filter=MT', '-z'], false)).split('\0').filter(Boolean);
    for (let i = 0; i < names.length; i += GIT_ARGS_BATCH) {
      await this.git(['--literal-pathspecs', 'reset', '--quiet', 'HEAD', '--', ...names.slice(i, i + GIT_ARGS_BATCH)], false);
    }
  }

  /** The commits of the branch after `hash`, oldest first. */
  private async commitsAfter(hash: string): Promise<string[]> {
    return (await this.git(['rev-list', '--reverse', `${hash}..HEAD`], false)).split('\n').filter(Boolean);
  }

  /** Replays the branch from `hash` with these rebase instructions; see {@link rebaseWithTodo}. */
  private async rewriteFrom(hash: string, instructions: readonly string[]): Promise<string | undefined> {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'unintellij-rewrite-'));
    try {
      const todo = path.join(dir, 'git-rebase-todo');
      await writeFile(todo, instructions.map((line) => `${line}\n`).join(''));
      return await this.rebaseWithTodo(hash, todo);
    } finally {
      await rm(dir, { recursive: true, force: true });
      await this.requireRepository().status();
    }
  }

  /** Whether a commit is on a remote branch, as last fetched. */
  async isPushed(hash: string): Promise<boolean> {
    return (await this.git(['branch', '-r', '--contains', hash], false)).trim() !== '';
  }

  /**
   * Replaces commits of the current branch (newest first) by one with their changes and `message`, in
   * the place of the oldest; a single commit only gets the new message. If other commits conflict once
   * moved, everything is undone and git's output is returned; undefined when done.
   */
  async squash(hashes: readonly string[], message: string): Promise<string | undefined> {
    const repository = this.requireRepository();
    const dir = await mkdtemp(path.join(os.tmpdir(), 'unintellij-message-'));
    try {
      const messageFile = path.join(dir, 'MESSAGE');
      await writeFile(messageFile, message);
      const head = (await this.git(['rev-parse', 'HEAD'], false)).trim();
      if (hashes.length === 1 && hashes[0] === head) {
        await this.git(['commit', '--amend', '--only', '--allow-empty', '--cleanup=whitespace', '-F', messageFile], false);
        return undefined;
      }
      // The branch may have moved while the message was being written.
      for (const hash of hashes) {
        const problem = await this.rewriteProblem(hash);
        if (problem) {
          throw new Error(`${hash.slice(0, 8)}: ${problem}`);
        }
      }
      const oldest = hashes.at(-1)!;
      const later = await this.commitsAfter(oldest);
      // An empty commit outside the branch, which only brings the message.
      const messageCommit = (await this.git(['commit-tree', 'HEAD^{tree}', '-p', 'HEAD', '-F', messageFile], false)).trim();
      const todo = path.join(dir, 'git-rebase-todo');
      await writeFile(todo, squashTodo([oldest, ...later], hashes, messageCommit));
      return await this.rebaseWithTodo(oldest, todo);
    } finally {
      await rm(dir, { recursive: true, force: true });
      await repository.status();
    }
  }

  /**
   * Rebases from `from`'s parent (the root if none) with our own todo, local changes stashed
   * meanwhile. On failure the rebase is aborted (branch and local changes as before) and git's
   * output is returned.
   */
  private async rebaseWithTodo(from: string, todo: string): Promise<string | undefined> {
    const root = this.requireRepository().rootUri.fsPath;
    const parent = await this.git(['rev-parse', '--verify', '--quiet', `${from}^`], false).then(
      (s) => s.trim(),
      () => undefined,
    );
    try {
      await runGit(this.api!.git.path, root, ['rebase', '--interactive', '--autostash', '--no-autosquash', parent ?? '--root'], 300_000, {
        GIT_SEQUENCE_EDITOR: sequenceEditor(todo),
        GIT_EDITOR: 'true',
      });
      return undefined;
    } catch (error) {
      const rebaseDir = path.resolve(root, (await this.git(['rev-parse', '--git-path', 'rebase-merge'], false)).trim());
      if (await stat(rebaseDir).then(() => true, () => false)) {
        await this.git(['rebase', '--abort'], false);
      }
      return error instanceof Error ? error.message : String(error);
    }
  }

  /** The commits the Amend list offers, newest first (HEAD first). */
  async amendTargets(): Promise<AmendTarget[]> {
    if (!this.repository?.state.HEAD?.commit) {
      return [];
    }
    const [log, unpushed] = await Promise.all([
      this.git(['log', '--first-parent', `-n${AMEND_TARGETS}`, `--format=${AMEND_LOG_FORMAT}`, 'HEAD'], false),
      this.git(['rev-list', `-n${AMEND_TARGETS}`, 'HEAD', '--not', '--remotes'], false),
    ]);
    return parseAmendTargets(log, new Set(unpushed.split('\n').filter(Boolean)));
  }

  /**
   * Why the history from `hash` to HEAD cannot be rewritten (Drop, Amend of an older commit), or
   * undefined: the commit must be in the current branch, not a merge, with no merge after it.
   */
  async rewriteProblem(hash: string): Promise<string | undefined> {
    const inBranch = await this.git(['merge-base', '--is-ancestor', hash, 'HEAD'], false).then(
      () => true,
      () => false,
    );
    if (!inBranch) {
      return t('it is not in the current branch.');
    }
    if ((await this.git(['rev-list', '--parents', '-n', '1', hash], false)).trim().split(/\s+/).length > 2) {
      return t('it is a merge commit.');
    }
    if ((await this.git(['rev-list', '--merges', `${hash}..HEAD`], false)).trim()) {
      return t('merge commits come after it.');
    }
    return undefined;
  }

  /**
   * Amends an older commit with exactly `paths` and `message`: they are committed (hooks run),
   * then a rebase folds that commit into `target` and replays the commits after it, other local
   * changes stashed meanwhile. If a later commit conflicts, everything is undone and false is
   * returned: the branch is as before and the changes are back in the working tree.
   * Returns undefined when amended, else git's output about the conflict.
   */
  async amendOlder(target: string, paths: readonly string[], message: string): Promise<string | undefined> {
    const repository = this.requireRepository();
    const problem = await this.rewriteProblem(target);
    if (problem) {
      throw new Error(problem);
    }
    await this.stage(paths);
    const dir = await mkdtemp(path.join(os.tmpdir(), 'unintellij-amend-'));
    try {
      const messageFile = path.join(dir, 'MESSAGE');
      await writeFile(messageFile, message);
      // Kept as typed, like IntelliJ: lines starting with # are not comments.
      await this.git(['commit', '--allow-empty', '--cleanup=whitespace', '-F', messageFile], false);
      const fixup = (await this.git(['rev-parse', 'HEAD'], false)).trim();
      const later = (await this.git(['rev-list', '--reverse', `${target}..${fixup}~1`], false)).split('\n').filter(Boolean);
      const todo = path.join(dir, 'git-rebase-todo');
      await writeFile(todo, fixupTodo(target, fixup, later));
      const failure = await this.rebaseWithTodo(target, todo);
      if (failure !== undefined && (await this.git(['rev-parse', 'HEAD'], false)).trim() === fixup) {
        await this.git(['reset', '--soft', 'HEAD~1'], false);
        await this.unstageModified();
      }
      return failure;
    } finally {
      await rm(dir, { recursive: true, force: true });
      await repository.status();
    }
  }

  /** IntelliJ "Rollback": discards changes; added files are unstaged and deleted. */
  async rollback(paths: readonly string[]): Promise<void> {
    const repository = this.requireRepository();
    const changes = this.changes().filter((c) => paths.includes(c.path));
    const staged = changes.filter((c) => c.staged).map((c) => c.path);
    const renamedFrom = this.renamedFrom(staged);
    if (staged.length > 0) {
      await repository.revert([...staged, ...renamedFrom]);
    }
    await repository.clean([...changes.map((c) => c.path), ...renamedFrom]);
  }

  /** The new files and folders that Git ignores, with the rule of each (full paths); tracked files never are. */
  async ignoreRules(uris: readonly vscode.Uri[]): Promise<IgnoreRule[]> {
    const rules: IgnoreRule[] = [];
    for (const [repository, paths] of this.byRepository(uris)) {
      const root = repository.rootUri.fsPath;
      // Git exits with 1, and says nothing, when nothing is ignored.
      const output = await runGit(this.api!.git.path, root, ['check-ignore', '-v', '-z', '--stdin'], undefined, {}, paths.join('\0')).then((r) => r.stdout, () => '');
      rules.push(...parseCheckIgnore(output).map((rule) => ({ ...rule, path: vscode.Uri.file(rule.path).fsPath, source: path.resolve(root, rule.source) })));
    }
    return rules;
  }

  /** Adds unversioned files to Git, `ignored` ones included or not; the changes of tracked files stay out of the index. */
  async addNew(uris: readonly vscode.Uri[], ignored: boolean): Promise<void> {
    for (const [repository, paths] of this.byRepository(uris)) {
      const git = (args: string[]) => runGit(this.api!.git.path, repository.rootUri.fsPath, ['--literal-pathspecs', ...args]);
      const files = ignored ? paths : (await git(['ls-files', '--others', '--exclude-standard', '-z', '--', ...paths])).stdout.split('\0').filter(Boolean);
      for (let i = 0; i < files.length; i += GIT_ARGS_BATCH) {
        await git(['add', ...(ignored ? ['-f'] : []), '--', ...files.slice(i, i + GIT_ARGS_BATCH)]);
      }
      await repository.status();
    }
  }

  private byRepository(uris: readonly vscode.Uri[]): Map<Repository, string[]> {
    const result = new Map<Repository, string[]>();
    for (const uri of uris) {
      const repository = uri.scheme === 'file' ? this.api?.getRepository(uri) : undefined;
      if (repository) {
        result.set(repository, [...(result.get(repository) ?? []), uri.fsPath]);
      }
    }
    return result;
  }

  async addToVcs(paths: readonly string[]): Promise<void> {
    await this.requireRepository().add([...paths]);
  }

  async lastCommitMessage(): Promise<string> {
    try {
      return (await this.requireRepository().getCommit('HEAD')).message;
    } catch {
      return '';
    }
  }

  /** Runs a git command in the repository root; `refresh` reloads the repository state afterwards (for commands that change it). */
  async git(args: readonly string[], refresh = true, timeoutMs?: number): Promise<string> {
    const repository = this.requireRepository();
    try {
      return (await runGit(this.api!.git.path, repository.rootUri.fsPath, args, timeoutMs)).stdout;
    } finally {
      if (refresh) {
        await repository.status();
      }
    }
  }

  /** The files and folders of the repository that Git ignores (a folder stands for everything in it), as file system paths. */
  async ignoredPaths(): Promise<string[]> {
    const repository = this.repository;
    if (!repository || !this.api) {
      return [];
    }
    try {
      const root = repository.rootUri.fsPath;
      const out = (await runGit(this.api.git.path, root, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z'])).stdout;
      return out.split('\0').filter(Boolean).map((entry) => path.join(root, entry.replace(/\/$/, '')));
    } catch {
      return [];
    }
  }

  dispose(): void {
    this.console.dispose();
    this.repositoryListeners.forEach((d) => d.dispose());
    this.disposables.forEach((d) => d.dispose());
  }
}
