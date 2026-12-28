// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FromSearchPage, SearchRow, ToSearchPage } from '../../src/search/searchProtocol';

const sent: FromSearchPage[] = [];
(globalThis as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: (m: FromSearchPage) => sent.push(m) });
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
  observe(): void {}
};
// jsdom has no layout: nothing to scroll.
Element.prototype.scrollIntoView = () => undefined;

const chrome = { tabs: [{ id: 'all', label: 'All' }, { id: 'text', label: 'Text' }], tab: 'all', includeNonProject: false, find: false, placeholder: 'Type to search' };
const file = (label: string, extra: Partial<SearchRow> = {}): SearchRow => ({ label, description: 'src/app', toSide: true, ...extra });
const ROWS: SearchRow[] = [{ label: 'Files', separator: true }, file('UserService.java'), file('UserServiceTest.java', { test: true }), { label: 'Actions', separator: true }, { label: '$(ellipsis) More' }];

const deliver = (data: ToSearchPage) => window.dispatchEvent(new MessageEvent('message', { data }));
const input = () => document.querySelector<HTMLInputElement>('.query')!;
const rows = () => [...document.querySelectorAll<HTMLElement>('.row')];
const selected = () => document.querySelector('.row.selected .name')?.textContent;
const press = (key: string, init: KeyboardEventInit = {}) => input().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
const type = (value: string) => {
  input().value = value;
  input().dispatchEvent(new Event('input'));
};

describe('Search Everywhere page', () => {
  beforeAll(async () => {
    document.body.innerHTML = '<div id="app"><input type="text" class="query"></div>';
    await import('../../src/webview/search');
  });

  beforeEach(() => {
    input().value = '';
    deliver({ type: 'open', value: 'user', typed: false, chrome });
    deliver({ type: 'rows', version: 7, rows: ROWS, active: 1 });
    sent.length = 0;
  });

  it('opens on the last text, selected, which a letter typed before replaces', () => {
    expect([input().value, input().selectionStart, input().selectionEnd]).toEqual(['user', 0, 4]);
    input().value = 'ord';
    deliver({ type: 'open', value: 'user', typed: false, chrome });
    expect(input().value).toBe('ord');
    expect(sent).toEqual([{ type: 'value', value: 'ord' }]);
  });

  it('goes on after the letters typed while it was loading', () => {
    input().value = 'er';
    deliver({ type: 'open', value: 'ord', typed: true, chrome });
    expect([input().value, input().selectionStart]).toEqual(['order', 5]);
    expect(sent).toEqual([{ type: 'value', value: 'order' }]);
  });

  it('puts test files on their own background and marks the letters found', () => {
    expect(rows().map((r) => r.classList.contains('test'))).toEqual([false, true, false]);
    expect(rows()[0].querySelector('mark')!.textContent).toBe('User');
    type('USTest');
    deliver({ type: 'rows', version: 8, rows: ROWS, active: 1 });
    expect([...rows()[1].querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['U', 'S', 'Test']);
  });

  it('moves over the titles of the sections, and round the ends', () => {
    press('ArrowDown');
    expect(selected()).toBe('UserServiceTest.java');
    expect(sent.at(-1)).toEqual({ type: 'active', version: 7, index: 2 });
    press('ArrowDown');
    expect(selected()).toBe('More');
    press('ArrowDown');
    expect(selected()).toBe('UserService.java');
    press('ArrowUp');
    expect(selected()).toBe('More');
  });

  it('opens with Enter or a click, beside with Shift+Enter or the button', () => {
    press('Enter');
    press('Enter', { shiftKey: true });
    rows()[1].click();
    rows()[1].querySelector<HTMLElement>('.side')!.click();
    expect(sent).toEqual([
      { type: 'accept', version: 7, index: 1, toSide: false },
      { type: 'accept', version: 7, index: 1, toSide: true },
      { type: 'accept', version: 7, index: 2, toSide: false },
      { type: 'accept', version: 7, index: 2, toSide: true },
    ]);
  });

  it('sends what is typed, the tabs and Escape', () => {
    type('order');
    press('Tab');
    press('Tab', { shiftKey: true });
    document.querySelectorAll<HTMLElement>('.tab')[1].click();
    press('Escape');
    expect(sent).toEqual([{ type: 'value', value: 'order' }, { type: 'cycle', delta: 1 }, { type: 'cycle', delta: -1 }, { type: 'tab', tab: 'text' }, { type: 'close' }]);
  });

  it('says that nothing was found only once the search is over', () => {
    deliver({ type: 'busy', busy: true });
    deliver({ type: 'rows', version: 9, rows: [], active: -1 });
    expect(document.querySelector('.empty')).toBeNull();
    deliver({ type: 'busy', busy: false });
    expect(document.querySelector('.empty')!.textContent).toBe('Nothing found');
  });
});
