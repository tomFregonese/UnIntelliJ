// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DialogContent, FromDialogPage, ToDialogPage } from '../../src/dialog/dialogProtocol';
import type { PageMessage } from '../../src/window/pageMessage';

const sent: (FromDialogPage | PageMessage)[] = [];
(globalThis as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: (m: FromDialogPage | PageMessage) => sent.push(m) });

const rename: DialogContent = {
  fields: [
    { type: 'text', name: 'text', label: 'New name', value: 'Order.java', selection: [0, 5] },
    { type: 'checkbox', name: 'checked', label: 'Checkout', value: true },
  ],
  buttons: ['Rename'],
};
const confirm: DialogContent = {
  message: { icon: 'question', text: 'Reset <b>main</b>?' },
  fields: [
    {
      type: 'radio',
      name: 'mode',
      value: 'mixed',
      choices: [
        { value: 'soft', label: 'Soft', detail: 'Files stay' },
        { value: 'mixed', label: 'Mixed' },
      ],
    },
  ],
  buttons: ['Reset', 'Look'],
};

let forget: (() => void)[] = [];
const deliver = (data: ToDialogPage) => window.dispatchEvent(new MessageEvent('message', { data }));
const press = (key: string, options: KeyboardEventInit = {}) => (document.activeElement ?? document).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...options }));
const input = () => document.querySelector<HTMLInputElement>('input[type="text"]')!;
const errorText = () => document.querySelector('.error')!.textContent;
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label)!;

/** Each test has a page of its own: the listeners of the one before are removed. */
async function open(withField: boolean): Promise<void> {
  forget.splice(0).forEach((remove) => remove());
  document.body.innerHTML = `<div id="app">${withField ? '<div class="body"><div class="field"><input type="text"></div></div>' : ''}</div>`;
  sent.length = 0;
  vi.resetModules();
  const targets = [window, document].map((target) => vi.spyOn(target, 'addEventListener'));
  await import('../../src/webview/dialog');
  forget = targets.flatMap((spy, i) => spy.mock.calls.map(([type, listener]) => () => [window, document][i].removeEventListener(type, listener as EventListener)));
  targets.forEach((spy) => spy.mockRestore());
}

