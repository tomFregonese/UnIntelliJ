// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import type { FromProjectView, ProjectNode, ToProjectView } from '../../src/project/projectProtocol';

const sent: FromProjectView[] = [];
(globalThis as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: (m: FromProjectView) => sent.push(m) });
// jsdom has no layout and no ResizeObserver: a list 220 px high shows ten rows.
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
  observe(): void {}
  disconnect(): void {}
};
Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 220 });

const id = (path: string) => `file:///p${path}`;
const folder = (path: string, extra: Partial<ProjectNode> = {}): ProjectNode => ({ id: id(path), name: path.split('/').pop()!, kind: 'folder', dir: true, icon: { dark: 'files/folder.svg', light: 'files/folder_light.svg' }, ...extra });
const file = (path: string): ProjectNode => ({ id: id(path), name: path.split('/').pop()!, kind: 'file', dir: false, icon: { dark: 'files/java.svg', light: 'files/java_light.svg' } });

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const deliver = async (data: ToProjectView) => {
  window.dispatchEvent(new MessageEvent('message', { data }));
  await flush();
  await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
};
const rows = () => [...document.querySelectorAll<HTMLElement>('.row')];
const row = (name: string) => rows().find((r) => r.querySelector('.name')!.textContent === name)!;
const names = () => rows().map((r) => r.querySelector('.name')!.textContent);
const doubleClick = (name: string) => [1, 2].forEach((detail) => row(name).dispatchEvent(new MouseEvent('click', { bubbles: true, detail })));
const tree = () => document.querySelector<HTMLElement>('.tree')!;
const press = (key: string, init: KeyboardEventInit = {}) => tree().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));

const snapshot = (open: string[], children: Record<string, ProjectNode[]>): ToProjectView => ({
  type: 'snapshot',
  iconBase: 'vscode-resource://icons',
  snapshot: { mode: 'project', roots: [folder('', { id: id(''), name: 'p', root: true, description: '/tmp/p' })], children, open },
});
const CHILDREN = {
  [id('')]: [folder('/src'), folder('/doc'), file('/pom.xml'), file('/notes.txt'), file('/new.txt')],
  [id('/src')]: [file('/src/A.java'), file('/src/B.java')],
};

