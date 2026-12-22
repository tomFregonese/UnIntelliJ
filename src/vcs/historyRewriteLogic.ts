/** Rewriting commits of the current branch from the Git log (edit a message, squash). Pure. */

/**
 * The rebase todo that folds `commits` into the oldest of them, with the message of `messageCommit`, and
 * keeps the others in their order. `branch` lists the commits from the oldest folded one to HEAD, oldest first.
 */
export function squashTodo(branch: readonly string[], commits: readonly string[], messageCommit: string): string {
  const chosen = new Set(commits);
  const [first, ...folded] = branch.filter((c) => chosen.has(c));
  const others = branch.filter((c) => !chosen.has(c));
  return [`pick ${first}`, ...folded.map((c) => `fixup ${c}`), `fixup -C ${messageCommit}`, ...others.map((c) => `pick ${c}`)].join('\n') + '\n';
}

/** The message offered for a squash: the messages, oldest first, without repeating the same one. */
export function squashMessage(messages: readonly string[]): string {
  return [...new Set(messages.map((m) => m.trim()).filter(Boolean))].join('\n\n');
}

export type RebaseAction = 'pick' | 'reword' | 'squash' | 'fixup' | 'drop';

/** A commit of an interactive rebase. `message` is the whole message, edited with Reword. */
export interface RebaseEntry {
  hash: string;
  message: string;
  action: RebaseAction;
}

export const subjectOf = (message: string): string => message.trimStart().split('\n')[0];

/** The commits of an interactive rebase (oldest first), `fixup!` and `squash!` ones put after their target, as `git rebase --autosquash`. */
export function rebaseEntries(commits: readonly { hash: string; message: string }[]): RebaseEntry[] {
  const entries: RebaseEntry[] = [];
  for (const { hash, message } of commits) {
    const [, action, target] = /^(fixup|squash)! (.+)/.exec(subjectOf(message)) ?? [];
    // A fixup of a fixup goes to the same commit.
    const wanted = target?.replace(/^((fixup|squash)! )+/, '');
    const at = wanted ? entries.findIndex((e) => subjectOf(e.message) === wanted || (/^[0-9a-f]{7,}$/.test(wanted) && e.hash.startsWith(wanted))) : -1;
    if (at < 0) {
      entries.push({ hash, message, action: 'pick' });
      continue;
    }
    let end = at + 1;
    while (entries[end] && isFolded(entries[end])) {
      end++;
    }
    entries.splice(end, 0, { hash, message, action: action as RebaseAction });
  }
  return entries;
}

export const isFolded = ({ action }: RebaseEntry): boolean => action === 'squash' || action === 'fixup';

/** Why the rebase cannot start, or undefined. */
export function rebaseProblem(entries: readonly RebaseEntry[]): 'nothing kept' | 'nothing to fold into' | 'empty message' | undefined {
  const kept = entries.filter((e) => e.action !== 'drop');
  if (kept.length === 0) {
    return 'nothing kept';
  }
  if (isFolded(kept[0])) {
    return 'nothing to fold into';
  }
  return kept.some((e) => e.action === 'reword' && !e.message.trim()) ? 'empty message' : undefined;
}

/** The commits the branch will have, oldest first: each with those folded into it, and its message when it changes. */
export function rebaseGroups(entries: readonly RebaseEntry[]): { hashes: string[]; message?: string }[] {
  const groups: { base: RebaseEntry; folded: RebaseEntry[] }[] = [];
  for (const entry of entries.filter((e) => e.action !== 'drop')) {
    if (isFolded(entry)) {
      groups.at(-1)!.folded.push(entry);
    } else {
      groups.push({ base: entry, folded: [] });
    }
  }
  return groups.map(({ base, folded }) => {
    const squashed = folded.filter((e) => e.action === 'squash').map((e) => e.message.replace(/^squash! .*\n?/, ''));
    const message = base.action === 'reword' || squashed.some((m) => m.trim()) ? squashMessage([base.message, ...squashed]) : undefined;
    return { hashes: [base.hash, ...folded.map((e) => e.hash)], ...(message !== undefined && { message }) };
  });
}

/** The todo of an interactive rebase; `messageCommits` bring the message of each group that has one. */
export function rebaseTodo(entries: readonly RebaseEntry[], messageCommits: readonly (string | undefined)[]): string {
  const lines = rebaseGroups(entries).flatMap(({ hashes: [base, ...folded] }, i) => [`pick ${base}`, ...folded.map((h) => `fixup ${h}`), ...(messageCommits[i] ? [`fixup -C ${messageCommits[i]}`] : [])]);
  // Said explicitly: git may be set to refuse commits missing from the list.
  return [...lines, ...entries.filter((e) => e.action === 'drop').map((e) => `drop ${e.hash}`)].join('\n') + '\n';
}