describe('Dialog page', () => {
  it('has a list of check boxes, with an error of its own that goes with the next change', async () => {
    await open(true);
    const items = [{ name: 'a', label: 'local', detail: '<i>dev</i>', value: false }, { name: 'b', label: 'server', value: true }];
    deliver({ type: 'dialog', fields: [{ type: 'text', name: 'name', label: 'Name', value: '' }, { type: 'checklist', name: 'sources', label: 'Data sources', items }], buttons: ['Create'] });
    const boxes = [...document.querySelectorAll<HTMLInputElement>('.checklist input')];
    const error = document.querySelector('.checklist + .error')!;
    expect(document.querySelector('.checklist .detail')!.textContent).toBe('<i>dev</i>');
    boxes[1].click();
    button('Create').click();
    expect(sent.at(-1)).toEqual({ type: 'submit', button: 0, values: { name: '', a: false, b: false } });
    deliver({ type: 'error', name: 'sources', error: 'Check one' });
    expect(error.textContent).toBe('Check one');
    boxes[0].click();
    expect(error.textContent).toBe('');
  });

  describe('with a text field', () => {
    beforeEach(() => open(true));

    it('has the focus at once, and selects the name without its extension', () => {
      expect(document.activeElement).toBe(input());
      deliver({ type: 'dialog', ...rename });
      expect(document.activeElement).toBe(input());
      expect([input().value, input().selectionStart, input().selectionEnd]).toEqual(['Order.java', 0, 5]);
      expect(document.querySelectorAll('input[type="text"]')).toHaveLength(1);
    });

    it('keeps the letters typed before the dialog came, in place of the selection', () => {
      input().value = 'Cart';
      deliver({ type: 'dialog', ...rename });
      expect([input().value, input().selectionStart]).toEqual(['Cart.java', 4]);
      expect(sent.at(-1)).toEqual({ type: 'change', name: 'text', value: 'Cart.java' });
    });

    it('waits for the dialog when Enter comes before it', () => {
      input().value = 'Cart';
      press('Enter');
      expect(sent.some((m) => m.type === 'submit')).toBe(false);
      deliver({ type: 'dialog', ...rename });
      expect(sent.at(-1)).toEqual({ type: 'submit', button: 0, values: { text: 'Cart.java', checked: true } });
    });

    it('shows an error as text under the field, until it is valid again', () => {
      deliver({ type: 'dialog', ...rename });
      deliver({ type: 'error', name: 'text', error: '<b>bad</b>' });
      expect(errorText()).toBe('<b>bad</b>');
      expect(input().closest('.invalid')).not.toBeNull();
      deliver({ type: 'error', name: 'text' });
      expect(errorText()).toBe('');
      expect(input().closest('.invalid')).toBeNull();
    });

    it('sends every value with Enter, and closes with Escape', () => {
      deliver({ type: 'dialog', ...rename });
      document.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
      press('Enter');
      expect(sent.at(-1)).toEqual({ type: 'submit', button: 0, values: { text: 'Order.java', checked: false } });
      press('Escape');
      expect(sent.at(-1)).toEqual({ type: 'close' });
    });

    it('leaves Enter to a focused button, and keeps Tab inside', () => {
      deliver({ type: 'dialog', ...rename });
      sent.length = 0;
      button('Cancel').focus();
      press('Enter');
      expect(sent).toEqual([]);
      button('Rename').focus();
      press('Tab');
      expect(document.activeElement).toBe(input());
      press('Tab', { shiftKey: true });
      expect(document.activeElement).toBe(button('Rename'));
    });
  });

  it('shows a message as text, choices and several buttons', async () => {
    await open(false);
    deliver({ type: 'dialog', ...confirm });
    expect(document.querySelector('.message .text')!.textContent).toBe('Reset <b>main</b>?');
    expect((document.activeElement as HTMLInputElement).value).toBe('mixed');
    document.querySelector<HTMLInputElement>('input[value="soft"]')!.click();
    button('Look').click();
    expect(sent.at(-1)).toEqual({ type: 'submit', button: 1, values: { mode: 'soft' } });
  });

  describe('with a text field for one of the choices', () => {
    const radio = (value: string) => document.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)!;
    beforeEach(async () => {
      await open(false);
      const choices = [{ value: 'default', label: 'Changes' }, { value: '', label: 'New changelist', text: 'name' }];
      deliver({ type: 'dialog', fields: [{ type: 'radio', name: 'id', value: 'default', choices }], buttons: ['Move'] });
    });

    it('chooses it once something is typed there, not when Tab goes through', () => {
      expect(document.activeElement).toBe(radio('default'));
      input().focus();
      expect(radio('default').checked).toBe(true);
      input().value = 'Feature';
      input().dispatchEvent(new Event('input'));
      expect(radio('').checked).toBe(true);
      press('Enter');
      expect(sent.at(-1)).toEqual({ type: 'submit', button: 0, values: { id: '', name: 'Feature' } });
    });

    it('forgets its error when another one is chosen', () => {
      radio('').click();
      deliver({ type: 'error', name: 'name', error: 'Name is required' });
      expect(errorText()).toBe('Name is required');
      radio('default').click();
      expect(errorText()).toBe('');
      expect(document.querySelector('.invalid')).toBeNull();
    });
  });

  describe('that only asks', () => {
    const question = { message: { icon: 'warning' as const, text: 'Force push?', detail: 'Commits will be lost.' }, fields: [], buttons: ['Force Push'] };
    beforeEach(() => open(false));

    it('gives the focus to the action', () => {
      deliver({ type: 'dialog', ...question });
      expect(document.activeElement).toBe(button('Force Push'));
      expect(document.querySelector('.sign.warning')).not.toBeNull();
    });

    it('cancels with Enter when the loss is for good, wherever the focus is', () => {
      deliver({ type: 'dialog', ...question, cancelByDefault: true });
      expect(document.activeElement).toBe(button('Cancel'));
      (document.activeElement as HTMLElement).blur();
      press('Enter');
      expect(sent.at(-1)).toEqual({ type: 'close' });
      button('Force Push').click();
      expect(sent.at(-1)).toEqual({ type: 'submit', button: 0, values: {} });
    });

    it('ignores Enter pressed before the question shows, or still held', () => {
      press('Enter');
      deliver({ type: 'dialog', ...question });
      const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, bubbles: true, cancelable: true });
      button('Force Push').dispatchEvent(held);
      expect(held.defaultPrevented).toBe(true);
      expect(sent.some((m) => m.type === 'submit')).toBe(false);
    });
  });
});
