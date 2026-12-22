import { describe, expect, it } from 'vitest';
import { scratchLanguages, scratchName } from '../../src/editor/scratchLogic';

describe('scratch files', () => {
  it('numbers the names, whatever their case', () => {
    expect(scratchName([], '.java')).toBe('scratch.java');
    expect(scratchName(['Scratch.java', 'scratch_1.java', 'scratch.ts'], '.java')).toBe('scratch_2.java');
  });

  it('lists the declared languages by name, once', () => {
    const languages = scratchLanguages([
      { id: 'typescript', aliases: ['TypeScript', 'ts'], extensions: ['.ts', '.cts'] },
      { id: 'java', aliases: ['Java'], extensions: ['.java'] },
      { id: 'java', aliases: ['Java again'], extensions: ['.jav'] },
      { id: 'html', extensions: ['.component.html'] },
      { id: 'internal', extensions: ['.x'] },
      { id: 'dockerfile', aliases: ['Docker'], extensions: ['.dockerfile'] },
    ]);
    expect(languages.map((l) => `${l.name} ${l.extension}`)).toEqual(['Docker .dockerfile', 'Java .java', 'Plain Text .txt', 'TypeScript .ts']);
  });
});
