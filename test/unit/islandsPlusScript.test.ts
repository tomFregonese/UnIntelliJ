// @vitest-environment jsdom
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

  it('switches the stylesheet and the widgets off while UnIntelliJ does not run', async () => {
    const sheet = Object.assign(document.createElement('link'), { href: './unintellij-islands.css?v=0123456789ab', disabled: false });
    document.body.append(sheet);
    const hidden = () => [...document.querySelectorAll<HTMLElement>('.unintellij-titlebar-widgets')].map((x) => x.style.display === 'none');
    const alive = document.querySelector('[id$="unintellij.alive"]')!;
    alive.remove();
    await frames(2);
    expect([sheet.disabled, ...hidden()]).toEqual([true, true, true]);
    statusBar().append(alive);
    await frames(2);
    expect([sheet.disabled, ...hidden()]).toEqual([false, false, false]);
    sheet.remove();
  });

  describe('next to the entries VS Code adds', () => {
    /** The entries of one side, in VS Code's order, and its status bar code (statusbarPart.ts). */
    let model: HTMLElement[];
    let items: HTMLElement;
    const refresh = () => {
      items.replaceChildren();
      model.forEach((item) => items.appendChild(item));
    };
    const add = (item: HTMLElement, at: number) => {
      model.splice(at, 0, item);
      if (at + 1 === model.length) {
        items.appendChild(item);
      } else {
        items.insertBefore(item, model[at + 1]);
      }
    };
    const remove = (item: HTMLElement) => {
      model = model.filter((other) => other !== item);
      item.remove();
    };
    const isWidget = (item: Element) => /unintellij\.(project|branch|run)/.test(item.id);
    /** The status bar shows every other entry, in the order of VS Code, and the title bar every widget. */
    const expectAll = () => {
      expect([...items.children].filter((x) => !isWidget(x)).map((x) => x.id)).toEqual(model.filter((x) => !isWidget(x)).map((x) => x.id));
      expect([...widgets('left'), ...widgets('right')].sort()).toEqual(model.filter(isWidget).map((x) => x.id.slice(PREFIX.length)).sort());
    };

    beforeEach(async () => {
      document.querySelectorAll('.statusbar-item').forEach((item) => item.remove());
      document.querySelector('.items-container')?.remove();
      items = Object.assign(document.createElement('div'), { className: 'items-container' });
      statusBar().append(items);
      model = [];
      add(entry('unintellij.alive'), 0);
      await frames(2);
    });

    const ORDER = ['host', 'unintellij.project', 'other.a', 'unintellij.branch.name', 'unintellij.run.selector', 'other.b', 'unintellij.run.run', 'problems'];
    const ARRIVALS = {
      'first to last': [0, 1, 2, 3, 4, 5, 6, 7],
      'last to first': [7, 6, 5, 4, 3, 2, 1, 0],
      'the widgets first': [1, 3, 4, 6, 0, 2, 5, 7],
      'the widgets first, the others from the end': [6, 4, 3, 1, 7, 5, 2, 0],
      mixed: [3, 7, 0, 6, 2, 1, 5, 4],
    };
    for (const [name, arrivals] of Object.entries(ARRIVALS)) {
      it(`loses none, whatever the order of arrival: ${name}`, async () => {
        const rank = (item: HTMLElement) => ORDER.indexOf(item.id.slice(PREFIX.length));
        for (const index of arrivals) {
          const at = model.filter((item) => rank(item) < index && rank(item) >= 0).length;
          add(entry(ORDER[index]!), at);
          await frames(2);
          expectAll();
        }
        expect(await changes()).toBe(0);
      });
    }

    it('still loses none after VS Code removed a widget, or put everything back in the status bar', async () => {
      const [project, run, other] = [entry('unintellij.project'), entry('unintellij.run.run'), entry('other.a')];
      add(project, 0);
      add(run, 1);
      add(other, 2);
      await frames(2);
      remove(project);
      add(entry('other.b'), 0);
      await frames(2);
      expectAll();
      refresh();
      // Before the script had time to move the widgets again, then after.
      add(entry('other.c'), 1);
      await frames(2);
      add(entry('other.d'), model.indexOf(run));
      await frames(2);
      expectAll();
      remove(run);
      await frames(2);
      expectAll();
      // No marker stays behind.
      expect(items.childNodes).toHaveLength(items.children.length);
      expect(await changes()).toBe(0);
    });
  });
});
