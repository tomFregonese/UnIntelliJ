// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import type { CommitViewState, FromCommitView } from '../../src/vcs/commitProtocol';

const sent: FromCommitView[] = [];
(globalThis as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: (m: FromCommitView) => sent.push(m), getState: () => undefined, setState: () => undefined });

const file = (name: string, status: 'M' | 'A' | 'U', dir = 'src') => ({ path: `/repo/${dir}/${name}`, name, dir, status });
const state: CommitViewState = {
  available: true,
  repository: 'repo',
  branch: 'main',
  changelistsEnabled: true,
  lists: [
    { id: 'default', name: 'Changes', active: true, files: [file('b.ts', 'A'), file('Z10.ts', 'M', 'lib'), file('a.ts', 'M', 'zz'), file('z2.ts', 'M')] },
    { id: 'feature', name: 'Feature', active: false, files: [file('c.ts', 'M')] },
  ],
  unversioned: [file('new.ts', 'U')],
  commitShortcut: 'Ctrl+K',
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const deliver = async (data: unknown) => {
  window.dispatchEvent(new MessageEvent('message', { data }));
  await flush();
};
const row = (name: string) => [...document.querySelectorAll<HTMLElement>('.row.file')].find((r) => r.querySelector('.name')?.textContent === name)!;
const isChecked = (name: string) => row(name).querySelector<HTMLInputElement>('input')!.checked;
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === text)!;

describe('Commit tool window webview', () => {
  beforeAll(async () => {
    document.body.innerHTML = '<div id="app"></div>';
    await import('../../src/webview/commit');
    await deliver({ type: 'state', state });
  });

  it('checks the active changelist by default, not other changelists or unversioned files', () => {
    expect(isChecked('a.ts')).toBe(true);
    expect(isChecked('b.ts')).toBe(true);
    expect(isChecked('c.ts')).toBe(false);
    expect(isChecked('new.ts')).toBe(false);
    expect(row('a.ts').querySelector('.name')!.className).toContain('status-M');
  });

  it('sorts files by name like IntelliJ (case-insensitive, natural), whatever their folder', () => {
    const names = [...document.querySelectorAll('.row.file .name')].map((n) => n.textContent).slice(0, 4);
    expect(names).toEqual(['a.ts', 'b.ts', 'z2.ts', 'Z10.ts']);
  });

  it('marks the active changelist and shows counts', () => {
    const groups = [...document.querySelectorAll('.row.group')].map((g) => g.textContent);
    expect(groups[0]).toContain('Changes');
    expect(document.querySelector('.row.group.active .group-name')!.textContent).toBe('Changes');
    expect(groups).toContainEqual(expect.stringContaining('Unversioned Files'));
  });

  it('group checkbox toggles all its files', async () => {
    const featureBox = [...document.querySelectorAll<HTMLElement>('.row.group')][1].querySelector<HTMLInputElement>('input')!;
    featureBox.click();
    expect(isChecked('c.ts')).toBe(true);
  });

  it('commits the checked files with the message', async () => {
    const message = document.querySelector<HTMLTextAreaElement>('#message')!;
    message.value = 'Add login';
    message.dispatchEvent(new Event('input'));
    button('Commit').click();
    expect(sent.at(-1)).toEqual({ type: 'commit', paths: expect.arrayContaining(['/repo/zz/a.ts', '/repo/src/b.ts', '/repo/src/z2.ts', '/repo/lib/Z10.ts', '/repo/src/c.ts']), message: 'Add login', amend: false, push: false });
  });

  it('attaches the selection to rows for the native context menu', async () => {
    row('a.ts').click();
    row('b.ts').dispatchEvent(new MouseEvent('click', { shiftKey: true, bubbles: true }));
    const context = JSON.parse(row('a.ts').dataset.vscodeContext!);
    expect(context).toMatchObject({ webviewSection: 'file', paths: ['/repo/zz/a.ts', '/repo/src/b.ts'] });
  });

  it('asks for the last message when Amend is checked and clears after commit', async () => {
    const amend = document.querySelector<HTMLInputElement>('.amend input')!;
    amend.click();
    expect(sent.at(-1)).toEqual({ type: 'amend', enabled: true, message: 'Add login' });
    expect(button('Amend Commit')).toBeDefined();
    await deliver({ type: 'committed' });
    expect(document.querySelector<HTMLTextAreaElement>('#message')!.value).toBe('');
    expect(button('Commit')).toBeDefined();
  });

  it('keeps decisions for known files when the state refreshes', async () => {
    await deliver({ type: 'state', state: { ...state, lists: [{ ...state.lists[0], files: [file('a.ts', 'M')] }, state.lists[1]] } });
    expect(isChecked('a.ts')).toBe(true);
    expect(isChecked('c.ts')).toBe(true);
  });

  it('selects all the changes of a changelist when its header is clicked, for Rollback', async () => {
    await deliver({ type: 'state', state });
    const header = [...document.querySelectorAll<HTMLElement>('.row.group')][0];
    header.click();
    const selected = [...document.querySelectorAll('.row.file.selected .name')].map((n) => n.textContent);
    expect(selected).toEqual(['a.ts', 'b.ts', 'z2.ts', 'Z10.ts']);
    expect(document.querySelector('.row.group.selected .group-name')!.textContent).toBe('Changes');
    document.querySelector<HTMLButtonElement>('button[title="Rollback…"]')!.click();
    expect(sent.at(-1)).toEqual({ type: 'rollback', paths: expect.arrayContaining(['/repo/zz/a.ts', '/repo/src/b.ts', '/repo/src/z2.ts', '/repo/lib/Z10.ts']) });
    expect(sent.at(-1)).toMatchObject({ paths: { length: 4 } });
    expect(JSON.parse([...document.querySelectorAll<HTMLElement>('.row.group')][0].dataset.vscodeContext!)).toMatchObject({ webviewSection: 'changelist', changelistId: 'default', paths: expect.arrayContaining(['/repo/src/b.ts']) });
  });

  it('expands and collapses a changelist with its arrow or a double-click, not a single click', async () => {
    const header = () => [...document.querySelectorAll<HTMLElement>('.row.group')][1];
    header().click();
    expect(row('c.ts')).toBeDefined();
    header().querySelector<HTMLElement>('.icon')!.click();
    expect(row('c.ts')).toBeUndefined();
    header().dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(row('c.ts')).toBeDefined();
  });

  it('keeps the list scrolled where it was when a file is clicked', async () => {
    const list = document.querySelector<HTMLElement>('.changes')!;
    list.scrollTop = 120;
    row('z2.ts').click();
    expect(document.querySelector<HTMLElement>('.changes')).not.toBe(list);
    expect(document.querySelector<HTMLElement>('.changes')!.scrollTop).toBe(120);
    await deliver({ type: 'state', state });
    expect(document.querySelector<HTMLElement>('.changes')!.scrollTop).toBe(120);
  });
});
