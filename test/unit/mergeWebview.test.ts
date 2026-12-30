// @vitest-environment jsdom
import { EditorView } from '@codemirror/view';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FromMergePage, MergeContent, ToMergePage } from '../../src/vcs/mergeProtocol';
import { splitVersions } from '../../src/vcs/mergeLogic';

const sent: FromMergePage[] = [];
const app = () => document.getElementById('app')!;
const deliver = (data: ToMergePage) => window.dispatchEvent(new MessageEvent('message', { data }));
const content = (base: string | undefined, yours: string, theirs: string): MergeContent => {
  return { type: 'merge', versions: splitVersions(base, yours, theirs), labels: { yours: 'HEAD', theirs: 'topic' }, languageId: 'java', lineHeight: 20, tabSize: 4, insertSpaces: true };
};
const result = () => EditorView.findFromDOM(app().querySelectorAll<HTMLElement>('.cm-editor')[1])!;
const text = () => result().state.doc.toString();
const counter = () => app().querySelector('.counter')!.textContent;
const button = (name: string) => [...app().querySelectorAll('button')].find((b) => b.textContent.trim() === name)!;
const key = (name: string, options: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true, ...options });
  result().contentDOM.dispatchEvent(event);
  return event;
};
/** As on Windows: jsdom's platform is not a Mac. */
const onBlock = { altKey: true, shiftKey: true };
const take = (letter: 'r' | 'a', options: KeyboardEventInit = {}) => key(letter, { ctrlKey: true, altKey: true, keyCode: letter.toUpperCase().charCodeAt(0), ...options });
const undo = () => key('z', { ctrlKey: true });
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const resolved = () => sent.filter((message) => message.type === 'resolve');

/** What the page listens to outside its own elements, for the next page to be alone. */
const listening: [EventTarget, Parameters<EventTarget['addEventListener']>][] = [];
const load = async () => {
  listening.splice(0).forEach(([target, [type, listener, options]]) => target.removeEventListener(type, listener, options));
  document.body.innerHTML = '<div id="app"></div>';
  vi.resetModules();
  const spies = [window, document].map((target) => {
    const spy = vi.spyOn(target as EventTarget, 'addEventListener');
    return { target, spy };
  });
  await import('../../src/webview/merge');
  spies.forEach(({ target, spy }) => {
    listening.push(...spy.mock.calls.map((call): (typeof listening)[number] => [target, call]));
    spy.mockRestore();
  });
};

const VERSIONS = ['a\nb\nc\nd\ne\nf\n', 'a\nB1\nc\nd2\ne\nf\n', 'a\nB2\nc\nd\ne\nF\n'] as const;

