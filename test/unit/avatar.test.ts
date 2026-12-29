import { describe, expect, it } from 'vitest';
import { initials, projectAvatar } from '../../src/project/avatar';

describe('project avatar', () => {
  it('takes the initials that IntelliJ takes', () => {
    const names = ['MyProject', 'my-project', 'John-Smith-Harris', 'shop_api', 'back office', 'demo', 'myProject', '2048-game', '.config', 'élan', '42'];
    expect(names.map(initials)).toEqual(['MP', 'MP', 'JH', 'SA', 'BO', 'D', 'MP', '2G', 'C', 'É', '']);
  });

  it('gives a project the same color each time, one of the nine', () => {
    const uris = Array.from({ length: 200 }, (_, i) => `file:///projects/demo-${i}`);
    const colors = uris.map((uri) => projectAvatar('demo', uri).color);
    expect(uris.map((uri) => projectAvatar('renamed', uri).color)).toEqual(colors);
    expect([...new Set(colors)].sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});
