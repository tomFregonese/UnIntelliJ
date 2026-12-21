import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { applyParts, parseParts, partItems } from '../../src/vcs/partsLogic';

const dir = mkdtempSync(join(tmpdir(), 'unintellij-parts-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** The real git diff between two contents. */
function diff(before: string, after: string): string {
  writeFileSync(join(dir, 'before'), before, 'latin1');
  writeFileSync(join(dir, 'after'), after, 'latin1');
  try {
    return execFileSync('git', ['-c', 'core.autocrlf=false', 'diff', '--no-index', '--unified=0', '--no-color', 'before', 'after'], { cwd: dir, encoding: 'latin1' });
  } catch (error) {
    return (error as { stdout: string }).stdout; // exit code 1: they differ
  }
}

const BEFORE = 'one\ntwo\nthree\nfour\nfive\nsix\n';
const AFTER = 'zero\none\ntwo\nTHREE\nfour\nsix\nseven\n';

describe('parts of a file', () => {
  const parts = parseParts(diff(BEFORE, AFTER));

  it('reads insertions, replacements and deletions', () => {
    expect(partItems(parts).map(({ line, added, removed, text }) => ({ line, added, removed, text }))).toEqual([
      { line: 1, added: 1, removed: 0, text: 'zero' },
      { line: 4, added: 1, removed: 1, text: 'THREE' },
      { line: 6, added: 0, removed: 1, text: 'five' },
      { line: 7, added: 1, removed: 0, text: 'seven' },
    ]);
  });

  it('applies any choice of parts', () => {
    expect(applyParts(BEFORE, parts)).toBe(AFTER);
    expect(applyParts(BEFORE, [])).toBe(BEFORE);
    expect(applyParts(BEFORE, [parts[1]])).toBe('one\ntwo\nTHREE\nfour\nfive\nsix\n');
    expect(applyParts(BEFORE, [parts[3], parts[0]])).toBe('zero\none\ntwo\nthree\nfour\nfive\nsix\nseven\n');
  });

  it('gives back the exact file for every kind of end of file, line ending and encoding', () => {
    const contents = ['', 'a', 'a\n', 'a\nb', 'a\nb\n', 'x\na\nb\n\n', 'a\r\nb\r\n', 'a\r\nB\r\nc', '\xe9t\xe9\nb\n', '--- a\n+++ b\n@@ -1 +1 @@\n'];
    // Each one changed into the next, and back.
    contents.forEach((before, i) => {
      const after = contents[(i + 1) % contents.length];
      expect(applyParts(before, parseParts(diff(before, after)))).toBe(after);
      expect(applyParts(after, parseParts(diff(after, before)))).toBe(before);
    });
  }, 30_000);

  it('knows a part again after lines moved above it, and tells equal ones apart', () => {
    const moved = parseParts(diff(BEFORE, AFTER.replace('zero\n', 'zero\nand more\n')));
    expect(moved[1].key).toBe(parts[1].key);
    expect(moved[0].key).not.toBe(parts[0].key);
    const twice = parseParts(diff('a\nb\nc\n', 'a\nx\nb\nx\nc\n'));
    expect(new Set(twice.map((p) => p.key)).size).toBe(2);
  });

  it('has none for a binary file', () => {
    expect(parseParts('diff --git a/x b/x\nindex 1..2 100644\nBinary files a/x and b/x differ\n')).toEqual([]);
  });
});
