/**
 * Readable git failures. The Git extension rejects with "Failed to execute git" and puts git's own
 * output in `stderr`: the reason is there (a hook that failed, no user name, a lock file…).
 * Pure: no `vscode` import.
 */

export interface GitFailure {
  /** The reason in one line, for the notification. */
  summary: string;
  /** The known reason, to explain what to do about it. */
  hint?: GitFailureHint;
  /** Everything known, for the log. */
  details: string;
}

interface ErrorFields {
  message?: unknown;
  stderr?: unknown;
  stdout?: unknown;
  gitErrorCode?: unknown;
  gitCommand?: unknown;
  gitArgs?: unknown;
  exitCode?: unknown;
}

export type GitFailureHint = 'identity' | 'hook' | 'lock' | 'signing' | 'longPath' | 'permission' | 'nothingToCommit';

const HINTS: readonly [RegExp, GitFailureHint][] = [
  [/please tell me who you are|unable to auto-detect email|empty ident name/i, 'identity'],
  [/husky|lint-staged|pre-commit|commit-msg|\bhook\b/i, 'hook'],
  [/index\.lock|another git process/i, 'lock'],
  [/gpg|signing failed|secret key/i, 'signing'],
  [/filename too long/i, 'longPath'],
  [/permission denied|could not open .* for writing|unable to create/i, 'permission'],
  [/nothing to commit|no changes added to commit/i, 'nothingToCommit'],
];

const NOISE = /^(?:hint:|\s*$)/;

/** The most telling line of git's output: an `error:` or `fatal:` line, else the last one. */
function reasonLine(output: string): string | undefined {
  const lines = output.split(/\r?\n/).map((l) => l.trim()).filter((l) => !NOISE.test(l));
  const marked = lines.find((l) => /^(?:fatal|error):/i.test(l));
  return (marked ?? lines.at(-1))?.replace(/^(?:fatal|error):\s*/i, '');
}

export function describeGitFailure(error: unknown): GitFailure {
  const fields: ErrorFields = typeof error === 'object' && error !== null ? (error as ErrorFields) : { message: error };
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  const message = text(fields.message) || String(error);
  const stderr = text(fields.stderr);
  const stdout = text(fields.stdout);
  const output = [stderr, stdout].filter(Boolean).join('\n');
  const summary = (output && reasonLine(output)) || message;
  const hint = HINTS.find(([pattern]) => pattern.test(output || message))?.[1];
  const command = Array.isArray(fields.gitArgs) ? `git ${fields.gitArgs.join(' ')}` : text(fields.gitCommand) && `git ${text(fields.gitCommand)}`;
  const details = [
    message,
    command && `Command: ${command}`,
    fields.exitCode !== undefined && `Exit code: ${String(fields.exitCode)}`,
    text(fields.gitErrorCode) && `Git error code: ${text(fields.gitErrorCode)}`,
    stderr && `stderr:\n${stderr}`,
    stdout && `stdout:\n${stdout}`,
  ]
    .filter(Boolean)
    .join('\n');
  return { summary: summary.length > 300 ? `${summary.slice(0, 300)}…` : summary, hint, details };
}

/**
 * A push the remote refused because it has commits the branch does not have. Not the other rejections
 * (protected branch, server hook, stale force push): updating the branch would not help.
 */
export function isPushBehind(error: unknown): boolean {
  return /\[rejected\].*\((?:fetch first|non-fast-forward)\)/.test(describeGitFailure(error).details);
}
