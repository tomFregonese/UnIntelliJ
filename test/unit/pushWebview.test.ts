// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { firstPushTarget, pushTarget, type FromPushPage, type PushCommit, type PushSide, type PushState, type ToPushPage } from '../../src/vcs/pushProtocol';
import type { PageMessage } from '../../src/window/pageMessage';

const sent: (FromPushPage | PageMessage)[] = [];
(globalThis as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: (m: FromPushPage | PageMessage) => sent.push(m) });
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
  observe(): void {}
};
Element.prototype.scrollIntoView = () => undefined;

const commit = (hash: string, known = false): PushCommit => ({ hash, subject: `Commit ${hash}`, author: 'Dev', relativeDate: 'today', known });
const side = (commits: PushCommit[], total = commits.length, known = commits.filter((c) => c.known).length): PushSide => ({ commits: [...commits], total, known });
const none = side([]);
const mine = side([commit('c'), commit('b', true), commit('a', true)]);
const state: PushState = { type: 'state', branch: 'feature', remote: 'origin', isNew: false, setUpstream: false, sides: [mine, side([commit('z', true)])] };
const deliver = (data: ToPushPage) => window.dispatchEvent(new MessageEvent('message', { data }));
const press = (key: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
const button = (name: string) => document.querySelector<HTMLButtonElement>(`.buttons .${name}`)!;
const notes = () => [...document.querySelectorAll('.note')].map((n) => n.textContent!);

describe('Push Commits page', () => {
  beforeAll(async () => {
    document.body.innerHTML = '<div id="app"></div>';
    await import('../../src/webview/push');
  });

  beforeEach(() => {
    deliver(state);
    sent.length = 0;
  });

  it('tells the new commits from those the remote has in another branch, and what a force push removes', () => {
    expect([...document.querySelectorAll('.commit.known')].map((r) => r.getAttribute('data-hash'))).toEqual(['b', 'a', 'z']);
    expect(notes()[0]).toContain('1 of 3');
    expect(notes()[1]).toContain('nothing is lost');
    deliver({ ...state, sides: [mine, side([commit('y'), commit('z', true)])] });
    expect(notes()[1]).toContain('Changes that your branch does not have: 1');
  });

  it('shows the files of the commit selected, not of one left meanwhile', () => {
    press('ArrowDown');
    expect(sent).toEqual([{ type: 'select', hash: 'c' }]);
    const icon = { dark: 'd.svg', light: 'l.svg' };
    deliver({ type: 'details', files: [{ status: 'M', path: 'old.ts', icon }] });
    expect(document.querySelector('.file')).toBeNull();
    deliver({ type: 'details', hash: 'c', message: 'Commit c\n\nWhy', files: [{ status: 'A', path: 'src/new.ts', icon }] });
    expect(document.querySelector('.message')!.textContent).toBe('Commit c\n\nWhy');
    document.querySelector<HTMLElement>('.file')!.click();
    expect(sent[1]).toEqual({ type: 'openDiff', hash: 'c', file: { status: 'A', path: 'src/new.ts', oldPath: undefined } });
  });

  it('opens the diff with Enter in the files, and does not push', () => {
    const icon = { dark: 'd.svg', light: 'l.svg' };
    deliver({ type: 'details', files: ['a.ts', 'b.ts'].map((path) => ({ status: 'M', path, icon })) });
    press('ArrowRight');
    press('ArrowDown');
    press('Enter');
    expect(sent).toEqual([{ type: 'openDiff', hash: undefined, file: { status: 'M', path: 'b.ts', oldPath: undefined } }]);
  });

  it('pushes with Enter, forces only with its button, cancels with Escape', () => {
    press('Enter');
    button('force').click();
    press('Escape');
    expect(sent).toEqual([{ type: 'push' }, { type: 'force' }, { type: 'close' }]);
  });

  it('offers the remotes when there is a choice, and pushes nothing until the commits for the new one are shown', () => {
    expect(document.querySelector('select')).toBeNull();
    const choices = ['fork', 'origin'].map((remote) => ({ branch: 'feature', remote, isNew: true, setUpstream: true }));
    deliver({ ...state, choices });
    sent.length = 0;
    const select = document.querySelector('select')!;
    expect(select.value).toBe('origin');
    select.focus();
    press('ArrowDown');
    press('Enter');
    expect(sent).toEqual([]);
    select.value = 'fork';
    select.dispatchEvent(new Event('change'));
    select.blur();
    press('Enter');
    button('force').click();
    expect(sent).toEqual([{ type: 'remote', remote: 'fork' }]);
    deliver({ ...state, remote: 'fork', choices });
    expect(document.querySelector('select')!.value).toBe('fork');
    press('Enter');
    expect(sent.at(-1)).toEqual({ type: 'push' });
  });

  it('counts all the commits, not those listed, and lists the next ones on demand', () => {
    const more = () => [...document.querySelectorAll<HTMLButtonElement>('.more')];
    const sections = () => [...document.querySelectorAll('.commits .section')].map((s) => s.textContent);
    deliver({ ...state, sides: [side([commit('c'), commit('b')], 805, 5), side([commit('z', true)], 804, 800)] });
    expect(document.querySelector('.summary')!.textContent).toBe('805 commits to push');
    expect(notes()[0]).toContain('800 of 805');
    expect(notes()[1]).toContain('(804)');
    expect(notes()[1]).toContain('Changes that your branch does not have: 4');
    expect(sections()).toEqual(['2 of 805 commits', 'Only on origin/feature · 1 of 804 commits']);
    press('ArrowDown');
    sent.length = 0;
    more()[1].focus();
    more()[1].click();
    more()[1].click();
    press('Enter');
    expect(sent).toEqual([{ type: 'more', side: 1 }]);
    deliver({ type: 'commits', side: 1, commits: [commit('y'), commit('x')] });
    expect([...document.querySelectorAll('.commit')].map((r) => r.getAttribute('data-hash'))).toEqual(['c', 'b', 'z', 'y', 'x']);
    expect(sections()[1]).toBe('Only on origin/feature · 3 of 804 commits');
    expect([document.querySelector('.row.selected')?.getAttribute('data-hash'), document.activeElement]).toEqual(['c', more()[1]]);
    expect(sent).toHaveLength(1);
  });

  it('does not push with Enter held down, nor when more commits come while another remote is read', () => {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true }));
    const choices = ['fork', 'origin'].map((remote) => ({ branch: 'feature', remote, isNew: true, setUpstream: true }));
    deliver({ ...state, choices, sides: [side([commit('c')], 2), none] });
    sent.length = 0;
    const select = document.querySelector('select')!;
    select.value = 'fork';
    select.dispatchEvent(new Event('change'));
    deliver({ type: 'commits', side: 0, commits: [commit('b')] });
    expect([button('push').disabled, document.querySelector('select')!.value, document.querySelectorAll('.commit').length]).toEqual([true, 'fork', 2]);
    expect(sent).toEqual([{ type: 'remote', remote: 'fork' }]);
  });

  it('has nothing to push, except a new branch', () => {
    deliver({ ...state, sides: [none, none] });
    expect([button('push').disabled, button('force').disabled]).toEqual([true, true]);
    deliver({ ...state, sides: [none, none], isNew: true });
    expect(button('push').disabled).toBe(false);
  });
});

