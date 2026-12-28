import { describe, expect, it } from 'vitest';
import { detectJsRunner, itemAtLine, javaRunnables, jsTestCommand, jsTests, mavenRunArgs, mavenTestArgs, packagePattern, packageScripts, relativeTarget } from '../../src/testing/discovery';

describe('gutter discovery', () => {
  it('finds package.json scripts with their lines', () => {
    const text = '{\n  "name": "x",\n  "scripts": {\n    "start": "ng serve",\n    "test": "ng test"\n  },\n  "config": { "start": 1 }\n}';
    expect(packageScripts(text)).toEqual([
      { name: 'start', line: 3 },
      { name: 'test', line: 4 },
    ]);
  });

  it('gives the display names of the Java tests', () => {
    const text = 'class ATest {\n  @Test\n  @DisplayName("adds \\"two\\" numbers")\n  void adds() {}\n  @Test\n  void other() {}\n}';
    expect(javaRunnables(text)!.tests).toEqual([{ name: 'adds', line: 3, display: 'adds "two" numbers' }, { name: 'other', line: 5 }]);
  });

  it('finds Java test methods, the class and main', () => {
    const text = [
      'package com.acme;',
      '',
      'import org.junit.jupiter.api.Test;',
      '',
      '/** class Fake in a comment */',
      'class UserServiceTest {',
      '  @Test',
      '  void findsUser() {',
      '    String s = "void fake() {";',
      '  }',
      '',
      '  @ParameterizedTest',
      '  @ValueSource(ints = {1})',
      '  public void checks(int i) {}',
      '',
      '  private void helper() {}',
      '  public static void main(String[] args) {}',
      '}',
    ].join('\n');
    const result = javaRunnables(text)!;
    expect(result.className).toBe('com.acme.UserServiceTest');
    expect(result.classLine).toBe(5);
    expect(result.tests).toEqual([
      { name: 'findsUser', line: 7 },
      { name: 'checks', line: 13 },
    ]);
    expect(result.mainLine).toBe(16);
  });

  it('marks @SpringBootApplication classes as runnable', () => {
    const result = javaRunnables('package a;\n@SpringBootApplication\npublic class App {\n}\n')!;
    expect(result.mainLine).toBe(2);
  });

  it('nests describe / it blocks', () => {
    const text = "describe('UserService', () => {\n  beforeEach(() => {});\n  it('finds a user', () => {\n    expect(1).toBe(1);\n  });\n  describe(\"errors\", () => {\n    it('throws', async () => {});\n  });\n});\ntest('top', () => {});\n";
    const tree = jsTests(text);
    expect(tree.map((n) => [n.label, n.line])).toEqual([
      ['UserService', 0],
      ['top', 9],
    ]);
    expect(tree[0].children.map((n) => n.id)).toEqual(['UserService finds a user', 'UserService errors']);
    expect(tree[0].children[1].children[0].path).toEqual(['UserService', 'errors', 'throws']);
  });

  it('builds runner commands', () => {
    expect(detectJsRunner({ devDependencies: { vitest: '1' } })).toBe('vitest');
    expect(detectJsRunner({ devDependencies: { karma: '6' } })).toBe('karma');
    expect(jsTestCommand('vitest', ['src/a.spec.ts'], [['A', 'b.c']])).toBe('npx vitest run "src/a.spec.ts" -t "^A( >)? b\\\\.c"');
    expect(jsTestCommand('jest', ['a.spec.ts', 'b.spec.ts'], [['A', 'adds %i'], ['B']], '/tmp/r.json')).toBe('npx jest "a.spec.ts" "b.spec.ts" -t "^(A( >)? adds .*|B)" --json --outputFile="/tmp/r.json"');
    expect(jsTestCommand('karma', ['src/a.spec.ts'], [['A']])).toBe('npx ng test --watch=false --include "src/a.spec.ts"');
    expect(mavenTestArgs([{ className: 'com.acme.T', nested: false, methods: ['m', 'n'] }, { className: 'com.acme.U', nested: true, methods: ['x'] }])).toEqual(['-B', 'test', '-Dtest=com.acme.T#m+n,com.acme.U#x,com.acme.U$*#x', '-Dsurefire.failIfNoSpecifiedTests=false']);
  });
});

