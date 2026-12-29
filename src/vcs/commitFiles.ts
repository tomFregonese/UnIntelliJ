import * as path from 'node:path';
import { fileIcons } from '../search/fileIconTheme';
import type { PaneDetails, PaneFile } from './commitPaneProtocol';
import { parseNameStatus } from './logLogic';

type Git = (args: readonly string[]) => Promise<string>;

/** The files that `git show` or `git diff` finds changed, with their icons. */
export async function changedFiles(git: Git, [command, ...args]: readonly string[]): Promise<PaneFile[]> {
  const output = await git(['-c', 'core.quotePath=false', command, '--name-status', '-M', ...args]);
  return parseNameStatus(output).map((file) => ({ ...file, icon: fileIcons(path.posix.basename(file.path)) }));
}

/** The files and the whole message of a commit. */
export async function commitDetails(git: Git, hash: string): Promise<PaneDetails> {
  const [files, message] = await Promise.all([changedFiles(git, ['show', '--format=', '--first-parent', hash]), git(['show', '--no-patch', '--format=%B', hash])]);
  return { type: 'details', hash, message: message.trim(), files };
}
