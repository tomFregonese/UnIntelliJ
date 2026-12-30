import * as assert from 'node:assert';
import * as vscode from 'vscode';
import { type DataSource, newDataSource, shownDatabases, visibleSchemas } from '../../src/database/dataSourceLogic';
import { askDestination, askNewFolder } from '../../src/database/folderDialogs';
import { chooseDatabases, chooseSchemas, type ShownServer } from '../../src/database/shownPick';
import { pickTarget } from '../../src/database/sourcePick';
import type { UnIntelliJApi } from '../../src/extension';
import type { MenuRow, RowGroup } from '../../src/menu/menuProtocol';
import { isSupported, type ModalWindows } from '../../src/window/modalWindows';

suite('database choices', function () {
  this.timeout(30000);
  type Sent = { type: string; groups?: RowGroup[]; rows?: MenuRow[] | number[]; row?: number; error?: string; name?: string };
  let windows: ModalWindows;
  /** What the page is sent, played by the test, and how it answers. */
  let sent: Sent[];
  let tell: (message: unknown) => void;

  const last = async (type: string, count = 1): Promise<Sent> => {
    for (let i = 0; i < 200; i++) {
      const found = sent.filter((message) => message.type === type);
      if (found.length >= count) {
        return found[count - 1];
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.fail(`never sent: ${type}`);
  };
  const names = (message: Sent) => (message.rows as MenuRow[]).map(({ label, checked }) => (checked === undefined ? label : `${checked ? '+' : '-'}${label}`));

  const local: DataSource = { ...newDataSource('a', []), name: 'local' };
  const server: DataSource = { ...newDataSource('b', []), name: 'server', databases: ['app', 'stats'], schemaFilter: { app: ['shop'] } };

  suiteSetup(async function () {
    if (!isSupported()) {
      this.skip();
    }
    const api = await vscode.extensions.getExtension<UnIntelliJApi>('TomFregonese.UnIntelliJ')!.activate();
    windows = api.searchEverywhere['windows']!['windows'];
    windows.open = async (_uri, _key, _size, attach) => {
      let closed: () => void = () => undefined;
      attach({
        webview: { cspSource: '', asWebviewUri: (uri: vscode.Uri) => uri, onDidReceiveMessage: (listener: typeof tell) => (tell = listener), postMessage: async (message: Sent) => sent.push(message) },
        onDidDispose: (listener: () => void) => (closed = listener),
        dispose: () => closed(),
      } as unknown as vscode.WebviewPanel);
      tell({ type: 'ready', height: 800 });
    };
  });
  setup(() => (sent = []));
  suiteTeardown(() => {
    if (windows) {
      delete (windows as unknown as { open?: unknown }).open;
    }
  });

  test('source, database and schema are chosen in one tree, and a server that does not answer stops nothing', async () => {
    const schemas = async (source: DataSource) => {
      if (source.id === 'a') {
        throw new AggregateError([new Error('connect ECONNREFUSED')], '');
      }
      return [`${source.database}_1`, `${source.database}_2`];
    };
    const choice = pickTarget(windows, [local, server], { title: 'SQL', schemas });
    const rows = (await last('menu')).groups![0].rows;
    assert.deepStrictEqual(rows.map(({ label, inert }) => [label, inert]), [['local', false], ['server', true]]);
    tell({ type: 'children', row: 0 });
    assert.strictEqual((await last('children')).error, 'connect ECONNREFUSED');
    tell({ type: 'children', row: 1 });
    assert.deepStrictEqual(names(await last('children', 2)), ['app', 'stats']); // rows 2 and 3
    tell({ type: 'children', row: 3 });
    assert.deepStrictEqual(names(await last('children', 3)), ['stats_1', 'stats_2']); // rows 4 and 5
    tell({ type: 'run', row: 5 });
    const target = await choice;
    assert.deepStrictEqual([target?.source.id, target?.source.database, target?.schema], ['b', 'stats', 'stats_2']);
  });

  test('where the window does not open, lists follow one another', async () => {
    const { open } = windows;
    windows.open = () => Promise.reject(new Error('no such command'));
    try {
      let target: Awaited<ReturnType<typeof pickTarget>>;
      void pickTarget(windows, [server], { title: 'SQL', schemas: async () => ['shop'] }).then((chosen) => (target = chosen));
      for (let i = 0; i < 100 && !target; i++) {
        await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.deepStrictEqual([target?.source.id, target?.source.database, target?.schema], ['b', 'app', 'shop']);
    } finally {
      windows.open = open;
      windows['failures'] = 0;
    }
  });

  suite('what is shown', () => {
    let source: DataSource;
    const shown = (): ShownServer => ({
      source,
      databases: async () => ['app', 'postgres', 'stats'],
      schemas: async () => ['public', 'audit', 'shop'],
      change: async (change) => void (source = change(source)),
    });
    const settled = () => new Promise((resolve) => setTimeout(resolve, 20));
    setup(() => (source = server));

    test('boxes are applied at once, and a schema checked shows its database', async () => {
      const done = chooseDatabases(windows, shown());
      tell({ type: 'children', row: 0 });
      assert.deepStrictEqual(names(await last('children')), ['-All databases', '+app', '-postgres', '+stats']); // rows 1 to 4
      tell({ type: 'check', row: 4 });
      await settled();
      assert.deepStrictEqual(shownDatabases(source), ['app']);
      tell({ type: 'children', row: 3 });
      assert.deepStrictEqual(names(await last('children', 2)), ['+All schemas', '+public', '+audit', '+shop']); // rows 5 to 8
      tell({ type: 'check', row: 7 });
      assert.deepStrictEqual((await last('checked', 2)).rows, [2, 3, 6, 8]);
      await settled();
      assert.deepStrictEqual([shownDatabases(source), visibleSchemas(source, 'postgres'), visibleSchemas(source, 'app')], [['app', 'postgres'], ['public', 'shop'], ['shop']]);
      tell({ type: 'close' });
      await done;
    });

    test('all the schemas are unchecked together, to keep one', async () => {
      source = { ...server, schemaFilter: undefined };
      const done = chooseSchemas(windows, shown(), 'app');
      tell({ type: 'children', row: 0 });
      await last('children');
      tell({ type: 'check', row: 1 });
      assert.deepStrictEqual((await last('checked')).rows, []);
      tell({ type: 'check', row: 3 });
      await settled();
      assert.deepStrictEqual(visibleSchemas(source, 'app'), ['audit']);
      tell({ type: 'close' });
      await done;
    });
  });

  test('a folder is created with its data sources, at least one', async () => {
    const choice = askNewFolder(windows, [local, server], ['work']);
    await last('dialog');
    tell({ type: 'submit', button: 0, values: { name: 'eu/prod', 'source a': false, 'source b': false } });
    const errors = [await last('error'), await last('error', 2)];
    assert.ok(errors.find(({ name }) => name === 'sources')?.error);
    tell({ type: 'submit', button: 0, values: { name: 'eu/prod', 'source a': false, 'source b': true } });
    assert.deepStrictEqual(await choice, { path: ['work', 'eu', 'prod'], ids: ['b'] });
  });

  test('something moves to a folder, or out of all of them', async () => {
    for (const [row, path] of [[0, []], [1, ['work', 'eu']]] as const) {
      sent = [];
      const choice = askDestination(windows, 'local', ['home'], [['work', 'eu']]);
      const menu = await last('menu');
      assert.deepStrictEqual(menu.groups!.flatMap(({ rows }) => rows.map(({ detail }) => detail)), [undefined, 'work', undefined]);
      tell({ type: 'run', row });
      assert.deepStrictEqual(await choice, path);
    }
  });
});
