import { describe, expect, it } from 'vitest';
import { patchedFiles, patchFileName, patchText } from '../../src/vcs/patchLogic';

describe('patchText', () => {
  it('wants a patch', () => {
    expect(patchText('some text\n---\nother')).toBeUndefined();
    expect(patchText('diff --git a/a b/a\n')).toBe('diff --git a/a b/a\n');
    expect(patchText('Index: a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-a\n+b')).toBe('Index: a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-a\n+b\n');
  });

  it('undoes converted line ends, and only those', () => {
    expect(patchText('--- a/a\r\n+++ b/a\r\n-a\r\n+b\r\n')).toBe('--- a/a\n+++ b/a\n-a\n+b\n');
    expect(patchText('--- a/a\n+++ b/a\n-a\r\n+b\r\n')).toBe('--- a/a\n+++ b/a\n-a\r\n+b\r\n');
  });
});

it('patchedFiles reads names as they are', () => {
  expect(patchedFiles('1\t2\tsrc/é a.ts\0-\t-\tlogo.png\0')).toEqual(['src/é a.ts', 'logo.png']);
});

it('patchFileName makes a file name', () => {
  expect(patchFileName('Fix the total (again): a/b')).toBe('Fix_the_total_again_a_b.patch');
  expect(patchFileName('…')).toBe('changes.patch');
});
