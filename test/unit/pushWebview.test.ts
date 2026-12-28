// @vitest-environment jsdom
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pushTarget, type FromPushPage, type PushCommit, type PushState, type ToPushPage } from '../../src/vcs/pushProtocol';
import type { PageMessage } from '../../src/window/pageMessage';

const sent: (FromPushPage | PageMessage)[] = [];
(globalThis as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: (m: FromPushPage | PageMessage) => sent.push(m) });
(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
  observe(): void {}
};
Element.prototype.scrollIntoView = () => undefined;

const commit = (hash: string, known = false): PushCommit => ({ hash, subject: `Commit ${hash}`, author: 'Dev', relativeDate: 'today', known });
const state: PushState = { type: 'state', branch: 'feature', remote: 'origin', isNew: false, setUpstream: false, outgoing: [commit('c'), commit('b', true), commit('a', true)], incoming: [commit('z', true)], more: false };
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
    deliver({ ...state, incoming: [commit('y'), commit('z', true)] });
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

  it('pushes with Enter, forces only with its button, cancels with Escape', () => {
    press('Enter');
    button('force').click();
    press('Escape');
    expect(sent).toEqual([{ type: 'push' }, { type: 'force' }, { type: 'close' }]);
  });

  it('has nothing to push, except a new branch', () => {
    deliver({ ...state, outgoing: [], incoming: [] });
    expect([button('push').disabled, button('force').disabled]).toEqual([true, true]);
    deliver({ ...state, outgoing: [], incoming: [], isNew: true });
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
});
