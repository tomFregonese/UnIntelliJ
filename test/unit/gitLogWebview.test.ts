// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { FromGitLog, ToGitLog } from '../../src/vcs/gitLogProtocol';
import { layoutGraph } from '../../src/vcs/logLogic';

const sent: FromGitLog[] = [];
(globalThis as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: (m: FromGitLog) => sent.push(m), getState: () => undefined, setState: () => undefined });

const commits = [
  { hash: 'm'.repeat(40), subject: 'Merge feature', author: 'Tom', date: 'Today 10:00', refs: [{ name: 'main', kind: 'head' as const }] },
  { hash: 'f'.repeat(40), subject: 'Feature work', author: 'Ann', date: 'Today 09:00', refs: [{ name: 'origin/feature', kind: 'remote' as const }] },
  { hash: 'b'.repeat(40), subject: 'Base', author: 'Tom', date: 'Yesterday 18:00', refs: [] },
];
const graph = layoutGraph([
  { hash: commits[0].hash, parents: [commits[2].hash, commits[1].hash], author: '', email: '', date: 0, refs: [], subject: '' },
  { hash: commits[1].hash, parents: [commits[2].hash], author: '', email: '', date: 0, refs: [], subject: '' },
  { hash: commits[2].hash, parents: [], author: '', email: '', date: 0, refs: [], subject: '' },
]);
const log: ToGitLog = { type: 'log', commits, graph, branches: ['main', 'feature/MCE-1-login', 'feature/MCE-2-pay', 'bugfix/typo'], remoteBranches: ['origin/main', 'origin/feature/MCE-1-login'], current: 'main', authors: ['Ann', 'Tom'], filters: { text: '', branch: 'all', author: 'all', since: 'all', path: '' }, hasMore: true };

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const deliver = async (data: unknown) => {
  window.dispatchEvent(new MessageEvent('message', { data }));
  await flush();
};

