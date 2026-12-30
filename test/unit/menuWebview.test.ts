// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FromMenuPage, RowGroup, ToMenuPage } from '../../src/menu/menuProtocol';
import type { PageMessage } from '../../src/window/pageMessage';

const sent: (FromMenuPage | PageMessage)[] = [];
(globalThis as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: (m: FromMenuPage | PageMessage) => sent.push(m) });
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
  observe(): void {}
};
Element.prototype.scrollIntoView = () => undefined;

const branch = (label: string, detail?: string) => ({ label, detail, hasSubmenu: true });
const groups: RowGroup[] = [
  { rows: [{ label: 'Fetch' }, { label: 'Push…' }] },
  { label: 'Local', rows: [branch('main', 'origin/main'), branch('<b>odd</b>')] },
  { label: 'Remote', folded: true, rows: [branch('origin/main'), branch('origin/feature')] },
];
const actions: RowGroup[] = [{ rows: [{ label: 'Checkout' }, { label: 'Read only', inert: true }] }, { rows: [{ label: 'Delete' }] }];

const deliver = (data: ToMenuPage) => window.dispatchEvent(new MessageEvent('message', { data }));
const press = (...keys: string[]) => keys.forEach((key) => document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
const input = () => document.querySelector<HTMLInputElement>('.query')!;
const type = (text: string) => {
  input().value = text;
  input().dispatchEvent(new Event('input'));
};
const visible = (list = '.list') => [...document.querySelectorAll<HTMLElement>(`${list} .line`)].filter((e) => !e.closest('[hidden]')).map((e) => e.querySelector('.label')!.textContent);
const selected = (list = '.list') => document.querySelector(`${list} .selected .label`)?.textContent;
const line = (label: string) => [...document.querySelectorAll<HTMLElement>('.list .line')].find((e) => e.querySelector('.label')!.textContent === label)!;
const submenuShown = () => !document.querySelector<HTMLElement>('.submenu')!.hidden;

describe('Menu page', () => {
  beforeAll(async () => {
    document.body.innerHTML = '<div id="app"></div>';
    await import('../../src/webview/menu');
  });

  beforeEach(() => {
    type('');
    deliver({ type: 'menu', placeholder: 'Search', groups });
    sent.length = 0;
  });

  it('shows names as text, and keeps folded groups closed', () => {
    expect(visible()).toEqual(['Fetch', 'Push…', 'Local', 'main', '<b>odd</b>', 'Remote']);
  });

  it('searches labels and details, in folded groups too, and gives the menu back when cleared', () => {
    type('main');
    expect(visible()).toEqual(['Local', 'main', 'Remote', 'origin/main']);
    expect(selected()).toBe('main');
    expect(document.querySelector('.list .match')!.textContent).toBe('main');
    type('nowhere');
    expect(document.querySelector<HTMLElement>('.empty')!.hidden).toBe(false);
    type('');
    expect(visible()).toHaveLength(6);
    expect(document.querySelector('.match')).toBeNull();
  });

  it('runs a row with Enter or a click', () => {
    press('ArrowDown', 'Enter');
    line('Fetch').click();
    expect(sent).toEqual([{ type: 'run', row: 1 }, { type: 'run', row: 0 }]);
  });

  it('opens the submenu of a row, runs what is chosen in it, and leaves it with Escape before the menu', () => {
    press('ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter');
    expect(sent).toEqual([{ type: 'submenu', row: 2 }]);
    deliver({ type: 'submenu', row: 3, groups: actions });
    expect(submenuShown()).toBe(false);
    deliver({ type: 'submenu', row: 2, groups: actions });
    press('ArrowDown', 'Enter', 'ArrowDown', 'Enter');
    expect(sent.slice(1)).toEqual([{ type: 'run', row: 2, sub: 2 }]);
    press('Escape');
    expect(submenuShown()).toBe(false);
    press('Escape');
    expect(sent.at(-1)).toEqual({ type: 'close' });
  });

  it('opens the submenu with a right click, and closes it when typing', () => {
    line('<b>odd</b>').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 5, clientY: 5 }));
    expect(sent).toEqual([{ type: 'submenu', row: 3 }]);
    deliver({ type: 'submenu', row: 3, groups: actions });
    expect(submenuShown()).toBe(true);
    type('m');
    expect(submenuShown()).toBe(false);
  });

  it('folds and unfolds a group with the arrows or a click, and tells it', () => {
    press('ArrowUp', 'ArrowRight');
    expect(visible()).toContain('origin/feature');
    press('ArrowDown', 'ArrowLeft');
    expect([visible().includes('origin/feature'), selected()]).toEqual([false, 'Remote']);
    line('Local').click();
    expect(visible()).not.toContain('main');
    expect(sent).toEqual([
      { type: 'fold', label: 'Remote', folded: false },
      { type: 'fold', label: 'Remote', folded: true },
      { type: 'fold', label: 'Local', folded: true },
    ]);
  });

  describe('rows below a row', () => {
    const source = (label: string, open = false) => ({ label, detail: 'postgres@localhost', hasChildren: true, open, selected: open, inert: true });
    const schemas = ['audit', 'public', 'shop'].map((label) => ({ label, selected: label === 'public' }));

    beforeEach(() => {
      deliver({ type: 'menu', placeholder: 'Search', groups: [{ rows: [source('local', true), source('server')] }] });
    });

    it('asks for the rows of an open one, and goes down to the one to start from', () => {
      expect(sent).toEqual([{ type: 'children', row: 0 }]);
      expect(visible()).toEqual(['local', 'Loading…', 'server']);
      deliver({ type: 'children', row: 0, first: 2, rows: schemas });
      expect(visible()).toEqual(['local', 'audit', 'public', 'shop', 'server']);
      expect(selected()).toBe('public');
      press('Enter');
      expect(sent.at(-1)).toEqual({ type: 'run', row: 3 });
    });

    it('leaves the selection where the user has moved it meanwhile', () => {
      press('ArrowDown', 'ArrowDown');
      deliver({ type: 'children', row: 0, first: 2, rows: schemas });
      expect(selected()).toBe('server');
    });

    it('shows an error in place of the rows, as text, and asks again when opened again', () => {
      press('ArrowDown', 'ArrowDown', 'ArrowRight');
      deliver({ type: 'children', row: 1, first: 2, rows: [], error: '<b>refused</b>' });
      expect(visible()).toEqual(['local', 'Loading…', 'server', '<b>refused</b>']);
      line('<b>refused</b>').click();
      press('ArrowUp', 'ArrowLeft', 'ArrowRight');
      expect(sent).toEqual([{ type: 'children', row: 0 }, { type: 'children', row: 1 }, { type: 'children', row: 1 }]);
      deliver({ type: 'children', row: 0, first: 2, rows: schemas });
      expect(visible()).toEqual(['local', 'audit', 'public', 'shop', 'server', 'Loading…']);
    });

    it('closes with the arrows or a click on its arrow, and keeps its rows', () => {
      deliver({ type: 'children', row: 0, first: 2, rows: schemas });
      press('ArrowLeft', 'ArrowLeft');
      expect([selected(), ...visible()]).toEqual(['local', 'local', 'server']);
      line('local').querySelector<HTMLElement>('.twist')!.click();
      expect(visible()).toHaveLength(5);
      expect(sent).toHaveLength(1);
    });

    it('finds rows below, with the ones above them, and shows all those of a row opened meanwhile', () => {
      deliver({ type: 'children', row: 0, first: 2, rows: schemas });
      type('sho');
      expect([selected(), ...visible()]).toEqual(['shop', 'local', 'shop']);
      type('local');
      expect([selected(), ...visible()]).toEqual(['local', 'local', 'server']); // the detail of both
      press('ArrowRight');
      expect(visible()).toEqual(['local', 'audit', 'public', 'shop', 'server']);
      type('');
      expect(visible()).toHaveLength(5);
    });

    it('finds what is typed before the rows are there', () => {
      type('audit');
      expect(document.querySelector<HTMLElement>('.empty')!.hidden).toBe(false);
      deliver({ type: 'children', row: 0, first: 2, rows: schemas });
      expect([selected(), ...visible()]).toEqual(['audit', 'local', 'audit']);
    });
  });

  describe('check boxes', () => {
    const boxes = () => [...document.querySelectorAll<HTMLInputElement>('.list input')].map((box) => box.checked);

    beforeEach(() => deliver({ type: 'menu', placeholder: 'Search', groups: [{ rows: [{ label: 'app', checked: true, hasChildren: true, inert: false }, { label: 'demo', checked: false }] }] }));

    it('are asked to change with Space, Enter or a click, and show the answer', () => {
      expect(boxes()).toEqual([true, false]);
      press(' ', 'Enter');
      line('demo').click();
      expect(sent).toEqual([{ type: 'check', row: 0 }, { type: 'check', row: 0 }, { type: 'check', row: 1 }]);
      deliver({ type: 'checked', rows: [1] });
      expect(boxes()).toEqual([false, true]);
      expect(line('demo').getAttribute('aria-checked')).toBe('true');
    });

    it('leave Space to the search, once something is typed', () => {
      type('demo');
      press(' ');
      expect(sent).toEqual([]);
    });
  });

  describe('buttons of a row', () => {
    const remove = { icon: 'close', label: 'Remove', key: 'Delete' };
    const projects = (...names: string[]): RowGroup[] => [{ rows: [{ label: 'Open…' }] }, { label: 'Recent', rows: names.map((label) => ({ label, avatar: { text: '<i>', color: 3 }, buttons: [remove] })) }];

    beforeEach(() => deliver({ type: 'menu', placeholder: 'Search', groups: projects('shop-api', 'shop-web', 'demo') }));

    it('shows the avatar in place of the icon, as text', () => {
      expect(line('demo').querySelector('.avatar-3')!.textContent).toBe('<i>');
      expect(line('demo').querySelector('.icon:not(.button)')).toBeNull();
      expect(line('Open…').querySelectorAll('.icon')).toHaveLength(1); // its own: nothing to align without a detail
    });

    it('presses a button without running its row, and keeps the search and the place in the list', () => {
      type('shop');
      line('shop-web').querySelector<HTMLElement>('.button')!.click();
      expect(sent).toEqual([{ type: 'button', row: 2, button: 0 }]);
      deliver({ type: 'update', groups: projects('shop-api', 'demo') });
      expect(visible()).toEqual(['Recent', 'shop-api']);
      expect(selected()).toBe('shop-api');
    });

    it('selects the next row once one is removed', () => {
      press('ArrowDown', 'ArrowDown', 'Delete');
      expect(sent).toEqual([{ type: 'button', row: 1, button: 0 }]);
      deliver({ type: 'update', groups: projects('shop-web', 'demo') });
      expect(selected()).toBe('shop-web');
    });

    it('does nothing on rows that may be gone, until the answer', () => {
      press('ArrowDown', 'ArrowDown', 'Delete', 'Delete', 'Enter');
      line('demo').click();
      line('demo').querySelector<HTMLElement>('.button')!.click();
      expect(sent).toHaveLength(1);
      deliver({ type: 'update', groups: projects('shop-web', 'demo') });
      press('Enter');
      expect(sent.slice(1)).toEqual([{ type: 'run', row: 2 }]);
    });

    it('leaves the key to the field where it has text to delete, and to rows without buttons', () => {
      press('Delete');
      type('shop');
      input().setSelectionRange(0, 0);
      press('Delete');
      input().setSelectionRange(4, 4);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete', repeat: true }));
      expect(sent).toEqual([]);
    });

    it('leaves the place of a button only next to a detail', () => {
      const rows = [{ label: 'aligned', detail: '/projects/a' }, { label: 'whole' }, { label: 'shop', detail: '/projects/b', buttons: [remove] }];
      deliver({ type: 'menu', placeholder: 'Search', groups: [{ rows }] });
      expect(['aligned', 'whole'].map((label) => line(label).querySelectorAll('.icon').length)).toEqual([2, 1]);
    });
  });

  describe('rows with a menu of their own beside what they do', () => {
    const buttons = [{ icon: 'play', label: 'Run' }, { icon: 'debug-alt', label: 'Debug' }];
    const row = (label: string, more: object = {}) => ({ label, buttons, hasMore: true, keys: ['F4'], foundDetail: `npm ${label}`, ...more });
    const configurations: RowGroup[] = [
      { label: 'Recent', fixed: true, rows: [row('start', { selected: true })] },
      { label: 'All', count: 3, rows: [row('start', { section: 'npm', repeated: true }), row('test', { section: 'npm' }), row('Server', { section: 'launch' })] },
    ];
    const current = () => document.querySelector('.button.current')?.getAttribute('title');
    const detail = (label: string) => line(label).querySelector('.detail')!.textContent;

    beforeEach(() => deliver({ type: 'menu', placeholder: 'Search', groups: configurations }));

    it('starts from the row told, and goes through the buttons to the menu with the arrows', () => {
      expect(selected()).toBe('start');
      press('ArrowRight', 'ArrowRight');
      expect(current()).toBe('Debug');
      press('Enter');
      expect(sent).toEqual([{ type: 'button', row: 0, button: 1 }]);
      deliver({ type: 'menu', placeholder: 'Search', groups: configurations });
      press('ArrowRight', 'ArrowLeft');
      expect(current()).toBeUndefined();
      press('ArrowRight', 'ArrowRight', 'ArrowRight');
      expect(sent.slice(1)).toEqual([{ type: 'submenu', row: 0 }]);
    });

    it('opens the menu with its button or a right click, and runs the row with a click', () => {
      line('test').querySelector<HTMLElement>('.button:last-child')!.click();
      line('Server').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
      line('test').click();
      expect(sent).toEqual([{ type: 'submenu', row: 2 }, { type: 'submenu', row: 3 }, { type: 'run', row: 2 }]);
    });

    it('chooses in the menu with a key, without opening it', () => {
      press('F4', 'F4', 'F3');
      expect(sent).toEqual([{ type: 'key', row: 0, key: 'F4' }]);
    });

    it('shows details only while searching, and a row that is there twice only once', () => {
      expect(detail('test')).toBe('');
      type('npm');
      expect(visible()).toEqual(['start', 'All', 'test', 'Server']);
      expect(detail('test')).toBe('npm test');
      type('');
      expect(detail('test')).toBe('');
      expect(visible()).toHaveLength(5);
    });

    it('draws a line between sections, does not go to a caption, and folds by the title without its count', () => {
      const separated = [...document.querySelectorAll('.separated .label')].map((e) => e.textContent);
      expect(separated).toEqual(['Server']);
      press('ArrowUp');
      expect(selected()).toBe('Server');
      press('ArrowUp', 'ArrowUp', 'ArrowUp', 'Enter');
      expect(sent).toEqual([{ type: 'fold', label: 'All', folded: true }]);
    });

    it('follows the row that the new rows tell', () => {
      line('test').querySelector<HTMLElement>('.button:last-child')!.click();
      deliver({ type: 'submenu', row: 2, groups: [{ rows: [{ label: 'Pin' }] }] });
      press('Enter', 'Enter');
      expect(sent.slice(1)).toEqual([{ type: 'run', row: 2, sub: 0 }]);
      deliver({ type: 'update', groups: [{ label: 'Pinned', fixed: true, rows: [row('test', { selected: true })] }, ...configurations.slice(1)] });
      expect([submenuShown(), selected(), document.querySelector('.selected')!.closest('.group')!.firstChild!.textContent]).toEqual([false, 'test', 'Pinned']);
    });
  });
});
