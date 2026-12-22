import { describe, expect, it } from 'vitest';
import { isRemoteName, parseRemotes, shownUrl } from '../../src/vcs/remotesLogic';

describe('Manage Remotes', () => {
  it('reads names with dots, push addresses and the first of several addresses', () => {
    const output = ['core.bare\nfalse', 'remote.up.stream.url\nhttps://b/x.git', 'remote.origin.url\ngit@a:x.git', 'remote.origin.url\ngit@c:x.git', 'remote.origin.fetch\n+refs/*', 'remote.origin.pushurl\ngit@d:x.git', 'remote.pushDefault\norigin', ''].join('\0');
    expect(parseRemotes(output)).toEqual([
      { name: 'origin', url: 'git@a:x.git', pushUrl: 'git@d:x.git' },
      { name: 'up.stream', url: 'https://b/x.git' },
    ]);
    expect(parseRemotes('')).toEqual([]);
  });

  it('hides a password written in the address', () => {
    expect(shownUrl('https://me:s3cret@host/x.git')).toBe('https://me:•••@host/x.git');
    expect(shownUrl('https://host:8443/x.git')).toBe('https://host:8443/x.git');
    expect(shownUrl('git@host:x.git')).toBe('git@host:x.git');
  });

  it('refuses names Git would not take', () => {
    expect(['origin', 'up.stream', 'a-b'].every(isRemoteName)).toBe(true);
    expect(['', 'a b', 'a/b', '-x', 'x.lock', 'a:b'].some(isRemoteName)).toBe(false);
  });
});
