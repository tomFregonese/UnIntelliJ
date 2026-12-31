// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConsoleAction, FromGitLog } from '../../src/vcs/gitLogProtocol';
import { ConsoleTab, HIDE_AFTER_MS } from '../../src/webview/gitConsole';

const action = (patch: Partial<ConsoleAction> = {}): ConsoleAction => ({ id: 1, title: 'Pushing main', silent: false, state: 'running', time: '10:00:00', canCancel: true, from: 0, lines: [{ kind: 'command', text: 'git push' }, { kind: 'output', text: '10%' }], ...patch });
const done = action({ state: 'done', duration: '2 s', canCancel: false, from: 2, lines: [] });
const shown = () => !document.getElementById('console')!.hidden;
const lines = () => [...document.querySelectorAll('.line')].map((l) => l.textContent);
const click = (selector: string) => document.querySelector<HTMLElement>(selector)!.dispatchEvent(new MouseEvent('click', { bubbles: true }));

describe('Console tab', () => {
  let sent: FromGitLog[];
  let tab: ConsoleTab;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div id="tabs" hidden></div><div id="app"></div><div id="console" hidden></div>';
    sent = [];
    tab = new ConsoleTab((message) => sent.push(message));
  });

  it('is only there once asked for, and follows the output', () => {
    tab.receive([action()], false);
    expect(shown()).toBe(false);
    tab.receive([action()], true);
    expect(shown()).toBe(true);
    tab.receive([action({ from: 1, lines: [{ kind: 'output', text: '100%' }, { kind: 'output', text: 'To origin' }] })], false);
    expect(lines()).toEqual(['git push', '100%', 'To origin']);
    click('.action-cancel');
    expect(sent).toEqual([{ type: 'cancelAction', id: 1 }]);
  });

  it('goes away after an action that went well', () => {
    tab.receive([action()], true);
    tab.receive([done], false);
    expect(shown()).toBe(true);
    vi.advanceTimersByTime(HIDE_AFTER_MS);
    expect(shown()).toBe(false);
    expect(sent).toEqual([{ type: 'consoleClosed' }]);
  });

  it('stays while it is read, on a failure, and when opened afterwards', () => {
    tab.receive([action()], true);
    document.getElementById('console')!.dispatchEvent(new MouseEvent('mousedown'));
    tab.receive([done], false);
    vi.advanceTimersByTime(HIDE_AFTER_MS * 2);
    expect(shown()).toBe(true);
    tab.receive([action()], true);
    tab.receive([{ ...done, state: 'failed' }], false);
    vi.advanceTimersByTime(HIDE_AFTER_MS * 2);
    expect(shown()).toBe(true);
    tab.receive([done], true);
    vi.advanceTimersByTime(HIDE_AFTER_MS * 2);
    expect(shown()).toBe(true);
  });

  it('stays for the next action, and Log closes it once nothing runs', () => {
    tab.receive([action()], true);
    tab.receive([done, action({ id: 2 })], false);
    vi.advanceTimersByTime(HIDE_AFTER_MS * 2);
    expect(shown()).toBe(true);
    click('.page-tab');
    expect(shown()).toBe(false);
    expect(document.getElementById('tabs')!.hidden).toBe(false);
    click('.page-tab:last-child');
    expect(shown()).toBe(true);
    tab.receive([{ ...done, id: 2 }], false);
    click('.page-tab');
    expect(document.getElementById('tabs')!.hidden).toBe(true);
  });
});
