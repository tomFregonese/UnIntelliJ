import { describe, expect, it } from 'vitest';
import { describeGitFailure, isPushBehind } from '../../src/vcs/gitErrorLogic';

const gitError = (stderr: string) => Object.assign(new Error('Failed to execute git'), { stderr, exitCode: 1, gitErrorCode: 'UnknownError', gitArgs: ['commit', '--quiet', '-F', '-'] });

describe('git failures', () => {
  it('shows git\'s reason instead of "Failed to execute git"', () => {
    const failure = describeGitFailure(gitError('hint: something\nfatal: Unable to create \'C:/repo/.git/index.lock\': File exists.\n'));
    expect(failure.summary).toBe("Unable to create 'C:/repo/.git/index.lock': File exists.");
    expect(failure.hint).toBe('lock');
    expect(failure.details).toContain('Command: git commit --quiet -F -');
    expect(failure.details).toContain('Exit code: 1');
  });

  it('recognizes hooks and a missing identity', () => {
    expect(describeGitFailure(gitError('husky - pre-commit script failed (code 1)')).hint).toBe('hook');
    expect(describeGitFailure(gitError('*** Please tell me who you are.\n\nRun\n\n  git config --global user.email "you@example.com"')).hint).toBe('identity');
  });

  it('keeps the message of other errors', () => {
    expect(describeGitFailure(new Error('No Git repository in this workspace.'))).toMatchObject({ summary: 'No Git repository in this workspace.', hint: undefined });
    expect(describeGitFailure('boom').summary).toBe('boom');
  });

  it('tells a push that is behind from the other rejections', () => {
    const push = (reason: string) => isPushBehind(gitError(`To github.com:me/repo.git\n ! ${reason}\nerror: failed to push some refs\n`));
    expect(push('[rejected]        main -> main (fetch first)')).toBe(true);
    expect(push('[rejected]        main -> main (non-fast-forward)')).toBe(true);
    expect(push('[rejected]        main -> main (stale info)')).toBe(false);
    expect(push('[remote rejected] main -> main (protected branch hook declined)')).toBe(false);
  });
});
