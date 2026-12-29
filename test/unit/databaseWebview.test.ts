// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { FromDatabaseView, TreeRow } from '../../src/database/databaseProtocol';

const sent: FromDatabaseView[] = [];
(globalThis as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: (m: FromDatabaseView) => sent.push(m), getState: () => undefined, setState: () => undefined });
Element.prototype.scrollIntoView = () => undefined;

const row = (key: string, label: string, depth: number, extra: Partial<TreeRow> = {}): TreeRow => ({ key, depth, label, icon: 'table', expandable: false, expanded: false, section: 'table', ...extra });
const rows: TreeRow[] = [
  row('source:1', 'local', 0, { icon: 'database', expandable: true, expanded: true, section: 'source', drag: { source: '1' }, dropTarget: true, action: 'chooseDatabases' }),
  row('schema:public', 'public', 1, { icon: 'dataSchema', expandable: true, expanded: true, section: 'schema' }),
  row('table:person', 'person', 2, { expandable: true }),
  row('table:order', 'order_line', 2),
  row('table:product', 'product', 2),
];

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const deliver = async (data: unknown) => {
  window.dispatchEvent(new MessageEvent('message', { data }));
  await flush();
};
const rowEl = (key: string) => document.querySelector<HTMLElement>(`.row[data-key="${key}"]`)!;
const tree = () => document.querySelector<HTMLElement>('.tree')!;
const key = (k: string, init: KeyboardEventInit = {}) => tree().dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
const selected = () => document.querySelector('.row.selected')?.getAttribute('data-key');

describe('Database tool window webview', () => {
  beforeAll(async () => {
    document.body.innerHTML = '<div id="app"></div>';
    await import('../../src/webview/database');
    await deliver({ type: 'rows', rows });
  });

  it('shows the rows with their nesting and the menu context of each', () => {
    expect([...document.querySelectorAll('.row .label')].map((l) => l.textContent)).toEqual(['local', 'public', 'person', 'order_line', 'product']);
    expect(JSON.parse(rowEl('table:person').dataset.vscodeContext!)).toMatchObject({ webviewSection: 'table', key: 'table:person' });
  });

  it('takes the focus back after a refresh, but not from a menu that has the keyboard', async () => {
    const focused = vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    tree().focus();
    await deliver({ type: 'rows', rows });
    expect(document.activeElement).toBe(document.body);
    focused.mockReturnValue(true);
    window.dispatchEvent(new Event('focus'));
    expect(document.activeElement).toBe(tree());
    await deliver({ type: 'rows', rows });
    expect(document.activeElement).toBe(tree());
    focused.mockRestore();
  });

  it('selects a row on click without redrawing it, so a double-click opens the table', () => {
    const element = rowEl('table:person');
    element.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
    expect(selected()).toBe('table:person');
    expect(rowEl('table:person')).toBe(element);
    element.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(sent.at(-1)).toEqual({ type: 'open', key: 'table:person' });
  });

  it('does not redraw while the pointer moves (the mouse wheel stopped scrolling)', async () => {
    // VS Code always gives the body the classes of the theme.
    document.body.className = 'vscode-dark';
    await new Promise((resolve) => setTimeout(resolve, 20));
    const before = document.querySelector('.tree');
    window.dispatchEvent(new MouseEvent('mousemove'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.querySelector('.tree')).toBe(before);
  });

  it('toggles with the arrow and the keyboard', () => {
    rowEl('table:person').querySelector<HTMLElement>('.twisty')!.click();
    expect(sent.at(-1)).toEqual({ type: 'toggle', key: 'table:person' });
    key('ArrowLeft');
    expect(sent.at(-1)).toMatchObject({ type: 'select', key: 'schema:public' });
    key('ArrowLeft');
    expect(sent.at(-1)).toEqual({ type: 'toggle', key: 'schema:public' });
  });

  it('typing opens a search box with the typed text, selects the match and highlights it', () => {
    key('p');
    key('r');
    key('o');
    key('d');
    expect(document.querySelector('.search .query')!.textContent).toBe('prod');
    expect(selected()).toBe('table:product');
    expect(rowEl('table:product').querySelector('mark')!.textContent).toBe('prod');
  });

  it('Backspace edits the search, Escape removes the box', () => {
    key('Backspace');
    expect(document.querySelector('.search .query')!.textContent).toBe('pro');
    key('Escape');
    expect(document.querySelector('.search')).toBeNull();
    expect(selected()).toBe('table:product');
  });

  it('Enter on a table opens it', () => {
    key('Enter');
    expect(sent.at(-1)).toEqual({ type: 'open', key: 'table:product' });
  });

  it('says so when nothing matches', () => {
    key('z');
    key('z');
    expect(document.querySelector('.search')!.classList.contains('no-match')).toBe(true);
    key('Escape');
  });

  it('double-click expands or collapses a container, and never a table', () => {
    rowEl('schema:public').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(sent.at(-1)).toEqual({ type: 'toggle', key: 'schema:public' });
    rowEl('table:person').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(sent.at(-1)).toEqual({ type: 'open', key: 'table:person' });
  });

  it('indents each level (through the CSSOM: the CSP forbids style attributes)', () => {
    expect(rowEl('table:person').style.paddingLeft).toBe('32px');
    expect(rowEl('source:1').style.paddingLeft).toBe('4px');
  });

  it('the filter button of a data source asks for the choice of databases', () => {
    rowEl('source:1').querySelector<HTMLElement>('.row-action')!.click();
    expect(sent.at(-1)).toEqual({ type: 'action', key: 'source:1', action: 'chooseDatabases' });
  });

  it('dropping a data source on empty space sends it to the top', () => {
    const source = rowEl('source:1');
    source.dispatchEvent(new Event('dragstart', { bubbles: true }));
    tree().dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }));
    expect(sent.at(-1)).toEqual({ type: 'drop', items: [{ source: '1' }] });
  });
});
