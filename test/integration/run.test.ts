import * as assert from 'node:assert';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as vscode from 'vscode';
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
    writeFileSync(join(root, 'package.json'), '{\n  "name": "shop-run",\n  "scripts": {\n    "hello": "echo hello"\n  }\n}\n');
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

  test('each row has the buttons that make sense for it', async () => {
    const { done } = await show('unintellij.run.selectConfiguration');
    const find = (label: string) => rows().find((row) => row.label === label);
    assert.deepStrictEqual(buttons(find('wipe')), ['Run', undefined, 'Edit', 'Delete']);
    assert.deepStrictEqual(buttons(find('shop-run › hello')), ['Run', 'Debug', 'Edit', undefined]);
    assert.deepStrictEqual(buttons(find('Shop')), ['Run', 'Debug', 'Edit', undefined]);
    assert.strictEqual(rows().filter((row) => row.selected).length, 1);
    assert.strictEqual(rows().at(-1)!.label, 'Edit Configurations…');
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
    tell({ type: 'button', row: hello(), button: 2 });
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
  });

  test('Delete asks first, and only then deletes', async () => {
    const remove = async (answer: object) => {
      const { done } = await show('unintellij.run.selectConfiguration');
      tell({ type: 'button', row: rows().findIndex((row) => row.label === 'wipe'), button: 3 });
      await eventually('the question is asked', () => sent.length === 2);
      assert.deepStrictEqual(sent[1].buttons, ['Delete']);
      tell(answer);
      await done;
    };
    await remove({ type: 'close' });
    assert.deepStrictEqual(run['saved'].all, [script]);
    await remove({ type: 'submit', button: 0, values: {} });
    assert.deepStrictEqual(run['saved'].all, []);
  });
});
