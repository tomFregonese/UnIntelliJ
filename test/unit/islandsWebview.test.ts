// @vitest-environment jsdom
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

/** The parts of VS Code's window the script works on. */
const WINDOW = `<div class="monaco-workbench">
  <div class="part titlebar"><div class="titlebar-left"></div><div class="titlebar-right"></div></div>
  <div class="part statusbar"><div class="left-items items-container"></div><div class="right-items items-container"></div></div>
</div>`;

describe('Islands+ script', () => {
  let list: Element;
  const settle = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve))));
  const entry = (id: string) => {
    const element = document.createElement('div');
    element.className = 'statusbar-item';
    element.id = `TomFregonese.UnIntelliJ.${id}`;
    return element;
  };
  const ids = (parent: Element) => [...parent.children].map((e) => e.id.replace('TomFregonese.UnIntelliJ.', ''));
  const widgets = () => document.querySelector('.unintellij-titlebar-widgets.left')!;

  const observers: MutationObserver[] = [];
  beforeAll(async () => {
    // The script watches the window for as long as it lives: keep its observers, to stop them at the end.
    const Original = window.MutationObserver;
    window.MutationObserver = globalThis.MutationObserver = class extends Original {
      constructor(callback: MutationCallback) {
        super(callback);
        observers.push(this);
      }
    };
    // Plain script, not a module of ours: a variable path keeps the type checker out of it.
    const script = '../../media/islands-plus/islands.js';
    await import(/* @vite-ignore */ script);
  });

  afterAll(() => observers.forEach((observer) => observer.disconnect()));

  beforeEach(async () => {
    document.body.innerHTML = WINDOW;
    list = document.querySelector('.left-items')!;
    document.querySelector('.right-items')!.append(entry('unintellij.alive'));
    list.append(entry('unintellij.branch.name'), entry('unintellij.project'), entry('status.problems'));
    await settle();
  });

  it('moves the widgets to the title bar, in the declared order', () => {
    expect(ids(widgets())).toEqual(['unintellij.project', 'unintellij.branch.name']);
    expect(ids(list)).toEqual(['status.problems']);
  });

  it('lets VS Code insert an entry before one that was moved', async () => {
    const project = widgets().children[0];
    list.insertBefore(entry('unintellij.navigation'), project);
    await settle();
    expect(ids(list)).toEqual(['unintellij.navigation', 'status.problems']);
  });

  it('does nothing more once everything is in place', async () => {
    let changes = 0;
    const observer = new MutationObserver((records) => (changes += records.length));
    observer.observe(document, { childList: true, subtree: true });
    document.body.append(document.createElement('p'));
    await settle();
    await settle();
    observer.disconnect();
    expect(changes).toBe(1);
  });

  it('forgets an entry VS Code removed, and moves it again when it comes back', async () => {
    widgets().children[0].remove();
    await settle();
    expect([...list.childNodes].filter((n) => n.nodeType === Node.COMMENT_NODE)).toHaveLength(1);
    list.prepend(entry('unintellij.project'));
    await settle();
    expect(ids(widgets())).toEqual(['unintellij.project', 'unintellij.branch.name']);
  });
});
