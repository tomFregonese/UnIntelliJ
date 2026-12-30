import * as assert from 'node:assert';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { newDataSource } from '../../src/database/dataSourceLogic';
import type { UnIntelliJApi } from '../../src/extension';
import type { MenuRow, RowGroup } from '../../src/menu/menuProtocol';
import type { SavedConfigData } from '../../src/run/runConfigLogic';
import { isSupported, type ModalWindows } from '../../src/window/modalWindows';

suite('run configurations menu', function () {
  this.timeout(30000);
  const name = `.tmp-run-${Date.now()}`;
  const root = vscode.Uri.joinPath(vscode.workspace.workspaceFolders![0].uri, name).fsPath;
  const script: SavedConfigData = { kind: 'sql', id: 'saved:test', name: 'wipe', file: '/sql/wipe.sql', sourceId: '', database: '', schema: '' };
  let windows: ModalWindows;
  let run: UnIntelliJApi['run'];
  /** What the pages are sent, played by the test, and how it answers the last one. */
  let sent: { type: string; groups?: RowGroup[]; buttons?: string[] }[];
  let tell: (message: unknown) => void;

  const eventually = async (what: string, condition: () => unknown) => {
    for (let i = 0; i < 200; i++) {
      if (await condition()) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.fail(`never: ${what}`);
  };
  const rows = () => sent[0].groups!.flatMap((group) => group.rows);
  const buttons = (row: MenuRow | undefined) => row?.buttons?.map((button) => button?.label);
  /** In an object: a promise returned as such would be waited for. */
  const show = async (command: string) => {
    sent = [];
    const done = Promise.resolve(vscode.commands.executeCommand(command));
    await eventually('the menu is filled', () => sent.length === 1);
    return { done };
  };

  suiteSetup(async function () {
    if (!isSupported()) {
      this.skip();
    }
    const api = await vscode.extensions.getExtension<UnIntelliJApi>('TomFregonese.UnIntelliJ')!.activate();
    run = api.run;
    windows = api.searchEverywhere['windows']!['windows'];
    mkdirSync(root);
    writeFileSync(join(root, 'package.json'), '{\n  "name": "shop-run",\n  "scripts": {\n    "hello": "echo hello",\n    "wait": "node -e \\"setTimeout(() => 0, 60000)\\""\n  }\n}\n');
    writeFileSync(join(root, 'Shop.launch'), '<launchConfiguration type="org.eclipse.m2e.Maven2LaunchConfigurationType"><stringAttribute key="M2_GOALS" value="verify"/></launchConfiguration>');
    windows.open = async (_uri, _key, _size, attach) => {
      let closed: () => void = () => undefined;
      attach({
        webview: { cspSource: '', asWebviewUri: (uri: vscode.Uri) => uri, onDidReceiveMessage: (listener: typeof tell) => (tell = listener), postMessage: async (message: (typeof sent)[number]) => sent.push(message) },
        onDidDispose: (listener: () => void) => (closed = listener),
        dispose: () => closed(),
      } as unknown as vscode.WebviewPanel);
      tell({ type: 'ready', height: 800 });
    };
    await run['saved'].set([script]);
  });

  suiteTeardown(async () => {
    if (run) {
      delete (windows as unknown as { open?: unknown }).open;
      await run['saved'].set([]);
      rmSync(root, { recursive: true, force: true });
      await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    }
  });

  test('each row has the buttons and the actions that make sense for it', async () => {
    const { done } = await show('unintellij.run.selectConfiguration');
    const find = (label: string) => rows().findIndex((row) => row.label === label);
    const actions = async (label: string) => {
      tell({ type: 'submenu', row: find(label) });
      await eventually('the submenu is filled', () => sent.length === 2);
      return sent.pop()!.groups!.flatMap((group) => group.rows.map((row) => row.label));
    };
    assert.deepStrictEqual(buttons(rows()[find('wipe')]), ['Run']);
    assert.deepStrictEqual(await actions('wipe'), ['Edit…', 'Delete…', 'Pin']);
    assert.deepStrictEqual(buttons(rows()[find('shop-run › hello')]), ['Run', 'Debug']);
    assert.deepStrictEqual(await actions('shop-run › hello'), ['Edit…', 'Pin']);
    assert.deepStrictEqual(await actions('Shop'), ['Edit…', 'Pin']);
    assert.strictEqual(rows().at(-1)!.label, 'Edit Configurations…');
    tell({ type: 'close' });
    await done;
  });

  test('Pin keeps the menu open and puts the configuration first; Unpin takes it back', async () => {
    const { done } = await show('unintellij.run.selectConfiguration');
    const pin = async (row: number) => {
      tell({ type: 'submenu', row });
      await eventually('the submenu is there', () => sent.at(-1)!.type === 'submenu');
      const sub = sent.at(-1)!.groups![0].rows.length - 1;
      tell({ type: 'run', row, sub });
      await eventually('the menu is updated', () => sent.at(-1)!.type === 'update');
      return sent.at(-1)!.groups!;
    };
    const pinned = await pin(rows().findIndex((row) => row.label === 'wipe'));
    assert.deepStrictEqual([pinned[0].label, pinned[0].rows.map((row) => row.label), pinned[0].rows[0].selected], ['Pinned', ['wipe'], true]);
    assert.ok((await pin(0)).every((group) => group.label !== 'Pinned'));
    tell({ type: 'close' });
    await done;
  });

  test('Debug… has no database script', async () => {
    const { done } = await show('unintellij.debugAnything');
    assert.ok(!rows().some((row) => row.label === 'wipe'));
    tell({ type: 'close' });
    await done;
  });

  test('a row selects its configuration without running it, and Edit opens the file that has it', async () => {
    const hello = () => rows().findIndex((row) => row.label === 'shop-run › hello');
    const first = await show('unintellij.run.selectConfiguration');
    tell({ type: 'run', row: hello() });
    await first.done;
    assert.strictEqual(run['selected']?.name, 'shop-run › hello');
    assert.strictEqual(run['running'].size, 0);
    const second = await show('unintellij.run.selectConfiguration');
    assert.ok(rows()[hello()].selected);
    tell({ type: 'key', row: hello(), key: 'F4' });
    await second.done;
    const editor = vscode.window.activeTextEditor!;
    assert.deepStrictEqual([editor.document.uri.fsPath, editor.selection.active.line], [vscode.Uri.file(join(root, 'package.json')).fsPath, 3]);
  });

  test('Run on a row starts it and selects it', async () => {
    const ended = new Promise<string>((resolve) => {
      const listener = vscode.tasks.onDidEndTask(({ execution }) => {
        listener.dispose();
        resolve(execution.task.name);
      });
    });
    const { done } = await show('unintellij.run.selectConfiguration');
    tell({ type: 'button', row: rows().findIndex((row) => row.label === 'shop-run › hello'), button: 0 });
    await done;
    assert.strictEqual(await ended, 'shop-run › hello');
    assert.strictEqual(run['selected']?.name, 'shop-run › hello');
    assert.strictEqual(run['history'][0], run['selected'].id);
  });

  test('a configuration that runs has a Stop button, which ends it', async () => {
    const wait = () => rows().findIndex((row) => row.label === 'shop-run › wait');
    const first = await show('unintellij.run.selectConfiguration');
    tell({ type: 'button', row: wait(), button: 0 });
    await first.done;
    await eventually('it runs', () => run['running'].size === 1);
    const second = await show('unintellij.run.selectConfiguration');
    assert.deepStrictEqual(buttons(rows()[wait()]), ['Run', 'Stop', 'Debug']);
    const ended = new Promise<void>((resolve) => {
      const listener = vscode.tasks.onDidEndTask(() => {
        listener.dispose();
        resolve();
      });
    });
    tell({ type: 'button', row: wait(), button: 1 });
    await second.done;
    await ended;
    assert.strictEqual(run['running'].size, 0);
  });

  test('a script is read from the project folder, and its dates are shown as the database writes them', async () => {
    const scripts = run['scripts'];
    const { store, connections, results } = { store: scripts['store'], connections: scripts['connections'], results: scripts['results'] };
    writeFileSync(join(root, 'dates.sql'), 'SELECT day FROM orders;\n');
    const source = { ...newDataSource('dates', []), name: 'dates' };
    store.get = () => source;
    connections.dedicated = async () => ({
      query: async (_sql, _values, rawText) => ({ columns: ['day'], rows: [[rawText ? '2024-05-01 09:14:00' : new Date(2024, 4, 1, 9, 14)]], rowCount: 1, command: 'SELECT' }),
      cancel: async () => undefined,
      close: async () => undefined,
    });
    try {
      await scripts.run({ ...script, id: 'saved:dates', file: `${name}/dates.sql`, sourceId: source.id }, new vscode.CancellationTokenSource().token, () => undefined);
      const { tab } = results['tabs'].find((state) => state.script?.key === 'saved:dates')!;
      assert.deepStrictEqual([tab.error, tab.rows], [undefined, [['2024-05-01 09:14:00']]]);
    } finally {
      delete (store as unknown as { get?: unknown }).get;
      delete (connections as unknown as { dedicated?: unknown }).dedicated;
    }
  });

  test('a script that cannot be read is over at once, while its message is still shown', async () => {
    const over = run['scripts'].run({ ...script, file: 'missing.sql' }, new vscode.CancellationTokenSource().token, () => undefined).then(() => 'over');
    assert.strictEqual(await Promise.race([over, new Promise((resolve) => setTimeout(() => resolve('waiting'), 2000))]), 'over');
  });

  test('Delete asks first, and only then deletes', async () => {
    const remove = async (answer: object) => {
      const { done } = await show('unintellij.run.selectConfiguration');
      tell({ type: 'key', row: rows().findIndex((row) => row.label === 'wipe'), key: 'Delete' });
      await eventually('the question is asked', () => sent.length === 2);
      assert.deepStrictEqual(sent[1].buttons, ['Delete']);
      tell(answer);
      await done;
    };
    await remove({ type: 'close' });
    assert.deepStrictEqual(run['saved'].all, [script]);
    await run['state'].update('run.pinned', [script.id]);
    await remove({ type: 'submit', button: 0, values: {} });
    assert.deepStrictEqual(run['saved'].all, []);
    assert.deepStrictEqual(run['pinned'], []);
  });
});
