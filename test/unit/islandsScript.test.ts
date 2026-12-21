import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { JSDOM } from 'jsdom';
import { beforeEach, describe, expect, it } from 'vitest';

const script = readFileSync(join(__dirname, '../../media/islands-plus/islands.js'), 'utf8');

/** The parts of VS Code's window the script works on. */
const WINDOW = `<div class="monaco-workbench">
  <div class="part titlebar"><div class="titlebar-left"></div><div class="titlebar-right"></div></div>
  <div class="part statusbar"><div class="left-items items-container"></div><div class="right-items items-container"></div></div>
</div>`;

describe('Islands+ script', () => {
  let window: JSDOM['window'];
  let list: Element;
  const settle = () => new Promise<void>((resolve) => window.requestAnimationFrame(() => window.requestAnimationFrame(() => setTimeout(resolve))));
  const entry = (id: string) => {
    const element = window.document.createElement('div');
    element.className = 'statusbar-item';
    element.id = `TomFregonese.UnIntelliJ.${id}`;
    return element;
  };
  const ids = (parent: Element) => [...parent.children].map((e) => e.id.replace('TomFregonese.UnIntelliJ.', ''));
  const widgets = () => window.document.querySelector('.unintellij-titlebar-widgets.left')!;

  beforeEach(async () => {
    window = new JSDOM(WINDOW, { runScripts: 'outside-only', pretendToBeVisual: true }).window;
    list = window.document.querySelector('.left-items')!;
    window.document.querySelector('.right-items')!.append(entry('unintellij.alive'));
    window.eval(script);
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
    const observer = new window.MutationObserver((records) => (changes += records.length));
    observer.observe(window.document, { childList: true, subtree: true });
    window.document.body.append(window.document.createElement('p'));
    await settle();
    await settle();
    observer.disconnect();
    expect(changes).toBe(1);
  });

  it('forgets an entry VS Code removed, and moves it again when it comes back', async () => {
    widgets().children[0].remove();
    await settle();
    expect([...list.childNodes].filter((n) => n.nodeType === window.Node.COMMENT_NODE)).toHaveLength(1);
    list.prepend(entry('unintellij.project'));
    await settle();
    expect(ids(widgets())).toEqual(['unintellij.project', 'unintellij.branch.name']);
  });
});
