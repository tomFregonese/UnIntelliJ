import { describe, expect, it } from 'vitest';
import { applyRenames, isUnder, movedUri } from '../../src/search/historyLogic';

describe('history renames', () => {
  it('follows a renamed file', () => {
    expect(movedUri('file:///p/A.java', 'file:///p/A.java', 'file:///p/B.java')).toBe('file:///p/B.java');
    expect(movedUri('file:///p/AB.java', 'file:///p/A.java', 'file:///p/B.java')).toBeUndefined();
  });

  it('follows files of a renamed folder, not of a folder with a longer name', () => {
    expect(movedUri('file:///p/dto/A.java', 'file:///p/dto', 'file:///p/Dto')).toBe('file:///p/Dto/A.java');
    expect(movedUri('file:///p/dtos/A.java', 'file:///p/dto', 'file:///p/Dto')).toBeUndefined();
    expect(isUnder('file:///p/dto', 'file:///p/dto')).toBe(true);
  });

  it('chains successive renames and keeps one entry per file', () => {
    const files = [{ uri: 'file:///p/DocD.java', edited: true }, { uri: 'file:///p/DocDto.java', edited: false }];
    const renames = [
      { from: 'file:///p/DocD.java', to: 'file:///p/DocDt.java' },
      { from: 'file:///p/DocDt.java', to: 'file:///p/DocDto.java' },
    ];
    expect(applyRenames(files, renames, true)).toEqual([{ uri: 'file:///p/DocDto.java', edited: true }]);
  });
});
