import { describe, expect, it } from 'vitest';
import { compareEntries, displayPath, folderIcon, globToRegExp, groupPackages, isHiddenPath, pathSegments, rootKind, sameName, stemRange, validateFileName, oneAtATime, topLeftOpen, rowAfterCollapse } from '../../src/project/projectLogic';

describe('projectLogic', () => {
  it('recognizes Maven roots and excluded folders', () => {
    expect(rootKind('src/main/java', 'java')).toBe('source');
    expect(rootKind('src/test/java', 'java')).toBe('test');
    expect(rootKind('src/main/resources', 'resources')).toBe('resources');
    expect(rootKind('node_modules', 'node_modules')).toBe('excluded');
    expect(rootKind('src/app', 'app')).toBeUndefined();
    expect(folderIcon('test', false)).toBe('folder_testRoot');
    expect(folderIcon(undefined, true)).toBe('rootFolder');
  });

  it('sorts folders first, then names naturally', () => {
    const entries = [
      { name: 'b.ts', directory: false },
      { name: 'src', directory: true },
      { name: 'a10.ts', directory: false },
      { name: 'a2.ts', directory: false },
    ].sort(compareEntries);
    expect(entries.map((e) => e.name)).toEqual(['src', 'a2.ts', 'a10.ts', 'b.ts']);
  });

  it('groups Java files by package', () => {
    const packages = groupPackages(['com/acme/b/B.java', 'com/acme/A.java', 'Main.java']);
    expect([...packages.keys()]).toEqual(['', 'com.acme', 'com.acme.b']);
    expect(packages.get('com.acme')).toEqual(['com/acme/A.java']);
  });

  it('shows module paths like IntelliJ', () => {
    expect(displayPath('/Users/me/IdeaProjects/app', '/Users/me')).toBe('~/IdeaProjects/app');
    expect(displayPath('C:\\DEV\\app', 'C:\\Users\\me')).toBe('C:/DEV/app');
    expect(validateFileName('')).toBeDefined();
    expect(validateFileName('a/b.ts')).toBeUndefined();
    expect(validateFileName('../x')).toBeDefined();
  });
});

describe('Select Opened File', () => {
  it('finds the path from the project root, whatever the case of the drive letter on Windows', () => {
    expect(pathSegments('c:\\DEV_RC\\mce-full\\mce', 'C:\\DEV_RC\\mce-full\\mce\\mce-interface-ws\\src\\Main.java', true)).toEqual(['mce-interface-ws', 'src', 'Main.java']);
    expect(pathSegments('c:\\DEV_RC\\mce', 'C:\\DEV_RC\\mce\\a.java', false)).toBeUndefined();
    expect(pathSegments('/home/me/p', '/home/me/p/src/a.ts', false)).toEqual(['src', 'a.ts']);
    expect(pathSegments('/home/me/p', '/home/me/project/a.ts', false)).toBeUndefined();
    expect(pathSegments('/home/me/p', '/home/me/p', false)).toEqual([]);
    expect(sameName('Main.java', 'main.java', true)).toBe(true);
    expect(sameName('Main.java', 'main.java', false)).toBe(false);
  });
});

describe('hidden files (files.exclude)', () => {
  it('matches VS Code globs', () => {
    expect(isHiddenPath('.git', ['**/.git'])).toBe(true);
    expect(isHiddenPath('mod/.settings', ['**/.settings'])).toBe(true);
    expect(isHiddenPath('mod/.classpath', ['**/.classpath', '**/.project'])).toBe(true);
    expect(isHiddenPath('mod/target/classes/A.class', ['**/*.class'])).toBe(true);
    expect(isHiddenPath('mod/src/A.java', ['**/*.class'])).toBe(false);
    expect(isHiddenPath('node_modules', ['node_modules'])).toBe(true);
    expect(isHiddenPath('a/node_modules', ['node_modules'])).toBe(false);
    expect(isHiddenPath('mod/.apt_generated', ['**/.apt_generated{,_tests}'])).toBe(true);
    expect(isHiddenPath('mod/.apt_generated_tests', ['**/.apt_generated{,_tests}'])).toBe(true);
    expect(globToRegExp('**/Thumbs.db').test('x/Thumbs.db')).toBe(true);
  });
});

describe('one snapshot at a time', () => {
  it('runs again after a call that had nothing to do', async () => {
    let view = false;
    let sent = 0;
    const post = oneAtATime(async () => {
      if (view) {
        sent++;
      }
    });
    await post(); // a file changed before the view was ever shown
    view = true;
    await post();
    expect(sent).toBe(1);
  });

  it('shares one more run among the calls made while it runs', async () => {
    let runs = 0;
    const post = oneAtATime(async () => {
      runs++;
    });
    await Promise.all([post(), post(), post()]);
    expect(runs).toBe(2);
  });
});

describe('stemRange', () => {
  it('leaves the extension out, but not the whole name of a dot file', () => {
    expect(['Order.java', 'a.test.ts', '.gitignore', 'Makefile'].map((name) => name.slice(...stemRange(name)))).toEqual(['Order', 'a.test', '.gitignore', 'Makefile']);
  });
});

describe('Collapse All', () => {
  it('leaves a single top row as it is, and closes them all when there are several', () => {
    expect(topLeftOpen(['a'], new Set(['a', 'a/src']))).toBe('a');
    expect(topLeftOpen(['a'], new Set(['a/src']))).toBeUndefined();
    expect(topLeftOpen(['a', 'b'], new Set(['a', 'b']))).toBeUndefined();
  });

  it('moves the selection to the row still shown', () => {
    const path = ['a', 'a/src', 'a/src/main'];
    expect([1, 2, 3].map((length) => rowAfterCollapse(path.slice(0, length), 'a'))).toEqual(['a', 'a/src', 'a/src']);
    expect([1, 2, 3].map((length) => rowAfterCollapse(path.slice(0, length), undefined))).toEqual(['a', 'a', 'a']);
  });
});
