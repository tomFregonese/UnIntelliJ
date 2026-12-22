import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import type { RowContext } from './commitProtocol';
import { runGit } from './gitCli';
import { showGitError } from './gitErrors';
import { parseNameStatus } from './logLogic';
import { patchedFiles, patchFileName, patchText } from './patchLogic';
import { VcsService } from './vcsService';

/** Settings of the user that would make a diff nobody can apply (other tools, colors, prefixes). */
const PLAIN_DIFF = ['--no-ext-diff', '--no-textconv', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', '--binary', '--full-index'];

/** IntelliJ's Create Patch, Copy as Patch to Clipboard, Apply Patch and Apply Patch from Clipboard. */
export class Patches implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[];

  constructor(
    private readonly vcs: VcsService,
    private readonly log: vscode.LogOutputChannel,
  ) {
    const paths = (ctx?: RowContext) => ctx?.paths ?? this.vcs.changes().filter((c) => c.status !== 'U').map((c) => c.path);
    const command = (id: string, run: (arg?: never) => Promise<unknown>) =>
      vscode.commands.registerCommand(id, async (arg?: never) => {
        try {
          if (this.vcs.repository) {
            await run(arg);
          } else {
            void vscode.window.showWarningMessage(t('No Git repository in this workspace.'));
          }
        } catch (error) {
          void showGitError(error, this.log);
        }
      });
    this.disposables = [
      command('unintellij.git.createPatch', (ctx?: RowContext) => this.save('changes', (file) => this.writeChanges(paths(ctx), file))),
      command('unintellij.git.copyPatch', (ctx?: RowContext) => this.copy((file) => this.writeChanges(paths(ctx), file))),
      command('unintellij.git.createCommitPatch', async (ctx?: { hash: string }) => {
        const subject = (await this.vcs.git(['show', '--no-patch', '--format=%s', ctx!.hash], false)).trim();
        await this.save(subject, (file) => this.writeCommit(ctx!.hash, file));
      }),
      command('unintellij.git.copyCommitPatch', (ctx?: { hash: string }) => this.copy((file) => this.writeCommit(ctx!.hash, file))),
      command('unintellij.git.applyPatch', () => this.applyFile()),
      command('unintellij.git.applyPatchFromClipboard', () => this.applyClipboard()),
    ];
  }

  // --- Creating ----------------------------------------------------------------------------------

  /**
   * Writes the changes of `files` since the last commit, staged or not, new files included. They
   * are added to an index of our own: the user's staging area is left alone. Git writes the file
   * itself, so sources in any encoding come out unchanged.
   */
  async writeChanges(files: readonly string[], target: string): Promise<void> {
    const git = this.vcs.gitApi!.git.path;
    const root = this.vcs.repository!.rootUri.fsPath;
    const wanted = new Set(files.map((f) => path.relative(root, f).split(path.sep).join('/')));
    // Both names of a renamed file, whichever is selected.
    for (const { path: to, oldPath: from } of parseNameStatus(await this.vcs.git(['-c', 'core.quotepath=off', 'diff', '--name-status', '-M', 'HEAD'], false))) {
      if (from && (wanted.has(from) || wanted.has(to))) {
        wanted.add(from).add(to);
      }
    }
    await inTemporaryFolder(async (dir) => {
      const env = { GIT_INDEX_FILE: path.join(dir, 'index') };
      const list = path.join(dir, 'paths');
      await writeFile(list, [...wanted].join('\0'));
      await runGit(git, root, ['read-tree', 'HEAD'], undefined, env);
      await runGit(git, root, ['--literal-pathspecs', 'add', '-A', '-f', `--pathspec-from-file=${list}`, '--pathspec-file-nul'], undefined, env);
      await runGit(git, root, ['diff', '--cached', '-M', ...PLAIN_DIFF, `--output=${target}`, 'HEAD'], undefined, env);
    });
  }

  /** Writes what a commit changed (a merge: compared with the branch it was made on). */
  async writeCommit(hash: string, target: string): Promise<void> {
    await this.vcs.git(['show', '-m', '--first-parent', '-M', ...PLAIN_DIFF, '--format=Subject: %s%n', `--output=${target}`, hash], false);
  }

  private async save(name: string, write: (file: string) => Promise<void>): Promise<void> {
    const folder = this.vcs.repository!.rootUri;
    const target = await vscode.window.showSaveDialog({ title: t('Create Patch'), defaultUri: vscode.Uri.joinPath(folder, patchFileName(name)), filters: { [t('Patch')]: ['patch', 'diff'] } });
    if (target) {
      await write(target.fsPath);
      vscode.window.setStatusBarMessage(t('Patch created: {0}', vscode.workspace.asRelativePath(target)), 4000);
    }
  }

  private async copy(write: (file: string) => Promise<void>): Promise<void> {
    await inTemporaryFolder(async (dir) => {
      const file = path.join(dir, 'patch');
      await write(file);
      await vscode.env.clipboard.writeText(await readFile(file, 'utf8'));
    });
    vscode.window.setStatusBarMessage(t('Patch copied to the clipboard'), 3000);
  }

  // --- Applying ----------------------------------------------------------------------------------

  private async applyFile(): Promise<void> {
    const picked = await vscode.window.showOpenDialog({ title: t('Apply Patch'), openLabel: t('Apply Patch'), filters: { [t('Patch')]: ['patch', 'diff', 'txt'] } });
    if (picked) {
      await this.confirmAndApply(picked[0].fsPath);
    }
  }

  private async applyClipboard(): Promise<void> {
    const patch = patchText(await vscode.env.clipboard.readText());
    if (!patch) {
      void vscode.window.showInformationMessage(t('The clipboard holds no patch.'));
      return;
    }
    await inTemporaryFolder(async (dir) => {
      const file = path.join(dir, 'clipboard.patch');
      await writeFile(file, patch);
      await this.confirmAndApply(file);
    });
  }

  private async confirmAndApply(patch: string): Promise<void> {
    const files = patchedFiles(await this.vcs.git(['apply', '--numstat', '-z', patch], false));
    const shown = files.length > 20 ? [...files.slice(0, 20), '…'] : files;
    const apply = t('Apply');
    if ((await vscode.window.showWarningMessage(t('Apply the patch to {0} files?', files.length), { modal: true, detail: shown.join('\n') }, apply)) === apply) {
      await vscode.workspace.saveAll(false);
      await this.apply(patch);
    }
  }

  /** Applies a patch to the local files; where they have changed since, merges it and leaves conflicts to resolve. */
  async apply(patch: string): Promise<void> {
    const conflicts = this.vcs.conflicts().length;
    try {
      await this.vcs.git(['apply', '--whitespace=nowarn', patch]);
    } catch (error) {
      // Needs the versions the patch was made on to be in the repository, and no other change in these files.
      await this.vcs.git(['apply', '--3way', '--whitespace=nowarn', patch]).catch(() => {
        if (this.vcs.conflicts().length <= conflicts) {
          throw error;
        }
      });
    }
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

async function inTemporaryFolder(run: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'unintellij-patch-'));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