describe('pushTarget', () => {
  const branch = (name: string, upstream?: string) => ({ name, remote: name.startsWith('origin/'), upstream, ahead: 0, behind: 0, date: 0 });

  it('is the remote branch of the same name, whatever the branch follows', () => {
    expect(pushTarget('feature', 'origin', [branch('feature', 'origin/feature'), branch('origin/feature')])).toEqual({ branch: 'feature', remote: 'origin', isNew: false, setUpstream: false });
    expect(pushTarget('feature', 'origin', [branch('feature', 'origin/develop'), branch('origin/develop')])).toEqual({ branch: 'feature', remote: 'origin', isNew: true, setUpstream: false, follows: 'origin/develop' });
    expect(pushTarget('feature', 'origin', [branch('feature')])).toEqual({ branch: 'feature', remote: 'origin', isNew: true, setUpstream: true });
  });

  it('suggests origin when there are several remotes, and offers no choice for one', () => {
    const branches = [branch('feature'), branch('origin/feature')];
    const target = firstPushTarget('feature', ['fork', 'origin'], branches);
    expect([target.remote, target.isNew]).toEqual(['origin', false]);
    expect(target.choices?.map(({ remote, isNew }) => [remote, isNew])).toEqual([
      ['fork', true],
      ['origin', false],
    ]);
    expect(firstPushTarget('feature', ['fork', 'mirror'], branches).remote).toBe('fork');
    expect(firstPushTarget('feature', ['fork'], branches)).toEqual(pushTarget('feature', 'fork', branches));
  });
});
