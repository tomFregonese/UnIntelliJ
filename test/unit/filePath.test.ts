import { posix, win32 } from 'node:path';
import { describe, expect, it } from 'vitest';
import { pathSteps } from '../../src/navigation/filePathLogic';

describe('File Path', () => {
  it('goes from the file up to the root', () => {
    expect(pathSteps('/home/me/a.ts', posix)).toEqual([
      { name: 'a.ts', path: '/home/me/a.ts' },
      { name: 'me', path: '/home/me' },
      { name: 'home', path: '/home' },
      { name: '/', path: '/' },
    ]);
  });

  it('knows Windows drives and network folders', () => {
    expect(pathSteps('c:\\dev\\A.java', win32).map((s) => s.name)).toEqual(['A.java', 'dev', 'c:\\']);
    expect(pathSteps('\\\\server\\share\\x\\a.txt', win32).map((s) => s.path)).toEqual(['\\\\server\\share\\x\\a.txt', '\\\\server\\share\\x', '\\\\server\\share\\']);
  });
});
