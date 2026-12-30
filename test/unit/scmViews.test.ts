import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LogOutputChannel, Memento } from 'vscode';

const { handlers, native, shown } = vi.hoisted(() => ({ handlers: new Map<string, () => unknown>(), native: new Map<string, () => unknown>(), shown: new Set<string>() }));
vi.mock('vscode', () => ({
  commands: {
    // Like VS Code: the latest handler wins, and the one it replaced is back once it is disposed.
    registerCommand: (id: string, handler: () => unknown) => {
      handlers.set(id, handler);
      return { dispose: () => handlers.delete(id) };
    },
    executeCommand: async (id: string) => (handlers.get(id) ?? native.get(id))?.(),
    getCommands: async () => [...native.keys()],
  },
}));

import * as vscode from 'vscode';
import { NativeScmViews } from '../../src/vcs/scmViews';

const CHANGES = 'workbench.scm';
const GRAPH = 'workbench.scm.history';
const COMMIT = 'unintellij.commit';

const memento = (): Memento => {
  const values = new Map<string, unknown>();
  return { keys: () => [...values.keys()], get: (key: string, byDefault?: unknown) => values.get(key) ?? byDefault, update: async (key: string, value: unknown) => void values.set(key, value) } as Memento;
};
const log = { warn: vi.fn() } as unknown as LogOutputChannel;

describe('NativeScmViews', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    handlers.clear();
    native.clear();
    shown.clear();
    for (const view of [CHANGES, GRAPH, COMMIT]) {
      native.set(`${view}.focus`, () => shown.add(view));
      native.set(`${view}.removeView`, () => shown.delete(view));
      native.set(`${view}.toggleVisibility`, () => (shown.has(view) ? shown.delete(view) : shown.add(view)));
    }
    native.set('workbench.view.scm', () => shown.add(CHANGES));
  });
  afterEach(() => vi.useRealTimers());

  it('opens the Commit tool window when Git asks for its own view', async () => {
    new NativeScmViews(memento(), log);
    await vscode.commands.executeCommand('workbench.view.scm');
    expect([...shown]).toEqual([COMMIT]);
  });

  it('shows both views again on demand, and leaves them alone from then on', async () => {
    const state = memento();
    const views = new NativeScmViews(state, log);
    await views.show();
    expect([...shown].sort()).toEqual([CHANGES, GRAPH]);

    shown.clear();
    await vscode.commands.executeCommand('workbench.view.scm');
    expect([...shown]).toEqual([CHANGES]);

    shown.clear();
    new NativeScmViews(state, log); // the next start
    await vscode.commands.executeCommand('workbench.view.scm');
    expect([...shown]).toEqual([CHANGES]);
  });

  it('does not hide again the views given back while it was hiding them', async () => {
    const views = new NativeScmViews(memento(), log);
    shown.add(CHANGES).add(GRAPH);
    const hiding = views.onCommitViewVisible();
    await vi.advanceTimersByTimeAsync(300);
    expect([...shown]).toEqual([]);
    await views.restore();
    await vi.runAllTimersAsync();
    await hiding;
    expect([...shown].sort()).toEqual([CHANGES, GRAPH]);
  });
});
