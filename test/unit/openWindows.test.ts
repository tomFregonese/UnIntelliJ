import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { registerWindow, updateWindows } from '../../src/project/openWindows';

describe('updateWindows', () => {
  const windows = [
    { uri: 'file:///a', label: 'a', pid: 1 },
    { uri: 'file:///b', label: 'b', pid: 2 },
    { uri: 'file:///c', label: 'c', pid: 3 },
  ];

  it('replaces the entry of the window and drops closed windows', () => {
    expect(updateWindows(windows, 2, { uri: 'file:///d', label: 'd' }, (pid) => pid !== 3)).toEqual([
      { uri: 'file:///a', label: 'a', pid: 1 },
      { uri: 'file:///d', label: 'd', pid: 2 },
    ]);
  });

  it('removes the entry of a window closing', () => {
    expect(updateWindows(windows, 1, undefined, () => true).map((w) => w.pid)).toEqual([2, 3]);
  });
});

describe('registerWindow', () => {
  it('is done when it returns, and removes the temporary files of closed windows', () => {
    const dir = mkdtempSync(join(tmpdir(), 'unintellij-windows-'));
    try {
      const file = join(dir, 'open-windows.json');
      writeFileSync(join(dir, 'open-windows.json.99999999.tmp'), '');
      writeFileSync(join(dir, `open-windows.json.${process.ppid}.tmp`), '');
      writeFileSync(join(dir, 'data-sources.json'), '[]');
      registerWindow({ uri: 'file:///a', label: 'a' }, file);
      expect(readdirSync(dir).sort()).toEqual(['data-sources.json', 'open-windows.json', `open-windows.json.${process.ppid}.tmp`]);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });
});