describe('context run', () => {
  it('picks the item at or above the caret, else the first', () => {
    // class at 2, tests at 5 and 12
    expect(itemAtLine([2, 5, 12], 8)).toBe(1);
    expect(itemAtLine([2, 5, 12], 12)).toBe(2);
    expect(itemAtLine([2, 5, 12], 0)).toBe(0);
    expect(itemAtLine([], 3)).toBeUndefined();
  });
});

describe('tests of a folder', () => {
  const file = '/p/mod/src/test/java/com/acme/sub/DeepTest.java';
  it('gives Surefire the package of the folder', () => {
    expect(packagePattern('/p/mod/src/test/java/com/acme', file, 'com.acme.sub.DeepTest')).toBe('com/acme/**');
    expect(packagePattern('/p/mod/src/test/java', file, 'com.acme.sub.DeepTest')).toBe('**');
    expect(packagePattern('/p/mod', file, 'com.acme.sub.DeepTest')).toBe('**');
    expect(mavenTestArgs(['com/acme/**', 'org/**'])[2]).toBe('-Dtest=com/acme/**,org/**');
  });
  it('reads Windows paths', () => {
    expect(packagePattern('c:\\p\\src\\test\\java\\com', 'c:\\p\\src\\test\\java\\com\\T.java', 'com.T')).toBe('com/**');
    expect(relativeTarget('c:\\p', 'c:\\p\\src\\app')).toBe('src/app/');
  });
  it('gives none for a file elsewhere, a file given by itself, or a wrong package', () => {
    expect(packagePattern('/p/mod/src/test/java/com/ac', file, 'com.acme.sub.DeepTest')).toBeUndefined();
    expect(packagePattern(file, file, 'com.acme.sub.DeepTest')).toBeUndefined();
    expect(packagePattern('/p/mod', file, 'com.other.DeepTest')).toBeUndefined();
  });
  it('gives the JS runners a folder or a file of the project', () => {
    expect(relativeTarget('/p/front', '/p')).toBe('');
    expect(relativeTarget('/p/front', '/p/front')).toBe('');
    expect(relativeTarget('/p/front', '/p/front/src/app')).toBe('src/app/');
    expect(relativeTarget('/p/front', '/p/front/src/a.spec.ts')).toBe('src/a.spec.ts');
    expect(relativeTarget('/p/front', '/p/back')).toBeUndefined();
    expect(jsTestCommand('vitest', ['src/app/'])).toBe('npx vitest run "src/app/"');
    expect(jsTestCommand('karma', ['src/app/'])).toBe('npx ng test --watch=false --include "src/app"');
  });
});

describe('Maven arguments in a multi-module project', () => {
  const classes = [{ className: 'com.acme.ATest', nested: false }, { className: 'com.acme.BTest', nested: true }];

  it('runs in the project alone when it has no modules', () => {
    expect(mavenRunArgs(classes, ['com/acme/**'], undefined)).toEqual(mavenTestArgs(['com/acme/**']));
  });

  it('builds the modules the tested ones need, without their tests', () => {
    expect(mavenRunArgs(classes, ['com/acme/**'], { selectors: ['core', ''] })).toEqual([
      '-B', '-pl', 'core,.', '-am', 'test', '-Dtest=com.acme.ATest,com.acme.BTest,com.acme.BTest$*', '-Dsurefire.failIfNoSpecifiedTests=false', '-Dmaven.test.failure.ignore=true',
    ]);
  });

  it('names no module when every one is asked', () => {
    const args = mavenRunArgs(classes, ['**'], {});
    expect(args).not.toContain('-pl');
    expect(args).toContain('-Dtest=**');
  });

  it('shortens the names, then gives the package, so that the command fits on Windows', () => {
    const many = (count: number) => Array.from({ length: count }, (_, i) => ({ className: `com.acme.some.quite.long.package.name.Class${i}Test`, nested: false }));
    expect(mavenRunArgs(many(200), ['com/acme/**'], { selectors: ['core'] })[5]).toMatch(/^-Dtest=Class0Test,Class1Test,/);
    expect(mavenRunArgs(many(2000), ['com/acme/**'], { selectors: ['core'] })[5]).toBe('-Dtest=com/acme/**');
  });
});
