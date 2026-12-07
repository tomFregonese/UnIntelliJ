/**
 * Amend of an older commit (IntelliJ's Amend with a commit picked): the changes are committed, then
 * a rebase folds that commit into the picked one, with the new message. Pure: no `vscode` import.
 */
import type { AmendTarget } from './commitProtocol';

/** How many commits the Amend list offers. */
export const AMEND_TARGETS = 30;

/** `git log` format read by {@link parseAmendTargets}: fields split by \x1f, commits by \x1e. */
export const AMEND_LOG_FORMAT = '%H%x1f%h%x1f%P%x1f%ar%x1f%B%x1e';

/**
 * The commits of the current branch that can be amended, newest first: up to the first merge
 * commit, which a rebase cannot keep. `unpushed` are the hashes not on any remote.
 */
export function parseAmendTargets(log: string, unpushed: ReadonlySet<string>): AmendTarget[] {
  const targets: AmendTarget[] = [];
  for (const record of log.split('\x1e')) {
    const [hash, short, parents, date, message] = record.replace(/^\n/, '').split('\x1f');
    if (!hash || message === undefined) {
      continue;
    }
    if (parents.trim().split(/\s+/).length > 1) {
      break;
    }
    const text = message.replace(/\s+$/, '');
    targets.push({ hash, short, subject: text.split('\n')[0], message: text, date, pushed: !unpushed.has(hash) });
  }
  return targets;
}

/** The rebase todo: the target, the new commit folded into it with its message, then the commits after it. */
export function fixupTodo(target: string, fixup: string, later: readonly string[]): string {
  return [`pick ${target}`, `fixup -C ${fixup}`, ...later.map((c) => `pick ${c}`)].join('\n') + '\n';
}

/**
 * GIT_SEQUENCE_EDITOR replacing git's todo with ours. Git runs it with sh (Git for Windows too),
 * which takes forward slashes in Windows paths.
 */
export function sequenceEditor(todoPath: string): string {
  return `cp '${todoPath.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`;
}
