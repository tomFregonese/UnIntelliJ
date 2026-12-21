import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { AMEND_LOG_FORMAT, AMEND_TARGETS, fixupTodo, parseAmendTargets, sequenceEditor } from './amendLogic';
import type { AmendTarget } from './commitProtocol';
import { getSetting } from '../config/settings';
import {
  bothPaths,
  Changelist,
  ChangelistState,
  createChangelist,
  deleteChangelist,
  FileChange,
  GIT_STATUS,
  initialChangelists,
  mergeChanges,
  moveToChangelist,
  planCommit,
  RawChange,
  renameChangelist,
  setActiveChangelist,
  syncAssignments,
} from './changesLogic';
import { Change, getGitApi, GitApi, Repository } from './gitApi';
import { runGit, runGitBinary } from './gitCli';
import { applyParts, Part, parseParts } from './partsLogic';
import { acceptAction, detectOperation, gitSide, OPERATION_MARKERS, OperationAction, OperationKind, operationArgs, rebasedBranch, Side } from './operationLogic';
import { pickRepository } from './repositoryLogic';
import { t } from '../i18n/i18n';

const CHANGELISTS_KEY = 'vcs.changelists';

export interface ChangelistView extends Changelist {
  active: boolean;
  files: FileChange[];
}

/** The path a renamed file had before. */
function renamedFrom(change: Change): string | undefined {
  return change.status === GIT_STATUS.INDEX_RENAMED ? change.originalUri.fsPath : undefined;
}

/**
 * Current repository and IntelliJ-style operations on it. Emits `onDidChange` when the
 * repository state or changelists change.
 */
/** Paths per git command line (Windows limits a command line to 32,767 characters). */
const GIT_ARGS_BATCH = 100;

