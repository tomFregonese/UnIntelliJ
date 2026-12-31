import { execFile } from 'node:child_process';
import { currentAction } from './gitAction';
import { changesSomething } from './gitOutputLogic';

export interface GitResult {
  stdout: string;
  stderr: string;
}

/**
 * Runs git for operations the Git extension API does not expose (rebase, branch rename,
 * force-with-lease, log graph…). Rejects with git's stderr on failure. What an action of the user changes is
 * shown live in the console, without time limit.
 */
export function runGit(gitPath: string, cwd: string, args: readonly string[], timeoutMs = 120_000, env: Record<string, string> = {}, input?: string): Promise<GitResult> {
  const action = changesSomething(args) ? currentAction() : undefined;
  if (action) {
    return action.run({ gitPath, cwd, args, env, input });
  }
  return new Promise((resolve, reject) => {
    const child = execFile(gitPath, args, { cwd, maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', ...env } }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr.trim() || error.message));
      } else {
        resolve({ stdout, stderr });
      }
    });
    if (input !== undefined) {
      child.stdin?.on('error', () => undefined); // git may exit without reading it all: its own error is the one to report
      child.stdin?.end(input);
    }
  });
}

/**
 * What git writes, as bytes: contents of files, in any encoding. `git merge-file` exits with the number of conflicts:
 * only from 128 on is its status a failure.
 */
export function readGit(gitPath: string, cwd: string, args: readonly string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(gitPath, args, { cwd, maxBuffer: 64 * 1024 * 1024, timeout: 120_000, env: { ...process.env, LC_ALL: 'C' }, encoding: 'buffer' }, (error, stdout, stderr) => {
      if (error && !(args[0] === 'merge-file' && typeof error.code === 'number' && error.code < 128)) {
        reject(new Error(stderr.toString().trim() || error.message));
      } else {
        resolve(stdout);
      }
    });
  });
}
