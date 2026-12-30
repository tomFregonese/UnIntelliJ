// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PaneCommit } from '../../src/vcs/commitPaneProtocol';
import type { CompareState, FromComparePage, ToComparePage } from '../../src/vcs/compareProtocol';

const sent: FromComparePage[] = [];
(globalThis as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: (m: FromComparePage) => sent.push(m) });
Element.prototype.scrollIntoView = () => undefined;

const commit = (hash: string): PaneCommit => ({ hash, subject: `Commit ${hash}`, author: 'Dev', date: 'Today 10:00' });
const state = (): CompareState => ({
  type: 'state',
  sides: [
    { branch: 'feature', commits: [commit('b'), commit('a')], total: 3 },
    { branch: 'main', commits: [commit('z')], total: 1 },
  ],
});
const deliver = (data: ToComparePage) => window.dispatchEvent(new MessageEvent('message', { data }));
const press = (key: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
const titles = () => [...document.querySelectorAll('.side .section')].map((s) => s.textContent);
const hashes = (side: number) => [...document.querySelectorAll('.side')[side].querySelectorAll('.row')].map((r) => r.getAttribute('data-hash'));
const selected = () => document.querySelector('.row.selected')?.getAttribute('data-hash');
const more = () => document.querySelector<HTMLButtonElement>('.more');
const icon = { dark: 'd.svg', light: 'l.svg' };

describe('Compare Branches page', () => {
  beforeAll(async () => {
    document.body.innerHTML = '<div id="app"></div>';
    await import('../../src/webview/compare');
  });

  beforeEach(() => {
    deliver(state());
    press('Home');
    sent.length = 0;
  });

  it('shows both directions, with what each commit is', () => {
    expect(titles()).toEqual(["In 'feature' but not in 'main' · 2 of 3 commits", "In 'main' but not in 'feature' · 1 commit"]);
    expect([hashes(0), hashes(1)]).toEqual([['b', 'a'], ['z']]);
    expect([...document.querySelectorAll('.row.commit')[0].children].map((c) => c.textContent)).toEqual(['', 'Commit b', 'Dev', 'Today 10:00', 'b']);
  });

  it('goes from one direction to the other with the arrows, and to the files', () => {
    press('End');
    expect([selected(), sent]).toEqual(['z', [{ type: 'select', hash: 'z' }]]);
    deliver({ type: 'details', hash: 'z', message: 'Commit z', files: ['a.ts', 'b.ts'].map((path) => ({ status: 'M', path, icon })) });
    press('ArrowRight');
    press('ArrowDown');
    press('Enter');
    expect(sent.at(-1)).toEqual({ type: 'openDiff', hash: 'z', file: { status: 'M', path: 'b.ts', oldPath: undefined } });
    (document.activeElement as HTMLElement).blur();
    window.dispatchEvent(new Event('focus'));
    press('Home');
    press('Enter');
    expect(sent.at(-1)).toMatchObject({ type: 'openDiff', file: { path: 'a.ts' } });
    press('ArrowLeft');
    press('ArrowUp');
    expect(selected()).toBe('a');
  });

  it('adds the commits asked for, without losing the selection or its files', () => {
    press('ArrowDown');
    deliver({ type: 'details', hash: 'b', message: 'Commit b', files: [{ status: 'M', path: 'a.ts', icon }] });
    sent.length = 0;
    more()!.click();
    more()!.click();
    expect(sent).toEqual([{ type: 'more', side: 0 }]);
    deliver({ type: 'commits', side: 0, commits: [commit('9')] });
    expect([hashes(0), more(), selected()]).toEqual([['b', 'a', '9'], null, 'b']);
    expect(titles()[0]).toBe("In 'feature' but not in 'main' · 3 commits");
    expect(document.querySelectorAll('.file')).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it('keeps the selection when the branches move, unless its commit is gone', () => {
    press('ArrowDown');
    deliver(state());
    expect(selected()).toBe('b');
    const moved = state();
    moved.sides[0] = { branch: 'feature', commits: [commit('c')], total: 1 };
    deliver(moved);
    expect([selected(), sent.at(-1)]).toEqual(['', { type: 'select', hash: undefined }]);
  });
});