function* batches(paths: readonly string[]): Generator<readonly string[]> {
  for (let i = 0; i < paths.length; i += GIT_ARGS_BATCH) {
    yield paths.slice(i, i + GIT_ARGS_BATCH);
  }
}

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
      ...indexChanges.map((c) => ({ path: c.uri.fsPath, status: c.status, staged: true, from: renamedFrom(c) })),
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

  /** The changed blocks of a modified file, compared with HEAD; none for a binary file. */
  async parts(file: string): Promise<Part[]> {
    const args = ['--literal-pathspecs', 'diff', '--unified=0', '--inter-hunk-context=0', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', 'HEAD', '--', file];
    return parseParts(await runGitBinary(this.api!.git.path, this.requireRepository().rootUri.fsPath, args));
  }

  /**
   * Prepares the committed version of a file with only some of its changed blocks applied, and returns its
   * index entry for `git update-index --cacheinfo`; the file on disk is not touched. Fails when a chosen block
   * is no longer there (the file was edited since it was shown).
   */
  private async partialEntry(file: string, keys: readonly string[]): Promise<string> {
    const root = this.requireRepository().rootUri.fsPath;
    const git = this.api!.git.path;
    const chosen = (await this.parts(file)).filter((p) => keys.includes(p.key));
    if (chosen.length !== keys.length) {
      throw new Error(t('{0} changed since its parts were chosen: check them again.', path.basename(file)));
    }
    // "<mode> blob <hash>\t<path from the root>"
    const entry = /^(\d+) blob ([0-9a-f]+)\t([^\0]+)/.exec((await runGit(git, root, ['--literal-pathspecs', 'ls-tree', '-z', 'HEAD', '--', file])).stdout);
    if (!entry) {
      throw new Error(t('{0} is not in the last commit: it can only be committed whole.', path.basename(file)));
    }
    const [, mode, blob, name] = entry;
    const content = applyParts(await runGitBinary(git, root, ['cat-file', 'blob', blob]), chosen);
    const staged = (await runGitBinary(git, root, ['hash-object', '-w', '--stdin'], content)).trim();
    return `${mode},${staged},${name}`;
  }

  /**
   * Commits exactly `paths` (IntelliJ ignores the staging area), optionally amending. `parts`: for the files
   * committed in part, the keys of the blocks to commit.
   */
  async commit(paths: readonly string[], message: string, amend: boolean, parts: Record<string, string[]> = {}): Promise<void> {
    const restage = await this.stage(paths, parts);
    try {
      await this.requireRepository().commit(message, { amend });
    } finally {
      await restage();
    }
  }

  /** Stages exactly `paths`, unstaging the rest. Returns what puts back the added and renamed files left out. */
  private async stage(paths: readonly string[], parts: Record<string, string[]> = {}): Promise<() => Promise<void>> {
    const repository = this.requireRepository();
    const changes = this.changes();
    const plan = planCommit(changes, new Set(paths));
    const renamed = new Set(changes.map((c) => c.from));
    // Before anything is staged: a part that is gone must leave everything as it is.
    const partial = await Promise.all(plan.stageTracked.filter((p) => parts[p]).map((p) => this.partialEntry(p, parts[p])));
    if (plan.unstage.length > 0) {
      await repository.revert(plan.unstage);
    }
    // Not the Git extension's add (`git add -A`): it refuses tracked files in a folder a .gitignore
    // ignores, which IntelliJ commits like any other. Batches keep Windows command lines short.
    for (const batch of batches(plan.stageTracked.filter((p) => !parts[p]))) {
      await this.git(['--literal-pathspecs', 'add', '-u', '--', ...batch], false);
    }
    if (plan.stageUntracked.length > 0) {
      await repository.add(plan.stageUntracked);
    }
    for (const entry of partial) {
      await this.git(['update-index', '--cacheinfo', entry], false);
    }
    return async () => {
      // A file added to Git then deleted from the disk has nothing left to add.
      const known = new Set(plan.restage.filter((p) => existsSync(p) || renamed.has(p)));
      for (const batch of batches([...known])) {
        await this.git(['--literal-pathspecs', 'add', '-A', '--', ...batch]);
      }
    };
  }

  /**
   * IntelliJ's Drop Commit: the commit leaves the branch and its changes go back to the local
   * changes, the commits after it kept. The commit is moved last by a rebase, then undone with
   * `reset --mixed`. If the later commits conflict without it, everything is undone and git's
   * output is returned; undefined when dropped.
   */
  async dropCommit(hash: string): Promise<string | undefined> {
    const repository = this.requireRepository();
    try {
      const later = (await this.git(['rev-list', '--reverse', `${hash}..HEAD`], false)).split('\n').filter(Boolean);
      if (later.length > 0) {
        const dir = await mkdtemp(path.join(os.tmpdir(), 'unintellij-drop-'));
        try {
          const todo = path.join(dir, 'git-rebase-todo');
          await writeFile(todo, [...later, hash].map((c) => `pick ${c}\n`).join(''));
          const failure = await this.rebaseWithTodo(hash, todo);
          if (failure !== undefined) {
            return failure;
          }
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      }
      await this.git(['reset', '--mixed', 'HEAD~1'], false);
      return undefined;
    } finally {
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
   * returned: the branch is as before and the changes are back in the working tree (staged).
   * Returns undefined when amended, else git's output about the conflict.
   */
  async amendOlder(target: string, paths: readonly string[], message: string, parts: Record<string, string[]> = {}): Promise<string | undefined> {
    const repository = this.requireRepository();
    const problem = await this.rewriteProblem(target);
    if (problem) {
      throw new Error(problem);
    }
    const restage = await this.stage(paths, parts);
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
      }
      return failure;
    } finally {
      await rm(dir, { recursive: true, force: true });
      await restage();
      await repository.status();
    }
  }

  /** IntelliJ "Rollback": discards changes; added files are unstaged and deleted. */
  async rollback(paths: readonly string[]): Promise<void> {
    const repository = this.requireRepository();
    const changes = this.changes().filter((c) => paths.includes(c.path));
    const staged = changes.filter((c) => c.staged).flatMap(bothPaths);
    if (staged.length > 0) {
      await repository.revert(staged);
    }
    await repository.clean(changes.flatMap(bothPaths));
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
  async git(args: readonly string[], refresh = true): Promise<string> {
    const repository = this.requireRepository();
    try {
      return (await runGit(this.api!.git.path, repository.rootUri.fsPath, args)).stdout;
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
    this.repositoryListeners.forEach((d) => d.dispose());
    this.disposables.forEach((d) => d.dispose());
  }
}