describe('Git log webview', () => {
  beforeAll(async () => {
    document.body.innerHTML = '<div id="tabs" hidden></div><div id="app"></div><div id="console" hidden></div>';
    HTMLElement.prototype.scrollIntoView = () => undefined; // jsdom has none
    await import('../../src/webview/gitLog');
    await deliver(log);
  });

  it('renders commits with graph, refs, author and date', () => {
    const rows = [...document.querySelectorAll<HTMLElement>('.commit')];
    expect(rows.map((r) => r.querySelector('.subject')!.textContent)).toEqual(['Merge feature', 'Feature work', 'Base']);
    expect(rows[0].querySelector('.ref-head')!.textContent).toBe('main');
    expect(rows[1].querySelector('.ref-remote')!.textContent).toBe('origin/feature');
    expect(rows[0].querySelectorAll('svg.graph path').length).toBe(2); // merge: two outgoing lines
    expect(rows[1].querySelector('circle')!.getAttribute('cx')).toBe('18'); // second lane
  });

  it('selects a commit and shows its details', async () => {
    document.querySelector<HTMLElement>('.commit')!.click();
    expect(sent.at(-1)).toEqual({ type: 'select', hash: commits[0].hash });
    await deliver({ type: 'details', details: { hash: commits[0].hash, author: 'Tom', email: 't@x', date: 'Today', message: 'Merge feature\n\nBody', files: [{ status: 'M', path: 'src/a.ts' }], icons: { 'a.ts': { dark: 'dark.svg', light: 'light.svg' } } } });
    expect([...document.querySelectorAll<HTMLImageElement>('.details .file img')].map((i) => i.getAttribute('src'))).toEqual(['dark.svg', 'light.svg']);
    expect(document.querySelector('.details .message')!.textContent).toContain('Body');
  });

  it('keeps the clicked file selected, with the keyboard, and opens it on a double click or Enter', async () => {
    const files = [{ status: 'M' as const, path: 'src/a.ts' }, { status: 'A' as const, path: 'src/b.ts' }];
    const details = { hash: commits[0].hash, author: 'Tom', email: 't@x', date: 'Today', message: 'Merge feature', files };
    const row = (i: number) => document.querySelectorAll<HTMLElement>('.details .file')[i];
    const list = () => document.querySelector<HTMLElement>('.details .files')!;
    const press = (key: string) => list().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    const marked = () => [...document.querySelectorAll('.details .file.selected .name')].map((e) => e.textContent);
    const previewed = (path: string) => vi.waitFor(() => expect(sent.at(-1)).toMatchObject({ type: 'openDiff', file: { path }, preview: true }));
    await deliver({ type: 'details', details });
    expect(marked()).toEqual([]);
    list().focus();
    row(0).click();
    expect(marked()).toEqual(['a.ts']);
    await previewed('src/a.ts');
    press('ArrowDown');
    expect(marked()).toEqual(['b.ts']);
    await previewed('src/b.ts');
    await deliver(log);
    expect(marked()).toEqual(['b.ts']);
    expect(document.activeElement).toBe(list());
    press('Enter');
    expect(sent.at(-1)).toEqual({ type: 'openDiff', hash: commits[0].hash, file: files[1], preview: false });
    row(0).click();
    row(0).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(sent.at(-1)).toEqual({ type: 'openDiff', hash: commits[0].hash, file: files[0], preview: false });
    document.querySelectorAll<HTMLElement>('.commit')[1].click();
    await deliver({ type: 'details', details: { ...details, hash: commits[1].hash } });
    expect(marked()).toEqual([]);
    document.querySelector<HTMLElement>('.commit')!.click();
  });

  it('exposes the commit to the native context menu', () => {
    const context = JSON.parse(document.querySelector<HTMLElement>('.commit')!.dataset.vscodeContext!);
    // The checked-out branch is not one to check out.
    expect(context).toMatchObject({ webviewSection: 'commit', hash: commits[0].hash, branches: [], hasBranches: false });
  });

  it('gives the local branches of a commit to the menu, and says when no branch is checked out', async () => {
    const refs = [{ name: 'HEAD', kind: 'head' }, { name: 'main', kind: 'local' }, { name: 'fix/a', kind: 'local' }, { name: 'origin/main', kind: 'remote' }, { name: 'v1', kind: 'tag' }];
    const headRow = () => document.querySelector('.branch-row.head')?.textContent;
    expect(headRow()).toBe('HEAD (Current Branch)');
    await deliver({ ...log, commits: [{ ...commits[0], refs }, ...commits.slice(1)], current: undefined });
    expect(JSON.parse(document.querySelector<HTMLElement>('.commit')!.dataset.vscodeContext!)).toMatchObject({ branches: ['main', 'fix/a'], hasBranches: true });
    expect(headRow()).toBe('HEAD (No Branch)');
    await deliver(log);
  });

  it('selects several commits with Ctrl and Shift, for the menu', async () => {
    const row = (i: number) => document.querySelectorAll<HTMLElement>('.commit')[i];
    const context = (i: number) => JSON.parse(row(i).dataset.vscodeContext!);
    expect(context(0).webviewSection).toBe('commit');
    row(1).click();
    expect(context(1)).toMatchObject({ webviewSection: 'commit', hashes: [commits[1].hash] });
    row(2).dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    expect(context(1)).toMatchObject({ webviewSection: 'commits', hashes: [commits[1].hash, commits[2].hash] });
    expect(context(0).webviewSection).toBe('commit');
    expect(document.querySelector('.details')!.textContent).toBe('2 commits selected');
    row(2).dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    expect(context(1).webviewSection).toBe('commit');
    row(0).click();
    row(2).dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    expect(document.querySelectorAll('.commit.selected').length).toBe(3);
    row(0).click();
    expect(document.querySelectorAll('.commit.selected').length).toBe(1);
  });

  it('edits a message in place: F2, typed text kept by a refresh, Ctrl+Enter, Escape', async () => {
    const press = (el: Element, key: string, init: KeyboardEventInit = {}) => el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
    const editor = () => document.querySelector<HTMLTextAreaElement>('.message-editor textarea');
    press(document.querySelector('.log')!, 'F2');
    expect(sent.at(-1)).toEqual({ type: 'startEditMessage', hash: commits[0].hash });
    await deliver({ type: 'editMessage', hashes: [commits[0].hash], message: 'Merge feature', pushed: true });
    expect(document.activeElement).toBe(editor());
    expect(document.querySelector('.message-editor .warning')).not.toBeNull();
    editor()!.value = 'Better';
    editor()!.dispatchEvent(new Event('input', { bubbles: true }));
    await deliver(log);
    expect(editor()!.value).toBe('Better');
    expect(document.activeElement).toBe(editor());
    press(editor()!, 'Enter', { ctrlKey: true });
    expect(sent.at(-1)).toEqual({ type: 'saveMessage', hashes: [commits[0].hash], message: 'Better' });
    await deliver({ type: 'messageSaved' });
    expect(editor()).toBeNull();
    await deliver({ type: 'editMessage', hashes: [commits[0].hash], message: 'x', pushed: false });
    press(editor()!, 'Escape');
    expect(editor()).toBeNull();
  });

  it('sends filter changes', () => {
    const user = [...document.querySelectorAll<HTMLSelectElement>('select')].find((s) => s.title === 'User')!;
    user.value = 'Ann';
    user.dispatchEvent(new Event('change'));
    expect(sent.at(-1)).toMatchObject({ type: 'filter', filters: { author: 'Ann' } });
  });

  it('empties a search field with its cross or Escape', async () => {
    const input = (selector: string) => document.querySelector<HTMLInputElement>(selector)!;
    const type = (selector: string, value: string) => {
      input(selector).value = value;
      input(selector).dispatchEvent(new Event('input', { bubbles: true }));
    };
    const cross = (selector: string) => input(selector).parentElement!.querySelector<HTMLElement>('.clear')!.click();
    const escape = (selector: string) => input(selector).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    const text = 'input[type=search]';
    const branch = '.branch-search';
    const searched = (value: string) => ({ ...log, filters: { ...log.filters, text: value } });
    for (const clear of [cross, escape]) {
      type(text, 'fix');
      await vi.waitFor(() => expect(sent.at(-1)).toMatchObject({ type: 'filter', filters: { text: 'fix' } }));
      clear(text);
      expect(sent.at(-1)).toMatchObject({ type: 'filter', filters: { text: '' } });
      expect(document.activeElement).toBe(input(text));
      // The commits of the search that was left arrive late.
      await deliver(searched('fix'));
      expect(input(text).value).toBe('');
      await deliver(searched(''));
      await deliver(searched('other'));
      expect(input(text).value).toBe('other');
      await deliver(log);
      type(branch, 'typo');
      expect(document.querySelectorAll('.branch-row.branch').length).toBe(1);
      clear(branch);
      expect(input(branch).value).toBe('');
      expect(document.activeElement).toBe(input(branch));
      expect(document.querySelectorAll('.branch-row.branch').length).toBeGreaterThan(1);
      input(branch).blur();
    }
  });

  it('loads more commits on demand', () => {
    document.querySelector<HTMLButtonElement>('button.more')!.click();
    expect(sent.at(-1)).toEqual({ type: 'loadMore' });
  });

  describe('Branches panel', () => {
    const names = () => [...document.querySelectorAll('.branch-row .branch-name')].map((n) => n.textContent);
    const typeInSearch = async (value: string) => {
      const box = document.querySelector<HTMLInputElement>('.branch-search')!;
      box.value = value;
      box.dispatchEvent(new Event('input'));
      await flush();
    };

    it('lists HEAD, then local and remote branches in folders', () => {
      expect(names()).toEqual(['HEAD (Current Branch)', 'Local', 'bugfix', 'typo', 'feature', 'MCE-1-login', 'MCE-2-pay', 'main', 'Remote', 'origin', 'feature', 'MCE-1-login', 'main']);
    });

    it('marks the checked-out branch', async () => {
      expect(document.querySelector('.branch-row.current')!.textContent).toBe('main');
    });

    it('collapses and expands a folder with a click', async () => {
      const folder = () => [...document.querySelectorAll<HTMLElement>('.branch-row.folder')].find((r) => r.textContent === 'bugfix')!;
      folder().click();
      await flush();
      expect(names()).not.toContain('typo');
      folder().click();
      await flush();
      expect(names()).toContain('typo');
    });

    it('filters the log by the clicked branch, and by all branches when it is clicked again', async () => {
      [...document.querySelectorAll<HTMLElement>('.branch-row.branch')].find((r) => r.textContent === 'MCE-1-login')!.click();
      expect(sent.at(-1)).toMatchObject({ type: 'filter', filters: { branch: 'feature/MCE-1-login' } });
      await deliver({ ...log, filters: { ...log.filters, branch: 'feature/MCE-1-login' } });
      expect(document.querySelector('.branch-row.selected')!.textContent).toBe('MCE-1-login');
      expect(document.querySelector('.path-filter')!.textContent).toContain('feature/MCE-1-login');
      [...document.querySelectorAll<HTMLElement>('.branch-row.branch')].find((r) => r.textContent === 'MCE-1-login')!.click();
      expect(sent.at(-1)).toMatchObject({ type: 'filter', filters: { branch: 'all' } });
      await deliver(log);
    });

    it('filters the log by HEAD', () => {
      document.querySelector<HTMLElement>('.branch-row.head')!.click();
      expect(sent.at(-1)).toMatchObject({ type: 'filter', filters: { branch: 'HEAD' } });
    });

    it('searches branches by name, whatever the folder, and highlights the match', async () => {
      await typeInSearch('mce');
      expect(names()).toEqual(['Local', 'feature', 'MCE-1-login', 'MCE-2-pay', 'Remote', 'origin', 'feature', 'MCE-1-login']);
      expect(document.querySelector('.branch-row.branch mark')!.textContent).toBe('MCE');
      await typeInSearch('typo');
      expect(names()).toEqual(['Local', 'bugfix', 'typo']);
    });

    it('says when nothing matches', async () => {
      await typeInSearch('zzz');
      expect(document.querySelector('.branch-tree .empty')!.textContent).toBe('No branches match');
    });

    it('filters the log by the first match on Enter, and clears the search on Escape', async () => {
      await typeInSearch('pay');
      document.querySelector('.branch-search')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(sent.at(-1)).toMatchObject({ type: 'filter', filters: { branch: 'feature/MCE-2-pay' } });
      document.querySelector('.branch-search')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await flush();
      expect(document.querySelector<HTMLInputElement>('.branch-search')!.value).toBe('');
    });

    it('hides and shows with its toolbar button', async () => {
      document.querySelector<HTMLButtonElement>('.toolbar .tool')!.focus(); // as the mouse does
      document.querySelector<HTMLButtonElement>('.toolbar .tool')!.click();
      expect(document.querySelector('.branches')).toBeNull();
      document.querySelector<HTMLButtonElement>('.toolbar .tool')!.click();
      expect(document.querySelector('.branches')).not.toBeNull();
    });
  });
});
