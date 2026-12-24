// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import type { FromResultsWebview, ResultTab } from '../../src/database/resultsProtocol';

const sent: FromResultsWebview[] = [];
(globalThis as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: (m: FromResultsWebview) => sent.push(m) });

const column = (name: string, kind: 'text' | 'number' = 'text') => ({ name, type: 'text', castType: 'text', kind, tz: false, nullable: true, hasDefault: false, readOnly: false, key: false });
const tab: ResultTab = {
  id: 'r1',
  title: 'person',
  source: 'db',
  sql: '',
  columns: ['id', 'name'],
  rows: [
    ['1', 'Ada'],
    ['2', 'Alan'],
  ],
  rowCount: 2,
  truncated: false,
  command: 'SELECT',
  durationMs: 1,
  notices: [],
  running: false,
  table: { where: '', orderBy: '', page: 0, pageSize: 500 },
  edit: { columns: [column('id', 'number'), column('name')], version: 1, submitting: false },
};

Element.prototype.scrollIntoView = () => undefined;

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const deliver = async (model: unknown) => {
  window.dispatchEvent(new MessageEvent('message', { data: { type: 'model', model } }));
  await flush();
};
const cellAt = (r: number, c: number) => document.querySelector<HTMLElement>(`td[data-r="${r}"][data-c="${c}"]`)!;
const press = (el: Element, detail: number, init: MouseEventInit = {}) => el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail, ...init }));
const key = (target: EventTarget, k: string, init: KeyboardEventInit = {}) => target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));

describe('table editor webview', () => {
  beforeAll(async () => {
    document.body.innerHTML = '<div id="app"></div>';
    await import('../../src/webview/results');
    await deliver({ tabs: [tab], active: 'r1', single: true });
  });

  it('double-click on a cell opens its editor', async () => {
    press(cellAt(1, 1), 1);
    expect(document.querySelector('.cell-editor')).toBeNull();
    press(cellAt(1, 1), 2);
    const editor = document.querySelector<HTMLTextAreaElement>('.cell-editor')!;
    expect(editor.value).toBe('Alan');
    key(editor, 'Escape');
  });

  it('Ctrl+C copies the selected cell only', () => {
    press(cellAt(0, 1), 1);
    key(document.querySelector('.grid-wrap')!, 'c', { ctrlKey: true });
    expect(sent.at(-1)).toEqual({ type: 'copyText', text: 'Ada' });
  });

  it('Ctrl+C copies the selected rows tab-separated', () => {
    press(document.querySelector('td.num[data-row="0"]')!, 1);
    press(document.querySelector('td.num[data-row="1"]')!, 1, { shiftKey: true });
    key(document.querySelector('.grid-wrap')!, 'c', { ctrlKey: true });
    expect(sent.at(-1)).toEqual({ type: 'copyText', text: '1\tAda\n2\tAlan' });
  });

  it('a click on the arrow of a column header fills ORDER BY and reloads', () => {
    document.querySelectorAll<HTMLElement>('th .sort')[1].click();
    expect(sent.at(-1)).toMatchObject({ type: 'table', where: '', orderBy: 'name', page: 0 });
    expect(document.querySelectorAll<HTMLInputElement>('input.filter')[1].value).toBe('name');
  });

  it('Shift+click adds a column to the sort', () => {
    document.querySelectorAll<HTMLElement>('th .sort')[0].dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    expect(sent.at(-1)).toMatchObject({ type: 'table', orderBy: 'name, id' });
  });

  it('shows the sort the server applied on the header', async () => {
    await deliver({ tabs: [{ ...tab, table: { ...tab.table!, orderBy: 'name DESC' } }], active: 'r1', single: true });
    const arrows = [...document.querySelectorAll('th .sort')].map((a) => a.className);
    expect(arrows[0]).not.toContain(' on');
    expect(arrows[1]).toContain('icon-arrow-down');
    expect(arrows[1]).toContain(' on');
  });

  it('suggests columns while typing in WHERE, accepts with Enter, keeps Enter for apply otherwise', async () => {
    await deliver({ tabs: [tab], active: 'r1', single: true });
    const where = document.querySelectorAll<HTMLInputElement>('input.filter')[0];
    where.value = 'na';
    where.setSelectionRange(2, 2);
    where.dispatchEvent(new Event('input'));
    expect([...document.querySelectorAll('.completion .option')].map((o) => o.lastChild!.textContent)).toEqual(['name']);
    key(where, 'Enter');
    expect(where.value).toBe('name ');
    expect(document.querySelector('.completion')).toBeNull();
    key(where, 'Enter');
    expect(sent.at(-1)).toMatchObject({ type: 'table', where: 'name ' });
  });

  it('Escape closes the suggestions without leaving the box', () => {
    const where = document.querySelectorAll<HTMLInputElement>('input.filter')[0];
    where.value = 'i';
    where.setSelectionRange(1, 1);
    where.dispatchEvent(new Event('input'));
    expect(document.querySelector('.completion')).not.toBeNull();
    key(where, 'Escape');
    expect(document.querySelector('.completion')).toBeNull();
  });
});

describe('redraws', () => {
  it('keep the grid scrolled where it was when a row is clicked', async () => {
    await deliver({ tabs: [tab], active: 'r1', single: true });
    const wrap = document.querySelector<HTMLElement>('.grid-wrap')!;
    wrap.scrollTop = 40;
    press(cellAt(1, 0), 1);
    expect(document.querySelector<HTMLElement>('.grid-wrap')!.scrollTop).toBe(40);
  });
});

describe('after a reload', () => {
  it('the selected row stays selected when its position changes (ORDER BY)', async () => {
    await deliver({ tabs: [{ ...tab, edit: { ...tab.edit!, version: 5 } }], active: 'r1', single: true });
    press(cellAt(1, 1), 1);
    expect(document.querySelector('td.cursor')!.textContent).toBe('Alan');
    const reversed = { ...tab, rows: [...tab.rows].reverse(), edit: { ...tab.edit!, version: 6 } };
    await deliver({ tabs: [reversed], active: 'r1', single: true });
    expect(document.querySelector('td.cursor')!.textContent).toBe('Alan');
    expect(document.querySelector('td.cursor')!.getAttribute('data-r')).toBe('0');
  });
});

describe('results panel', () => {
  const script: ResultTab = { ...tab, id: 's1', title: 'wipe.sql', table: undefined, edit: undefined, error: 'no such table', notices: ['> select 1'], results: { titles: ['Output', 'select 1'], shown: 0 } };

  it('a middle click closes a tab, a right click does not', async () => {
    await deliver({ tabs: [script], active: 's1' });
    sent.length = 0;
    const strip = document.querySelector('.tabs .tab')!;
    strip.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 2 }));
    expect(sent).toEqual([]);
    strip.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: 1 }));
    expect(sent).toEqual([{ type: 'close', id: 's1' }]);
  });

  it('a script has one tab: its log and error, and the rows of each query on demand', async () => {
    await deliver({ tabs: [script], active: 's1' });
    expect(document.querySelector('.error')!.textContent).toBe('no such table');
    document.querySelectorAll<HTMLElement>('.results .tab')[1].click();
    expect(sent.at(-1)).toEqual({ type: 'result', id: 's1', index: 1 });
    await deliver({ tabs: [{ ...script, results: { titles: ['Output', 'select 1'], shown: 1 } }], active: 's1' });
    expect(document.querySelector('.error')).toBeNull();
    expect(document.querySelectorAll('.grid tbody tr')).toHaveLength(2);
  });
});
