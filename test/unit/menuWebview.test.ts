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

  describe('buttons of a row', () => {
    const remove = { icon: 'close', label: 'Remove', key: 'Delete' };
    const projects = (...names: string[]): RowGroup[] => [{ rows: [{ label: 'Open…' }] }, { label: 'Recent', rows: names.map((label) => ({ label, avatar: { text: '<i>', color: 3 }, buttons: [remove] })) }];

    beforeEach(() => deliver({ type: 'menu', placeholder: 'Search', groups: projects('shop-api', 'shop-web', 'demo') }));

    it('shows the avatar in place of the icon, as text', () => {
      expect(line('demo').querySelector('.avatar-3')!.textContent).toBe('<i>');
      expect(line('demo').querySelector('.icon:not(.button)')).toBeNull();
      expect(line('Open…').querySelectorAll('.icon')).toHaveLength(2); // its own, and the place of a button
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

    it('goes to the buttons with the arrows, over an empty place, and presses with Enter the one reached', () => {
      const run = { icon: 'play', label: 'Run' };
      const rows = [
        { label: 'script', buttons: [run, null, remove] },
        { label: 'start', selected: true, buttons: [run, { icon: 'debug-alt', label: 'Debug' }, null] },
      ];
      deliver({ type: 'menu', placeholder: 'Search', groups: [{ label: 'npm', rows }] });
      expect(selected()).toBe('start');
      const current = () => document.querySelector('.button.current')?.getAttribute('title');
      press('ArrowRight', 'ArrowRight', 'ArrowRight');
      expect(current()).toBe('Debug');
      press('ArrowLeft', 'ArrowLeft');
      expect([current(), visible()]).toEqual([undefined, ['npm', 'script', 'start']]);
      press('ArrowRight', 'ArrowUp');
      expect(current()).toBeUndefined();
      press('ArrowRight', 'ArrowRight', 'Enter');
      expect(sent).toEqual([{ type: 'button', row: 0, button: 2 }]);
    });
  });
});
