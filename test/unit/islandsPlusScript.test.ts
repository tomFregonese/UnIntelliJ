// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import script from '../../media/islands-plus/islands.js?raw';

const PREFIX = 'TomFregonese.UnIntelliJ.';
const LEFT = ['unintellij.project', 'unintellij.branch.name', 'unintellij.branch.continue'];
const RIGHT = ['unintellij.run.selector', 'unintellij.run.run', 'unintellij.run.debug'];

const entry = (id: string): HTMLElement => {
  const item = document.createElement('div');
  item.id = PREFIX + id;
  item.className = 'statusbar-item';
  item.textContent = id === 'unintellij.branch.name' ? 'main ↙2 ↗1' : id;
  return item;
};
const statusBar = () => document.querySelector('.part.statusbar')!;
const widgets = (side: string) => [...document.querySelectorAll(`.unintellij-titlebar-widgets.${side} > *`)].map((x) => x.id.slice(PREFIX.length));
const frames = async (count = 5) => {
  for (let i = 0; i < count; i++) {
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
};
/** Changes of the page during some frames. */
const changes = async (): Promise<number> => {
  let count = 0;
  const observer = new MutationObserver((records) => (count += records.length));
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'id'] });
  await frames();
  observer.disconnect();
  return count;
};

describe('Islands+ script', () => {
  const observers: MutationObserver[] = [];
  /** The script observes the window as long as it lives: here, until the end of the tests. */
  afterAll(() => observers.forEach((observer) => observer.disconnect()));

  beforeAll(async () => {
    const part = (className: string, ...children: string[]) => {
      const element = document.createElement('div');
      element.className = `part ${className}`;
      element.append(...children.map((child) => Object.assign(document.createElement('div'), { className: child })));
      document.body.append(element);
      return element;
    };
    part('titlebar', 'titlebar-left', 'titlebar-right');
    // Not in the order of the title bar.
    part('statusbar').append(...[...RIGHT, ...LEFT].reverse().map(entry), entry('unintellij.alive'));
    const toast = document.createElement('div');
    toast.className = 'notification-list-item-message';
    toast.append(Object.assign(document.createElement('span'), { textContent: 'Push failed. The remote has new commits.' }));
    document.body.append(toast);
    const observe = MutationObserver.prototype.observe;
    MutationObserver.prototype.observe = function (...args) {
      observers.push(this);
      observe.apply(this, args);
    };
    window.eval(script);
    MutationObserver.prototype.observe = observe;
    document.body.append(document.createElement('i'));
    await frames();
  });

  it('puts the widgets in the title bar in their order, then leaves the page alone', async () => {
    expect(widgets('left')).toEqual(LEFT);
    expect(widgets('right')).toEqual(RIGHT);
    expect(document.querySelectorAll('.unintellij-count')).toHaveLength(2);
    expect(document.querySelector('.unintellij-notification-title')?.textContent).toBe('Push failed.');
    expect(await changes()).toBe(0);
  });

  it('takes back an entry VS Code adds again, without moving the others', async () => {
    const moved: Node[] = [];
    const observer = new MutationObserver((records) => records.forEach((r) => moved.push(...r.addedNodes)));
    observer.observe(document.querySelector('.unintellij-titlebar-widgets.left')!, { childList: true });
    document.querySelector(`[id$="unintellij.branch.name"]`)!.remove();
    const again = entry('unintellij.branch.name');
    statusBar().prepend(again);
    await frames();
    observer.disconnect();
    expect(widgets('left')).toEqual(LEFT);
    expect(moved).toEqual([again]);
    expect(await changes()).toBe(0);
  });

  it('keeps a button in place while the mouse is down, whatever else changes', async () => {
    const button = document.querySelector(`[id$="unintellij.run.run"]`)!;
    let removed = 0;
    const observer = new MutationObserver((records) => records.forEach((r) => (removed += [...r.removedNodes].includes(button) ? 1 : 0)));
    observer.observe(button.parentElement!, { childList: true });
    document.body.append(document.createElement('i'));
    await frames();
    observer.disconnect();
    expect(removed).toBe(0);
  });
});
