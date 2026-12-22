import { describe, expect, it } from 'vitest';
import { candidatesGlob, counterparts, newTest, subject } from '../../src/navigation/testLogic';

const MAIN = '/p/src/main/java/com/acme/';
const TEST = '/p/src/test/java/com/acme/';

describe('subject', () => {
  it('names what a file is about', () => {
    expect(subject('/a/UserService.java')).toEqual({ name: 'UserService', isTest: false, family: 'jvm' });
    for (const name of ['UserServiceTest', 'UserServiceTests', 'UserServiceIT', 'UserServiceTestCase', 'TestUserService']) {
      expect(subject(`/a/${name}.java`), name).toEqual({ name: 'UserService', isTest: true, family: 'jvm' });
    }
    expect(subject('/a/Test.java')?.isTest).toBe(false);
    expect(subject('/a/user.service.spec.ts')).toEqual({ name: 'user.service', isTest: true, family: 'script' });
    expect(subject('/a/user.service.ts')).toEqual({ name: 'user.service', isTest: false, family: 'script' });
    expect(subject('/a/types.d.ts')).toBeUndefined();
    expect(subject('/a/style.css')).toBeUndefined();
  });
});

describe('counterparts', () => {
  const files = [`${MAIN}UserService.java`, `${MAIN}User.java`, `${TEST}UserServiceTest.java`, `${TEST}UserServiceSaveTest.java`, `${TEST}UserTest.java`, '/p/src/test/java/other/UserServiceIT.java', '/p/web/a/index.ts', '/p/web/a/index.spec.ts', '/p/web/b/index.ts', '/p/web/b/index.spec.ts', '/p/web/c/__tests__/menu.test.ts', '/p/web/c/menu.ts'];

  it('goes from a class to its tests, the closest first', () => {
    expect(counterparts(`${MAIN}UserService.java`, files)).toEqual([`${TEST}UserServiceTest.java`, '/p/src/test/java/other/UserServiceIT.java', `${TEST}UserServiceSaveTest.java`]);
  });

  it('goes back from a test to the class, the longest name first', () => {
    expect(counterparts(`${TEST}UserServiceTest.java`, files)[0]).toBe(`${MAIN}UserService.java`);
    expect(counterparts(`${TEST}UserServiceSaveTest.java`, files)).toEqual([`${MAIN}UserService.java`, `${MAIN}User.java`]);
  });

  it('stays in the folder when names repeat, and finds test folders', () => {
    expect(counterparts('/p/web/a/index.ts', files)).toEqual(['/p/web/a/index.spec.ts']);
    expect(counterparts('/p/web/c/menu.ts', files)).toEqual(['/p/web/c/__tests__/menu.test.ts']);
  });
});

describe('candidatesGlob', () => {
  it('covers every class a test may be about', () => {
    expect(candidatesGlob(subject('/a/UserServiceSaveTest.java')!)).toBe('**/{User,UserService,UserServiceSave}.{java,kt,groovy,scala}');
    expect(candidatesGlob(subject('/a/user.service.ts')!)).toBe('**/user.service.{spec,test}.{ts,tsx,js,jsx,mts,cts,mjs,cjs}');
  });
});

describe('newTest', () => {
  it('creates a JUnit test in the same package of the test sources', () => {
    const created = newTest(`${MAIN}UserService.java`, 'package com.acme;\nclass UserService {}', 'spec')!;
    expect(created.path).toBe(`${TEST}UserServiceTest.java`);
    expect(created.body).toMatch(/^package com\.acme;\n\nimport org\.junit\.jupiter\.api\.Test;\n\nclass UserServiceTest \{/);
  });

  it('creates a script test next to the module, not for a test', () => {
    expect(newTest('/a/user.tsx', '', 'test')?.path).toBe('/a/user.test.tsx');
    expect(newTest('/a/user.spec.ts', '', 'test')).toBeUndefined();
  });
});
