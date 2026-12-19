import { describe, expect, it } from 'vitest';
import { analyze, hasFindings } from '../../src/vcs/commitAnalysis';

describe('code analysis before commit', () => {
  it('counts errors, warnings and unused code per file', () => {
    const found = analyze([
      { path: 'A.java', problems: [{ severity: 'error', unused: false }, { severity: 'warning', unused: false }] },
      { path: 'b.ts', problems: [{ severity: 'other', unused: true }, { severity: 'other', unused: false }] },
      { path: 'clean.ts', problems: [{ severity: 'other', unused: false }] },
    ]);
    expect(found).toEqual({ files: 2, errors: 1, warnings: 1, unused: 1 });
    expect(hasFindings(found)).toBe(true);
  });

  it('counts an unused import once, even when the language server makes it a warning', () => {
    expect(analyze([{ path: 'A.java', problems: [{ severity: 'warning', unused: true }] }])).toEqual({ files: 1, errors: 0, warnings: 0, unused: 1 });
  });

  it('finds nothing in clean files', () => {
    const found = analyze([{ path: 'a.ts', problems: [] }, { path: 'b.ts', problems: [{ severity: 'other', unused: false }] }]);
    expect(hasFindings(found)).toBe(false);
  });
});
