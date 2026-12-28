import { describe, expect, it } from 'vitest';
import { duration, foldFrames, lineAfter, stackFrames, testTree } from '../../src/testing/testsLogic';
import type { TestRow } from '../../src/testing/testsProtocol';

const at = (line: number, character = 0) => ({ line, character });

describe('stack traces', () => {
  it('finds the files and lines of Java frames, with their package', () => {
    const text = 'org.opentest4j.AssertionFailedError: expected: <5> but was: <4>\n\tat com.acme.OrderTest.fails(OrderTest.java:15)\n\tat app//com.acme.Cart$Line.<init>(Cart.java:8)\n\tat java.base/java.util.ArrayList.forEach(ArrayList.java:1596)\n\tat Main.main(Main.java:3)\n\tat a.B.c(Native Method)';
    const frames = stackFrames(text);
    expect(frames.map(({ file, line }) => [file, line])).toEqual([
      ['com/acme/OrderTest.java', 14],
      ['com/acme/Cart.java', 7],
      ['java/util/ArrayList.java', 1595],
      ['Main.java', 2],
    ]);
    expect(text.slice(frames[0].start, frames[0].end)).toBe('OrderTest.java:15');
  });

  it('finds JavaScript frames, relative, absolute and on Windows', () => {
    const text = 'Error: no\n    at add (/home/me/src/cart.ts:3:7)\n    at src/cart.spec.ts:12:3\n    at file:///C:/dev/app/a.mjs:4:1\n    at run (C:\\dev\\app\\b.js:5:2)';
    expect(stackFrames(text).map(({ file, line }) => [file, line])).toEqual([
      ['/home/me/src/cart.ts', 2],
      ['src/cart.spec.ts', 11],
      ['C:/dev/app/a.mjs', 3],
      ['C:\\dev\\app\\b.js', 4],
    ]);
  });
});

describe('compilation errors of Maven', () => {
  it('gives the file and the line, on Windows too', () => {
    const text = '[ERROR] /home/me/my app/A.java:[7,12] cannot find symbol\n[ERROR] /C:/dev/app/B.java:[3,1] class expected';
    expect(stackFrames(text).map(({ file, line, java }) => [file, line, java])).toEqual([
      ['/home/me/my app/A.java', 6, false],
      ['C:/dev/app/B.java', 2, false],
    ]);
  });
});

describe('a failed line while the file is edited', () => {
  it('moves with the lines added or removed above', () => {
    expect(lineAfter(5, { start: at(2, 4), end: at(2, 4), text: '\nx\n' })).toBe(7);
    expect(lineAfter(5, { start: at(1), end: at(3), text: '' })).toBe(3);
    expect(lineAfter(5, { start: at(5), end: at(5), text: 'new\n' })).toBe(6);
    expect(lineAfter(5, { start: at(4), end: at(5), text: '' })).toBe(4);
  });

  it('stays when the edit is below, and is forgotten when the line changes', () => {
    expect(lineAfter(5, { start: at(6), end: at(6, 3), text: 'x' })).toBe(5);
    expect(lineAfter(5, { start: at(5, 2), end: at(5, 3), text: 'x' })).toBeUndefined();
    expect(lineAfter(5, { start: at(4, 3), end: at(5), text: '' })).toBeUndefined();
    expect(lineAfter(5, { start: at(3), end: at(7), text: '' })).toBeUndefined();
  });
});

describe('the tree of the tests', () => {
  const row = (id: string, state: TestRow['state'], ms?: number): TestRow => ({ id, label: id, state, ms, parents: [{ id: 'm', label: 'web' }, { id: id[0], label: id[0] }] });

  it('gives a block the worst state of its tests and their time', () => {
    const [module] = testTree([row('a1', 'passed', 10), row('a2', 'failed', 5), row('b1', 'passed'), row('c1', 'skipped')]);
    expect(module).toMatchObject({ label: 'web', state: 'failed', ms: 15 });
    expect(module.children.map((c) => [c.id, c.state, c.children.length])).toEqual([['a', 'failed', 2], ['b', 'passed', 1], ['c', 'skipped', 1]]);
  });

  it('hides the tests that passed or were ignored, and sorts', () => {
    const tests = [row('b1', 'passed', 5), row('a1', 'failed', 9), row('c1', 'skipped')];
    const blocks = (options: Parameters<typeof testTree>[1]) => testTree(tests, options)[0].children.map((c) => c.id);
    expect(blocks({ passed: false, skipped: true, sort: 'none' })).toEqual(['a', 'c']);
    expect(blocks({ passed: true, skipped: false, sort: 'name' })).toEqual(['a', 'b']);
    expect(blocks({ passed: true, skipped: true, sort: 'duration' })).toEqual(['a', 'b', 'c']);
  });

  it('writes durations', () => {
    expect([12.4, 10813, 3000, 125000].map(duration)).toEqual(['12 ms', '10 sec 813 ms', '3 sec', '2 min 5 sec']);
  });
});

describe('the frames of a stack trace', () => {
  it('folds those of the JDK and of the test runner', () => {
    const lines = ['java.lang.IllegalStateException: no', '\tat com.acme.A.b(A.java:3)', '\tat java.base/java.util.ArrayList.forEach(ArrayList.java:1)', '\tat org.junit.jupiter.engine.X.run(X.java:2)', 'Caused by: x', '\tat com.acme.javax.C.d(C.java:3)'];
    expect(foldFrames(lines).map((block) => [block.library, block.lines.length])).toEqual([[false, 2], [true, 2], [false, 2]]);
  });
});
