import { describe, expect, it } from 'vitest';
import { angularTestCommand, angularTests } from '../../src/testing/angularTests';

const unitTest = (options?: object) => ({ architect: { test: { builder: '@angular/build:unit-test', options } } });
const karma = { architect: { test: { builder: '@angular-devkit/build-angular:karma' } } };
const json = (projects: object) => JSON.stringify({ version: 1, projects });
const ANGULAR_21 = new Set(['include', 'filter', 'outputFile', 'reporters']);

describe('Angular tests', () => {
  it('finds the runner of the project', () => {
    const one = (project: object) => angularTests(json({ app: { root: '', sourceRoot: 'src', ...project } }), 'src/app/a.spec.ts');
    expect(one(unitTest())).toEqual({ runner: 'vitest', root: '', sourceRoot: 'src' });
    expect(one(unitTest({ runner: 'karma' }))?.runner).toBe('karma');
    expect(one(karma)?.runner).toBe('karma');
    expect(one({ targets: unitTest().architect })?.runner).toBe('vitest');
  });

  it('leaves the others alone: Jest, Analog, no test target, unreadable file', () => {
    expect(angularTests(json({ app: { root: '', architect: { test: { builder: '@analogjs/vitest-angular:test' } } } }), 'src/a.spec.ts')).toBeUndefined();
    expect(angularTests(json({ app: { root: '' } }), 'src/a.spec.ts')).toBeUndefined();
    expect(angularTests('', 'src/a.spec.ts')).toBeUndefined();
  });

  it('names the project that holds the file when there are several', () => {
    const several = json({ shell: { root: '', sourceRoot: 'src', ...karma }, lib: { root: 'projects/lib', ...unitTest() }, 'lib-two': { root: './projects/lib-two/', ...unitTest() } });
    expect(angularTests(several, 'projects/lib-two/src/a.spec.ts')).toEqual({ runner: 'vitest', project: 'lib-two', root: 'projects/lib-two', sourceRoot: 'projects/lib-two/src' });
    expect(angularTests(several, 'src/a.spec.ts')).toMatchObject({ runner: 'karma', project: 'shell' });
  });

  const app = { runner: 'vitest', root: '', sourceRoot: 'src' } as const;
  it('runs files and tests by name, with a report', () => {
    expect(angularTestCommand(app, ['src/app/a.spec.ts'], [['App', 'adds %i']], ANGULAR_21, '/tmp/r.json')).toBe(
      'npx ng test --watch=false --include "src/app/a.spec.ts" --filter "^App( >)? adds .*" --reporters=default --reporters=json --output-file="/tmp/r.json"',
    );
  });

  it('gives Angular 20 and Karma only what they know', () => {
    expect(angularTestCommand(app, ['src/app/a.spec.ts'], [['App']], new Set(['include']), '/tmp/r.json')).toBe('npx ng test --watch=false --include "src/app/a.spec.ts"');
    expect(angularTestCommand({ ...app, runner: 'karma' }, ['src/app/a.spec.ts'], [['App']], ANGULAR_21, '/tmp/r.json')).toBe('npx ng test --watch=false --include "src/app/a.spec.ts"');
  });

  it('runs a folder, everything for the source root or above, and nothing of the other projects', () => {
    const command = (files: string[], tests: Parameters<typeof angularTestCommand>[0] = app) => angularTestCommand(tests, files, [], ANGULAR_21);
    expect(command(['src/app/cart/'])).toBe('npx ng test --watch=false --include "src/app/cart"');
    expect(command(['src/'])).toBe('npx ng test --watch=false');
    expect(command([])).toBe('npx ng test --watch=false');
    const lib = { ...app, project: 'lib', root: 'projects/lib', sourceRoot: 'projects/lib/src' };
    expect(command(['projects/lib/src/a.spec.ts', 'projects/other/src/b.spec.ts'], lib)).toBe('npx ng test "lib" --watch=false --include "projects/lib/src/a.spec.ts"');
    expect(command(['projects/'], lib)).toBe('npx ng test "lib" --watch=false');
  });
});
