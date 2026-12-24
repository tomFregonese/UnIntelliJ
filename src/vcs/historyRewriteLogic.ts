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
