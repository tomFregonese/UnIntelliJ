// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FromUsagesPage, UsageRow, UsagesMessage } from '../../src/navigation/usagesProtocol';
import type { PageMessage } from '../../src/window/pageMessage';

const sent: (FromUsagesPage | PageMessage)[] = [];
(globalThis as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: (m: FromUsagesPage | PageMessage) => sent.push(m) });
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
  observe(): void {}
};
Element.prototype.scrollIntoView = () => undefined;

const row = (file: string, extra: Partial<UsageRow> = {}): UsageRow => ({ icon: 'data:,', segments: [{ text: 'return ', color: '#ff0000' }, { text: 'order.total();' }], match: [13, 18], file, line: '3', path: `src/${file}`, test: false, ...extra });
const message: UsagesMessage = {
  type: 'usages', id: 4, title: 'Usages of', symbol: 'total', scope: 'in Project Files', count: '2 usages', empty: 'Nothing matches', selected: 0,
  rows: [row('Cart.java'), row('CartTest.java', { test: true }), row('', { icon: '', segments: [{ text: 'Show 2 imports' }], match: undefined, line: '', path: '' })],
};
const rows = () => [...document.querySelectorAll<HTMLElement>('.row')].filter((r) => !r.hidden);
const press = (key: string, init: KeyboardEventInit = {}) => document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
const type = (value: string) => {
  const input = document.querySelector<HTMLInputElement>('.query')!;
  input.value = value;
  input.dispatchEvent(new Event('input'));
};

describe('Usages page', () => {
  beforeAll(async () => {
    document.body.innerHTML = '<div id="app"></div>';
    document.body.dataset.vscodeThemeId = 'Islands Dark';
    await import('../../src/webview/usages');
    expect(sent).toEqual([{ type: 'ready', theme: 'Islands Dark' }]);
  });

  beforeEach(() => {
    type('');
    window.dispatchEvent(new MessageEvent('message', { data: message }));
    sent.length = 0;
  });

  it('shows the code in its colors, the usage marked, test code apart', () => {
    expect(rows()[0].querySelector('.code')!.textContent).toBe('return order.total();');
    expect(rows()[0].querySelector('.match')!.textContent).toBe('total');
    expect(rows()[0].querySelector<HTMLElement>('.code span')!.style.color).toBe('rgb(255, 0, 0)');
    expect(rows().map((r) => r.classList.contains('test'))).toEqual([false, true, false]);
  });

  it('filters by code and file name, the first row left being the one opened', () => {
    type('carttest');
    expect(rows()).toHaveLength(1);
    press('Enter', { shiftKey: true });
    expect(sent).toEqual([{ type: 'open', id: 4, index: 1, toSide: true }]);
    type('nothing');
    expect(document.querySelector('.empty')!.textContent).toBe('Nothing matches');
    press('Enter');
    expect(sent).toHaveLength(1);
  });

  it('goes around with the arrows and closes with Escape', () => {
    press('ArrowUp');
    press('Enter');
    press('Escape');
    expect(sent).toEqual([{ type: 'open', id: 4, index: 2, toSide: false }, { type: 'close' }]);
  });
});
