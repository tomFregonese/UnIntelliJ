// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import type { FromTestsWebview, TestRow, TestRunModel, ToTestsWebview } from '../../src/testing/testsProtocol';

const sent: FromTestsWebview[] = [];
(globalThis as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: (m: FromTestsWebview) => sent.push(m), getState: () => undefined, setState: () => undefined });
Element.prototype.scrollIntoView = () => undefined;

const deliver = (data: ToTestsWebview) => window.dispatchEvent(new MessageEvent('message', { data }));
const rows = () => [...document.querySelectorAll<HTMLElement>('.row')];
const row = (name: string) => rows().find((r) => r.querySelector('.name')!.textContent === name)!;
const names = () => rows().map((r) => r.querySelector('.name')!.textContent);
const click = (el: Element, detail = 1) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));
const tool = (title: string) => document.querySelector<HTMLButtonElement>(`button[title="${title}"]`)!;
const text = () => document.querySelector('.text')!.textContent;

const test = (id: string, parent: string, state: TestRow['state'], ms?: number): TestRow => ({ id, label: id, parents: [{ id: parent, label: parent }], state, ms });
const show = (tests: TestRow[], more: Partial<TestRunModel> = {}) =>
  deliver({ type: 'run', run: { id: 1, name: 'Tests in web', running: false, stopped: false, notRun: false, autoTest: false, history: [{ id: 1, name: 'Tests in web', state: 'failed', time: '09:44' }, { id: 0, name: 'Before', state: 'passed', time: '09:30' }], tests, ...more } });
const ENDED = [test('adds', 'CartTest', 'passed', 6), test('later', 'CartTest', 'skipped'), test('fails', 'OrderTest', 'failed', 19)];

describe('Tests webview', () => {
  beforeAll(async () => {
    document.body.innerHTML = '<div id="app"></div>';
    await import('../../src/webview/tests');
  });

  it('shows the output and the progress of the run, then its first failure', () => {
    expect(sent[0]).toEqual({ type: 'ready' });
    show([test('adds', 'CartTest', 'passed', 6), test('later', 'CartTest', 'running'), test('fails', 'OrderTest', 'running')], { running: true });
    deliver({ type: 'output', id: 1, text: 'Running CartTest\n', all: false });
    deliver({ type: 'output', id: 0, text: 'of another run', all: false });
    expect(text()).toBe('Running CartTest');
    expect(document.querySelector('.summary')!.textContent).toBe('1 test passed1 of 3 tests');
    expect([tool('Rerun').disabled, tool('Stop').disabled]).toEqual([true, false]);
    show(ENDED, { selected: 'fails' });
    expect(names()).toEqual(['Test Results', 'CartTest', 'OrderTest', 'fails']);
    expect(row('fails').classList.contains('selected')).toBe(true);
    expect(sent.at(-1)).toEqual({ type: 'select', id: 'fails', tests: ['fails'] });
    expect(document.querySelector('.summary')!.textContent).toBe('1 test failed, 1 passed, 1 ignored3 tests total, 25 ms');
  });

  it('shows the error with folded frames, and follows its links', () => {
    const stack = 'java.lang.Error: no\n\tat com.acme.A.b(A.java:3)\n\tat java.base/java.util.List.of(List.java:1)\n\tat org.junit.X.y(X.java:2)';
    deliver({ type: 'detail', detail: { id: 'fails', text: stack, expected: '5', actual: '4' } });
    expect(document.querySelector('.expected')!.textContent).toBe('5');
    expect(document.querySelectorAll('.text a')).toHaveLength(1);
    click(document.querySelector('.text a')!);
    expect(sent.at(-1)).toEqual({ type: 'link', target: { file: 'com/acme/A.java', java: true, line: 2 }, test: 'fails' });
    const fold = document.querySelector('.fold')!;
    expect(fold.textContent).toBe('<2 internal lines>');
    click(fold);
    expect(text()).toContain('at org.junit.X.y(X.java:2)');
    expect(document.querySelectorAll('.text a')).toHaveLength(3);
    click(tool('Down the Stack Trace'));
    expect(sent.at(-1)).toMatchObject({ target: { file: 'java/util/List.java' } });
  });

  it('opens a test with a double click, a class only opens or closes', () => {
    click(row('fails'));
    click(row('fails'), 2);
    expect(sent.at(-1)).toEqual({ type: 'open', id: 'fails' });
    click(row('CartTest'));
    expect(sent.at(-1)).toEqual({ type: 'select', id: 'CartTest', tests: ['adds', 'later'] });
    click(row('CartTest'), 2);
    expect(names()).toEqual(['Test Results', 'CartTest', 'adds', 'later', 'OrderTest', 'fails']);
  });

  it('hides the tests that passed or were ignored, collapses, and goes to the next failure', () => {
    click(tool('Show Passed'));
    expect(names()).toEqual(['Test Results', 'CartTest', 'later', 'OrderTest', 'fails']);
    click(tool('Show Ignored'));
    expect(names()).toEqual(['Test Results', 'OrderTest', 'fails']);
    click(tool('Show Passed'));
    click(tool('Show Ignored'));
    click(tool('Collapse All'));
    expect(names()).toEqual(['Test Results', 'CartTest', 'OrderTest']);
    click(row('Test Results'));
    click(tool('Next Failed Test'));
    expect(document.querySelector('.selected .name')!.textContent).toBe('fails');
  });

  it('sorts, and shows an earlier run, from menus', () => {
    click(tool('Expand All'));
    click(tool('Sort By'));
    click(document.querySelectorAll('.menu .item')[2]);
    expect(names()).toEqual(['Test Results', 'OrderTest', 'fails', 'CartTest', 'adds', 'later']);
    click(tool('Test History'));
    click(document.querySelectorAll('.menu .item')[1]);
    expect(sent.at(-1)).toEqual({ type: 'show', id: 0 });
    expect(document.querySelector('.menu')).toBeNull();
  });

  it('runs the failures again, and every test at each save', () => {
    click(tool('Rerun Failed Tests'));
    expect(sent.at(-1)).toEqual({ type: 'rerunFailed' });
    click(tool('Toggle Auto-Test: runs again each time a file is saved'));
    expect(sent.at(-1)).toEqual({ type: 'autoTest', on: true });
  });

  it('shows the error of a build that fails before the tests', () => {
    show([test('adds', 'CartTest', 'running')], { id: 2, running: true });
    deliver({ type: 'output', id: 2, text: '[INFO] Building\n[ERROR] /p/A.java:[7,12] cannot find symbol\n', all: false });
    show([test('adds', 'CartTest', 'skipped')], { id: 2, notRun: true });
    expect(document.querySelector('.selected .name')!.textContent).toBe('Test Results');
    expect(document.querySelector('.selected .state')!.className).toBe('state failed');
    expect(document.querySelector('.counts')!.textContent).toBe('The tests did not run');
    expect(document.querySelector('.text .error a')!.textContent).toBe('/p/A.java:[7,12]');
    expect(tool('Rerun Failed Tests').disabled).toBe(true);
  });
});
