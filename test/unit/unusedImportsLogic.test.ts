import { describe, expect, it } from 'vitest';
import { importDeclarations, isUnusedImport, summarize } from '../../src/vcs/unusedImportsLogic';

const ts = [
  "import { readFile,",
  "  writeFile } from 'fs';",
  "import * as os from 'os';",
  "import 'side-effect';",
  '',
  'const unused = 3;',
].join('\n');

const at = (needle: string): number => ts.indexOf(needle);

describe('unused imports', () => {
  it('finds the import declarations of a TypeScript file, multi-line ones included', () => {
    const found = importDeclarations(ts).map(([start, end]) => ts.slice(start, end));
    expect(found).toEqual(["import { readFile,\n  writeFile } from 'fs'", "import * as os from 'os'", "import 'side-effect'"]);
  });

  it('tells an unused TypeScript import from an unused variable by where it is', () => {
    const imports = importDeclarations(ts);
    // 6133 is "declared but never read" for imports and variables alike.
    expect(isUnusedImport({ source: 'ts', code: '6133', offset: at('writeFile') }, imports)).toBe(true);
    expect(isUnusedImport({ source: 'ts', code: '6133', offset: at('os') }, imports)).toBe(true);
    expect(isUnusedImport({ source: 'ts', code: '6133', offset: at('unused') }, imports)).toBe(false);
  });

  it('does not take a TypeScript diagnostic for an import when the file text is not known', () => {
    expect(isUnusedImport({ source: 'ts', code: '6133' }, undefined)).toBe(false);
  });

  it('knows an unused Java import by its code, with no text needed', () => {
    expect(isUnusedImport({ source: 'Java', code: '268435844' }, undefined)).toBe(true);
    expect(isUnusedImport({ source: 'Java', code: '536870973' }, undefined)).toBe(false);
  });

  it('lists the files with unused imports in path order, with the total', () => {
    const { files, total } = summarize(
      new Map([
        ['/p/b.ts', 1],
        ['/p/clean.ts', 0],
        ['/p/A.java', 3],
      ]),
    );
    expect(files).toEqual([
      { path: '/p/A.java', count: 3 },
      { path: '/p/b.ts', count: 1 },
    ]);
    expect(total).toBe(4);
  });
});
