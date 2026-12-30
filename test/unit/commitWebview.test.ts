// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import type { CommitViewState, FromCommitView } from '../../src/vcs/commitProtocol';

const sent: FromCommitView[] = [];
let stored: unknown;
(globalThis as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: (m: FromCommitView) => sent.push(m), getState: () => undefined, setState: (value: unknown) => (stored = value) });
// jsdom has no layout: nothing to scroll.
Element.prototype.scrollIntoView = () => undefined;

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
  conflicts: [],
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

  it('checks nothing by itself: added and modified files wait for the user', () => {
    expect(isChecked('a.ts')).toBe(false);
    expect(isChecked('b.ts')).toBe(false);
    expect(isChecked('c.ts')).toBe(false);
    expect(isChecked('new.ts')).toBe(false);
    expect(row('a.ts').querySelector('.name')!.className).toContain('status-M');
  });

  it('puts test files on their own background', async () => {
    await deliver({ type: 'state', state: { ...state, unversioned: [{ ...file('a.spec.ts', 'U'), test: true }] } });
    expect(row('a.spec.ts').className).toBe('row file test');
    expect(row('a.ts').className).toBe('row file');
    await deliver({ type: 'state', state });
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
    [...document.querySelectorAll<HTMLElement>('.row.group')][0].querySelector<HTMLInputElement>('input')!.click();
    const message = document.querySelector<HTMLTextAreaElement>('#message')!;
    message.value = 'Add login';
    message.dispatchEvent(new Event('input'));
    button('Commit').click();
    expect(sent.at(-1)).toEqual({ type: 'commit', paths: expect.arrayContaining(['/repo/zz/a.ts', '/repo/src/b.ts', '/repo/src/z2.ts', '/repo/lib/Z10.ts', '/repo/src/c.ts']), message: 'Add login', amend: false, optimizeImports: false, push: false });
  });

  it('optimizes the imports once the box is checked, and for the next commits too', async () => {
    const box = () => document.querySelector<HTMLInputElement>('.optimize-imports input')!;
    expect(box().checked).toBe(false);
    box().click();
    expect(stored).toMatchObject({ optimizeImports: true });
    await deliver({ type: 'committed' });
    expect(box().checked).toBe(true);
    button('Commit').click();
    expect(sent.at(-1)).toMatchObject({ type: 'commit', optimizeImports: true });
    box().click();
    await deliver({ type: 'setMessage', message: 'Add login' });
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

  it('amends an older commit picked in the list, with its message unless edited', async () => {
    const message = () => document.querySelector<HTMLTextAreaElement>('#message')!;
    document.querySelector<HTMLInputElement>('.amend input')!.click();
    const commitOf = (hash: string, subject: string, pushed = false) => ({ hash, short: hash.slice(0, 7), subject, message: `${subject}\n\nBody`, date: '1 hour ago', pushed });
    await deliver({ type: 'setMessage', message: 'Last\n\nBody' });
    await deliver({ type: 'amendTargets', targets: [commitOf('bbbbbbbbb', 'Last'), commitOf('aaaaaaaaa', 'Older', true)] });
    const select = document.querySelector<HTMLSelectElement>('.amend-target')!;
    expect([...select.options].map((o) => o.textContent)).toEqual(['bbbbbbb  Last · 1 hour ago · (last commit)', 'aaaaaaa  Older · 1 hour ago · pushed']);
    select.value = 'aaaaaaaaa';
    select.dispatchEvent(new Event('change'));
    expect(message().value).toBe('Older\n\nBody');
    button('Amend Commit').click();
    expect(sent.at(-1)).toMatchObject({ type: 'commit', amend: true, amendTarget: 'aaaaaaaaa', message: 'Older\n\nBody' });
    // An edited message is kept when another commit is picked; the last commit sends no target.
    message().value = 'Mine';
    message().dispatchEvent(new Event('input'));
    const again = document.querySelector<HTMLSelectElement>('.amend-target')!;
    again.value = 'bbbbbbbbb';
    again.dispatchEvent(new Event('change'));
    expect(message().value).toBe('Mine');
    button('Amend Commit').click();
    expect(sent.at(-1)).not.toHaveProperty('amendTarget');
    await deliver({ type: 'committed' });
    expect(document.querySelector('.amend-target')).toBeNull();
  });

  it('keeps decisions for known files when the state refreshes, and does not check new ones', async () => {
    await deliver({ type: 'state', state });
    if (!isChecked('a.ts')) {
      [...document.querySelectorAll<HTMLElement>('.row.group')][0].querySelector<HTMLInputElement>('input')!.click();
    }
    await deliver({ type: 'state', state: { ...state, lists: [{ ...state.lists[0], files: [file('a.ts', 'M', 'zz'), file('fresh.ts', 'A')] }, state.lists[1]] } });
    expect(isChecked('a.ts')).toBe(true);
    expect(isChecked('c.ts')).toBe(true);
    expect(isChecked('fresh.ts')).toBe(false);
  });

  it('a checkbox moves to its file: the diff on screen follows and the arrows go on from there', async () => {
    const debounce = () => new Promise((resolve) => setTimeout(resolve, 150));
    const click = (name: string) => {
      const box = row(name).querySelector<HTMLInputElement>('input')!;
      box.focus();
      box.click();
    };
    const selected = () => [...document.querySelectorAll('.row.file.selected .name')].map((n) => n.textContent);
    await deliver({ type: 'state', state });
    const before = isChecked('b.ts');
    click('b.ts');
    await debounce();
    expect(isChecked('b.ts')).toBe(!before);
    expect(selected()).toEqual(['b.ts']);
    expect(sent.at(-1)).toEqual({ type: 'preview', path: '/repo/src/b.ts' });
    expect(document.activeElement!.className).toBe('changes');
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    await debounce();
    expect(sent.at(-1)).toEqual({ type: 'preview', path: '/repo/src/z2.ts' });
    // In a multiple selection, the whole selection is ticked and kept.
    row('a.ts').click();
    row('b.ts').dispatchEvent(new MouseEvent('click', { shiftKey: true, bubbles: true }));
    const target = !isChecked('b.ts');
    click('b.ts');
    await debounce();
    expect([isChecked('a.ts'), isChecked('b.ts')]).toEqual([target, target]);
    expect(selected()).toEqual(['a.ts', 'b.ts']);
    expect(sent.at(-1)).toEqual({ type: 'preview', path: '/repo/src/b.ts' });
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

  describe('files in conflict', () => {
    const conflicted = { ...state, conflicts: [{ ...file('Clash.ts', 'M' as const), status: 'C' as const }] };

    it('lists them apart, without a checkbox, and opens one to resolve it', async () => {
      await deliver({ type: 'state', state: conflicted });
      const group = [...document.querySelectorAll<HTMLElement>('.row.group')][0];
      expect(group.textContent).toContain('Merge Conflicts');
      expect(group.querySelector('input')).toBeNull();
      expect(row('Clash.ts').querySelector('input')).toBeNull();
      expect(row('Clash.ts').querySelector('.name')!.className).toContain('status-C');
      row('Clash.ts').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      expect(sent.at(-1)).toEqual({ type: 'resolve', path: '/repo/src/Clash.ts' });
      group.querySelector<HTMLElement>('.link')!.click();
      expect(sent.at(-1)).toEqual({ type: 'resolve' });
    });

    it('never commits a file in conflict', async () => {
      await deliver({ type: 'state', state: conflicted });
      document.querySelector<HTMLTextAreaElement>('#message')!.value = 'x';
      document.querySelector<HTMLTextAreaElement>('#message')!.dispatchEvent(new Event('input'));
      row('Clash.ts').click();
      document.querySelector<HTMLElement>('.changes')!.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
      button('Commit').click();
      expect((sent.at(-1) as { paths: string[] }).paths).not.toContain('/repo/src/Clash.ts');
    });

    it('shows nothing of it when there is no conflict', async () => {
      await deliver({ type: 'state', state });
      expect(document.body.textContent).not.toContain('Merge Conflicts');
    });
  });
});
