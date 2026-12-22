import { describe, expect, it } from 'vitest';
import { parseTree } from '../../src/vcs/repositoryAtRevisionLogic';

describe('parseTree', () => {
  it('keeps the files, with any character in their name, and leaves submodules out', () => {
    const id = 'a'.repeat(40);
    const output = [`100644 blob ${id}\tREADME.md`, `100755 blob ${id}\tsrc/été à\tdeux.ts`, `160000 commit ${id}\tlibs/other`, `120000 blob ${id}\tlink`, ''].join('\0');
    expect(parseTree(output)).toEqual(['README.md', 'src/été à\tdeux.ts', 'link']);
  });

  it('an empty commit has no file', () => {
    expect(parseTree('')).toEqual([]);
  });
});
