// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import type { FromTestsWebview, TestRow, ToTestsWebview } from '../../src/testing/testsProtocol';

const sent: FromTestsWebview[] = [];
(globalThis as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: (m: FromTestsWebview) => sent.push(m) });
Element.prototype.scrollIntoView = () => undefined;

const deliver = (data: ToTestsWebview) => window.dispatchEvent(new MessageEvent('message', { data }));
const rows = () => [...document.querySelectorAll<HTMLElement>('.row')];
const row = (name: string) => rows().find((r) => r.querySelector('.name')!.textContent === name)!;
const names = () => rows().map((r) => r.querySelector('.name')!.textContent);
const click = (el: Element, detail = 1) => el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail }));
const tool = (title: string) => document.querySelector<HTMLButtonElement>(`button[title="${title}"]`)!;

const test = (id: string, parent: string, state: TestRow['state']): TestRow => ({ id, label: id, parents: [{ id: parent, label: parent }], state });

describe('Tests webview', () => {
  beforeAll(async () => {
    document.body.innerHTML = '<div id="app"></div>';
    await import('../../src/webview/tests');
  });

  it('shows the run, then its first failure, with the classes that passed closed', () => {
    expect(sent[0]).toEqual({ type: 'ready' });
    deliver({ type: 'run', run: { running: true, tests: [test('adds', 'CartTest', 'running'), test('fails', 'OrderTest', 'running')] } });
    expect(tool('Rerun').disabled).toBe(true);
    expect(tool('Stop').disabled).toBe(false);
    deliver({ type: 'run', run: { running: false, selected: 'fails', tests: [test('adds', 'CartTest', 'passed'), test('fails', 'OrderTest', 'failed')] } });
    expect(names()).toEqual(['CartTest', 'OrderTest', 'fails']);
    expect(row('fails').classList.contains('selected')).toBe(true);
    expect(sent.at(-1)).toEqual({ type: 'select', id: 'fails' });
    expect(document.querySelector('.summary')!.textContent).toBe('1 failed1 passed');
  });

  it('shows the error with what was expected, and follows its links', () => {
    deliver({ type: 'detail', detail: { id: 'fails', message: 'no\n at A.java:3', expected: '5', actual: '4', links: [{ start: 7, end: 15 }] } });
    expect(document.querySelector('.expected')!.textContent).toBe('5');
    const link = document.querySelector('.message a')!;
    expect(link.textContent).toBe('A.java:3');
    expect(document.querySelector('.message')!.textContent).toBe('no\n at A.java:3');
    click(link);
    expect(sent.at(-1)).toEqual({ type: 'link', id: 'fails', index: 0 });
  });

  it('opens a test with a double click, a class only opens or closes', () => {
    click(row('fails'));
    click(row('fails'), 2);
    expect(sent.at(-1)).toEqual({ type: 'open', id: 'fails' });
    click(row('CartTest'));
    click(row('CartTest'), 2);
    expect(names()).toEqual(['CartTest', 'adds', 'OrderTest', 'fails']);
    expect(sent.at(-1)).toEqual({ type: 'open', id: 'fails' });
  });

  it('filters the failures and runs them again', () => {
    click(tool('Show only failures'));
    expect(names()).toEqual(['OrderTest', 'fails']);
    click(tool('Show only failures'));
    click(tool('Rerun Failed Tests'));
    expect(sent.at(-1)).toEqual({ type: 'rerunFailed' });
  });
});
