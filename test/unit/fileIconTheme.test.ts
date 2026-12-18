import { describe, expect, it } from 'vitest';
import { fileIcons, folderIcons } from '../../src/search/fileIconTheme';

describe('file icons', () => {
  it('give an icon to names every object already has', () => {
    for (const name of ['constructor', 'toString', 'valueOf', 'hasOwnProperty', '__proto__']) {
      expect(fileIcons(name).dark).toMatch(/\.svg$/);
      expect(fileIcons(`a.${name}`).dark).toMatch(/\.svg$/);
      expect(folderIcons(name, false).dark).toMatch(/\.svg$/);
    }
  });
});
