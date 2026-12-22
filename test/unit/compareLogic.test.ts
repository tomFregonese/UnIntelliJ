import { execFileSync } from 'node:child_process';
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FILE_LOG_FORMAT, parseFileLog, parseRefs } from '../../src/vcs/compareLogic';

describe('compare a file', () => {
  let dir: string;
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=A B', '-c', 'user.email=a@b', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'unintellij-compare-'));
    git('init', '-q', '-b', 'main');
    writeFileSync(join(dir, 'old name.txt'), 'one\ntwo\nthree\n');
    git('add', '.');
    git('commit', '-qm', 'first: é');
    renameSync(join(dir, 'old name.txt'), join(dir, 'new.txt'));
    git('add', '-A');
    git('commit', '-qm', 'rename');
    writeFileSync(join(dir, 'new.txt'), 'one\ntwo\nfour\n');
    git('commit', '-qam', 'change');
    git('tag', 'v1');
    git('branch', 'feat/x');
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('lists the revisions, with the name the file had in each', () => {
    const revisions = parseFileLog(git('log', '--follow', '--name-only', '-z', '--diff-filter=d', `--format=${FILE_LOG_FORMAT}`, '--', 'new.txt'));
    expect(revisions.map((r) => [r.subject, r.author, r.path])).toEqual([
      ['change', 'A B', 'new.txt'],
      ['rename', 'A B', 'new.txt'],
      ['first: é', 'A B', 'old name.txt'],
    ]);
    expect(git('show', `${revisions[2].hash}:${revisions[2].path}`)).toBe('one\ntwo\nthree\n');
  });

  it('lists branches, remote branches, then tags', () => {
    expect(parseRefs(git('for-each-ref', '--format=%(refname)')).map((r) => `${r.kind} ${r.name}`)).toEqual(['branch feat/x', 'branch main', 'tag v1']);
    expect(parseRefs('refs/tags/v1\nrefs/remotes/origin/HEAD\nrefs/remotes/origin/main\nrefs/stash\n').map((r) => r.name)).toEqual(['origin/main', 'v1']);
  });
});
