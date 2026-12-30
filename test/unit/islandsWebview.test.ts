// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const frames = () => new Promise((resolve) => setTimeout(resolve, 50));

/** A notification as VS Code draws it: its text and links in one element. */
const notify = async (...nodes: (string | HTMLAnchorElement)[]) => {
  const message = document.createElement('div');
  message.className = 'notification-list-item-message';
  message.appendChild(document.createElement('span')).append(...nodes);
  document.body.append(message);
  await frames();
  return message;
};
const title = (message: Element) => message.querySelector('.unintellij-notification-title')?.textContent;

// The script watches the window for ever: its observers are stopped with the tests.
const observers: MutationObserver[] = [];
const Observer = globalThis.MutationObserver;
globalThis.MutationObserver = class extends Observer {
  constructor(callback: MutationCallback) {
    super(callback);
    observers.push(this);
  }
};

describe('Islands+ notification titles', () => {
  afterAll(() => observers.forEach((observer) => observer.disconnect()));

  beforeAll(async () => {
    const script = '../../media/islands-plus/islands.js';
    await import(/* @vite-ignore */ script);
  });

  it('makes a title of the first of several sentences, and keeps the text whole', async () => {
    const message = await notify('Islands+ has been removed. Reload the window. Then go on.');
    expect(title(message)).toBe('Islands+ has been removed.');
    expect(message.textContent).toBe('Islands+ has been removed. Reload the window. Then go on.');
    expect(title(await notify('Terminé ! Rechargez la fenêtre.'))).toBe('Terminé !');
  });

  it('keeps the links of the text', async () => {
    const link = document.createElement('a');
    link.textContent = 'the documentation';
    const message = await notify('Cannot start. See ', link, '.');
    expect(title(message)).toBe('Cannot start.');
    expect(message.querySelector('a')).toBe(link);
    expect(message.textContent).toBe('Cannot start. See the documentation.');
  });

  it('makes no title of a single sentence, an abbreviation, a file name or a long sentence', async () => {
    for (const text of ['No usages of total found.', 'Pick a language, e.g. Java or SQL', 'Cannot read Order.java: no such file', '1. First step', `${'Very long sentence '.repeat(6)}ends. Then another.`]) {
      expect(title(await notify(text)), text).toBeUndefined();
    }
  });

  it('makes the title again when VS Code replaces the text', async () => {
    const message = await notify('First step done. Going on.');
    const next = document.createElement('span');
    next.textContent = 'Second step done. Going on.';
    message.replaceChildren(next);
    await frames();
    expect(title(message)).toBe('Second step done.');
  });
});