describe('Merge tool webview', () => {
  beforeAll(() => {
    (globalThis as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: (m: FromMergePage) => sent.push(m) });
    globalThis.ResizeObserver = class {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    // jsdom has the element, without its methods.
    HTMLDialogElement.prototype.showModal = function () {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function (value) {
      this.returnValue = value ?? this.returnValue;
      this.open = false;
      this.dispatchEvent(new Event('close'));
    };
  });

  beforeEach(async () => {
    await load();
    sent.length = 0;
    deliver(content(...VERSIONS));
  });

  it('starts from the base, with the names of the sides and what there is to do', () => {
    expect(text()).toBe(VERSIONS[0]);
    expect([...app().querySelectorAll('.title')].map((title) => title.textContent)).toEqual(['Yours', 'Result', 'Theirs · topic']);
    expect(counter()).toBe('2 changes, 1 conflict');
  });

  it('applies what is not in conflict, and undoes it in one go, the blocks with it', () => {
    button('All').click();
    expect(text()).toBe('a\nb\nc\nd2\ne\nF\n');
    expect(counter()).toBe('0 changes, 1 conflict');
    expect(button('All').disabled).toBe(true);
    undo();
    expect(text()).toBe(VERSIONS[0]);
    expect(counter()).toBe('2 changes, 1 conflict');
    key('y', { ctrlKey: true });
    expect(text()).toBe('a\nb\nc\nd2\ne\nF\n');
    expect(counter()).toBe('0 changes, 1 conflict');
  });

  it('is done with the keyboard alone', () => {
    take('r');
    expect(text()).toBe('a\nB1\nc\nd\ne\nf\n');
    take('a');
    expect(text()).toBe('a\nB1\nB2\nc\nd\ne\nf\n');
    key('F7');
    key('Backspace', onBlock);
    key('F7');
    take('a');
    expect(text()).toBe('a\nB1\nB2\nc\nd\ne\nF\n');
    expect(counter()).toBe('All changes have been processed');
    key('Enter', { ctrlKey: true });
    expect(resolved()).toEqual([{ type: 'resolve', resolution: { text: 'a\nB1\nB2\nc\nd\ne\nF\n' }, overwrite: false }]);
  });

  it('takes a side by the letter of the key, not by its place nor by what it types', () => {
    // macOS with a French keyboard: A is where Q is on others, and Option types another letter.
    expect(take('a', { key: 'æ', code: 'KeyQ' }).defaultPrevented).toBe(true);
    expect(text()).toBe('a\nB2\nc\nd\ne\nf\n');
    expect(take('r', { key: '®', code: 'KeyR' }).defaultPrevented).toBe(true);
    expect(text()).toBe('a\nB2\nB1\nc\nd\ne\nf\n');
  });

  it('leaves to the editor the characters typed with AltGr', () => {
    // Ctrl and Alt together on Windows.
    expect(take('a', { key: 'ą', modifierAltGraph: true }).defaultPrevented).toBe(false);
    expect(key('@', { ctrlKey: true, altKey: true, keyCode: 48, modifierAltGraph: true }).defaultPrevented).toBe(false);
    expect(key('€', { ctrlKey: true, altKey: true, keyCode: 69 }).defaultPrevented).toBe(false);
    expect(text()).toBe(VERSIONS[0]);
  });

  it('undoes a block that was ignored, which changes no text', () => {
    key('Backspace', onBlock);
    expect(counter()).toBe('2 changes, 0 conflicts');
    undo();
    expect(counter()).toBe('2 changes, 1 conflict');
  });

  it('keeps the blocks in place through edits by hand and their undo', () => {
    result().dispatch({ changes: { from: 0, insert: 'x\ny\n' }, userEvent: 'input' });
    result().dispatch({ changes: { from: result().state.doc.line(4).to, insert: '!\n?' }, userEvent: 'input' });
    expect(text()).toBe('x\ny\na\nb!\n?\nc\nd\ne\nf\n');
    button('All').click();
    expect(text()).toBe('x\ny\na\nb!\n?\nc\nd2\ne\nF\n');
    undo();
    undo();
    undo();
    expect(text()).toBe(VERSIONS[0]);
    button('All').click();
    expect(text()).toBe('a\nb\nc\nd2\ne\nF\n');
  });

  it('keeps from VS Code the undo of the editor and the Escape of a question', () => {
    const seen = vi.fn();
    window.addEventListener('keydown', seen);
    button('All').click();
    undo();
    button('Apply').click();
    app().querySelector('dialog')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    window.removeEventListener('keydown', seen);
    expect(seen).not.toHaveBeenCalled();
  });

  it('asks before applying with blocks left', async () => {
    button('Apply').click();
    expect(resolved()).toEqual([]);
    expect(app().querySelector('dialog')!.textContent).toContain('2 changes, 1 conflict');
    button('Continue Merging').click();
    await settle();
    expect(resolved()).toEqual([]);
    button('Apply').click();
    button('Apply Anyway').click();
    await settle();
    expect(resolved()).toHaveLength(1);
  });

  it('asks before closing or taking a side only when something would be lost', async () => {
    key('Escape');
    expect(sent.at(-1)).toEqual({ type: 'cancel' });
    button('All').click();
    sent.length = 0;
    key('Escape');
    expect(sent).toEqual([]);
    button('Continue Merging').click();
    await settle();
    button('Accept Right').click();
    expect(resolved()).toEqual([]);
    button('Discard').click();
    await settle();
    expect(resolved()).toEqual([{ type: 'resolve', resolution: { side: 'theirs' }, overwrite: false }]);
  });

  it('writes over a file that changed meanwhile only when told to, and shows what failed', async () => {
    button('Accept Left').click();
    expect(button('Apply').disabled).toBe(true);
    deliver({ type: 'changed' });
    expect(button('Apply').disabled).toBe(false);
    button('Overwrite').click();
    await settle();
    expect(resolved().at(-1)).toEqual({ type: 'resolve', resolution: { side: 'yours' }, overwrite: true });
    deliver({ type: 'failed', message: '<b>no</b>' });
    expect(app().querySelector('.failure')!.textContent).toBe('<b>no</b>');
  });

  it('gives what was done to the extension, and starts again from it', async () => {
    button('All').click();
    const draft = await vi.waitFor(() => {
      const found = sent.filter((message) => message.type === 'draft' && message.draft).at(-1);
      expect(found).toBeDefined();
      return found as FromMergePage & { type: 'draft' };
    });
    await load();
    deliver({ ...content(...VERSIONS), draft: draft.draft });
    expect(text()).toBe('a\nb\nc\nd2\ne\nF\n');
    expect(counter()).toBe('0 changes, 1 conflict');
  });

  it('keeps the line ends of a file that has several kinds', async () => {
    await load();
    deliver(content('a\r\nb\n', 'a\r\nb\nc\r\n', 'a\r\nb\n'));
    button('All').click();
    button('Apply').click();
    await settle();
    expect(resolved()).toEqual([{ type: 'resolve', resolution: { text: 'a\r\nb\nc\r\n' }, overwrite: false }]);
  });
});