describe('Project webview', () => {
  beforeAll(async () => {
    document.body.innerHTML = '<div id="app"></div>';
    await import('../../src/webview/project');
    await deliver(snapshot([id('')], CHILDREN));
  });

  it('asks for the tree when it starts and draws the rows with icons, names and the path of the root', () => {
    expect(sent[0]).toEqual({ type: 'ready' });
    expect(names()).toEqual(['p', 'src', 'doc', 'pom.xml', 'notes.txt', 'new.txt']);
    expect(row('p').querySelector('.description')!.textContent).toBe('/tmp/p');
    expect(row('pom.xml').querySelector('img')!.getAttribute('src')).toBe('vscode-resource://icons/files/java.svg');
  });

  it('puts test files on their own background', async () => {
    await deliver(snapshot([id('')], { [id('')]: [file('/A.java'), { ...file('/ATest.java'), test: true }] }));
    expect(row('ATest.java').classList.contains('test')).toBe(true);
    expect(row('A.java').classList.contains('test')).toBe(false);
    await deliver(snapshot([id('')], CHILDREN));
  });

  it('selects a folder with a click, opens it with a double click or its arrow, and asks for its children', async () => {
    row('doc').click();
    expect(sent.at(-1)).toEqual({ type: 'select', ids: [id('/doc')] });
    expect(row('doc').getAttribute('aria-expanded')).toBe('false');
    doubleClick('doc');
    expect(sent.at(-1)).toEqual({ type: 'expand', id: id('/doc'), open: true });
    expect(row('doc').getAttribute('aria-expanded')).toBe('true');
    await deliver({ type: 'children', children: { [id('/doc')]: [file('/doc/readme.md')] } });
    expect(names()).toContain('readme.md');
    row('doc').querySelector<HTMLElement>('.chevron')!.click();
    expect(sent.at(-1)).toEqual({ type: 'expand', id: id('/doc'), open: false });
    expect(names()).not.toContain('readme.md');
  });

  it('selects a file with a click and opens it with a double click', () => {
    row('pom.xml').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(sent.at(-1)).toEqual({ type: 'select', ids: [id('/pom.xml')] });
    row('pom.xml').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 2 }));
    expect(sent.at(-1)).toEqual({ type: 'open', id: id('/pom.xml') });
  });

  it('keeps the Git color of a selected row (a modified, added or untracked file did turn black)', async () => {
    await deliver({ type: 'git', git: { statuses: { [id('/pom.xml')]: 'M', [id('/notes.txt')]: 'U', [id('/new.txt')]: 'A', [id('/src/A.java')]: 'C' }, ignored: [id('/doc')] } });
    expect(row('pom.xml').classList.contains('git-M')).toBe(true);
    expect(row('notes.txt').classList.contains('git-U')).toBe(true);
    expect(row('new.txt').classList.contains('git-A')).toBe(true);
    // pom.xml was clicked above: selected and still colored.
    expect(row('pom.xml').classList.contains('selected')).toBe(true);
    expect(row('pom.xml').classList.contains('git-M')).toBe(true);
    // A folder holding changes takes the color of the most important one (a conflict); an ignored folder is dimmed.
    expect(row('src').classList.contains('git-C')).toBe(true);
    expect(row('p').classList.contains('git-C')).toBe(true);
    expect(row('doc').classList.contains('ignored')).toBe(true);
  });

  it('selects with Ctrl/Cmd and Shift and sends the selection', () => {
    row('notes.txt').dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }));
    expect(sent.at(-1)).toEqual({ type: 'select', ids: [id('/pom.xml'), id('/notes.txt')] });
    row('new.txt').dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    expect(rows().filter((r) => r.classList.contains('selected')).map((r) => r.querySelector('.name')!.textContent)).toEqual(['notes.txt', 'new.txt']);
    // Selecting does not open anything.
    expect(sent.filter((m) => m.type === 'open')).toHaveLength(1);
  });

  it('moves with the arrows and opens or closes folders with Right and Left', () => {
    doubleClick('src');
    press('ArrowDown');
    expect(sent.at(-1)).toEqual({ type: 'select', ids: [id('/src/A.java')] });
    press('ArrowLeft');
    expect(sent.at(-1)).toEqual({ type: 'select', ids: [id('/src')] });
    press('ArrowLeft');
    expect(sent.at(-1)).toEqual({ type: 'expand', id: id('/src'), open: false });
    press('ArrowRight');
    expect(sent.at(-1)).toEqual({ type: 'expand', id: id('/src'), open: true });
    press('Enter');
    expect(sent.at(-1)).toEqual({ type: 'expand', id: id('/src'), open: false });
    press('ArrowDown');
    press('ArrowDown');
    press('Enter');
    expect(sent.at(-1)).toEqual({ type: 'open', id: id('/pom.xml') });
  });

  it('exposes the selection to the native context menu', () => {
    row('pom.xml').click();
    row('notes.txt').dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }));
    row('notes.txt').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    expect(JSON.parse(tree().dataset.vscodeContext!)).toEqual({ webviewSection: 'file', mayHaveTests: false, ids: [id('/pom.xml'), id('/notes.txt')], notInGit: true, preventDefaultContextMenuItems: true });
    // The menu of a row outside the selection is the row's own.
    row('src').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    expect(JSON.parse(tree().dataset.vscodeContext!)).toMatchObject({ webviewSection: 'folder', mayHaveTests: true, ids: [id('/src')] });
  });

  it('tells the extension when it has the keyboard focus (the shortcuts of the view depend on it)', () => {
    tree().dispatchEvent(new FocusEvent('focus'));
    expect(sent.at(-1)).toEqual({ type: 'focus', focused: true });
    tree().dispatchEvent(new FocusEvent('blur'));
    expect(sent.at(-1)).toEqual({ type: 'focus', focused: false });
  });

  it('keeps the rows while it takes or loses the focus (the click that focuses it was lost)', async () => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    await frame(); // an earlier test may have left a redraw pending
    const before = row('p');
    tree().dispatchEvent(new FocusEvent('focus'));
    tree().dispatchEvent(new FocusEvent('blur'));
    await frame();
    expect(row('p')).toBe(before);
  });

  it('does not redraw while the pointer moves', async () => {
    const before = row('p');
    window.dispatchEvent(new MouseEvent('mousemove'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(row('p')).toBe(before);
  });

  it('gives the files to the editor, the terminal and the chat when they are dragged out, and moves them inside', () => {
    const data = new Map<string, string>();
    const dataTransfer = { effectAllowed: '', dropEffect: '', types: [] as string[], setData: (type: string, value: string) => (data.set(type, value), dataTransfer.types.push(type)), getData: (type: string) => data.get(type) ?? '' };
    const dragged = row('pom.xml');
    const start = new Event('dragstart', { bubbles: true });
    Object.defineProperty(start, 'dataTransfer', { value: dataTransfer });
    dragged.dispatchEvent(start);
    expect(data.get('text/uri-list')).toBe(id('/pom.xml'));
    expect(JSON.parse(data.get('ResourceURLs')!)).toEqual([id('/pom.xml')]);
    expect(JSON.parse(data.get('CodeFiles')!)).toEqual(['/p/pom.xml']);

    const over = new Event('dragover', { bubbles: true, cancelable: true });
    Object.defineProperty(over, 'dataTransfer', { value: dataTransfer });
    row('doc').dispatchEvent(over);
    expect(row('doc').classList.contains('drop-target')).toBe(true);
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', { value: dataTransfer });
    row('doc').dispatchEvent(drop);
    expect(sent.at(-1)).toEqual({ type: 'move', ids: [id('/pom.xml')], target: id('/doc') });
    expect(row('doc').classList.contains('drop-target')).toBe(false);
  });

  it('draws only the rows in view, with a scroll bar for all of them', async () => {
    const many = Array.from({ length: 5000 }, (_, i) => file(`/f${String(i).padStart(4, '0')}.txt`));
    await deliver(snapshot([id('')], { [id('')]: many }));
    expect(rows().length).toBeLessThan(40);
    expect(document.querySelector<HTMLElement>('.spacer')!.style.height).toBe(`${5001 * 22}px`);
  });

  it('shows a message without a selectable row', async () => {
    await deliver({ type: 'snapshot', iconBase: '', snapshot: { mode: 'openFiles', roots: [{ id: 'message:No open files', name: 'No open files', kind: 'message', dir: false }], children: {}, open: [] } });
    expect(names()).toEqual(['No open files']);
    row('No open files').click();
    expect(sent.at(-1)).not.toEqual({ type: 'open', id: 'message:No open files' });
  });

  it('shows the folders that Expand All opens as they are read', async () => {
    await deliver(snapshot([id('')], { [id('')]: [folder('/src'), folder('/doc')] }));
    await deliver({ type: 'children', children: { [id('/src')]: [file('/src/A.java')] }, open: [id('/src')] });
    expect(names()).toEqual(['p', 'src', 'A.java', 'doc']);
  });

  it('draws enough rows for the whole screen while hidden, when the page is 150 px high', async () => {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 150 });
    Object.defineProperty(window.screen, 'height', { configurable: true, get: () => 1100 });
    await deliver(snapshot([id('')], { [id('')]: Array.from({ length: 200 }, (_, i) => file(`/f${i}.txt`)) }));
    expect(rows().length).toBeGreaterThanOrEqual(50);
    expect(rows().length).toBeLessThan(100);
  });
});
