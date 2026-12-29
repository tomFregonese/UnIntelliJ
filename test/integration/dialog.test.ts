import * as assert from 'node:assert';
import * as vscode from 'vscode';
import { choose, confirm } from '../../src/dialog/confirm';
import { askText } from '../../src/dialog/dialog';
import type { UnIntelliJApi } from '../../src/extension';
import { EarlyTyping } from '../../src/window/earlyTyping';
import { isSupported, ModalPage, type ModalWindows } from '../../src/window/modalWindows';

suite('dialogs', function () {
  this.timeout(20000);
  let windows: ModalWindows;
  const pages = () => vscode.window.tabGroups.all.flatMap((group) => group.tabs).filter(({ input }) => input instanceof vscode.TabInputCustom && input.uri.path.includes('/dialog-'));
  const question = { title: 'Rename File', label: 'New name', value: 'Order.java', selection: [0, 5] as [number, number], validate: (value: string) => (value.includes(' ') ? 'No space' : undefined), button: 'Rename' };
  const eventually = async (what: string, condition: () => unknown) => {
    for (let i = 0; i < 100; i++) {
      if (await condition()) {
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.fail(`never: ${what}`);
  };

  suiteSetup(async () => {
    const api = await vscode.extensions.getExtension<UnIntelliJApi>('TomFregonese.UnIntelliJ')!.activate();
    windows = api.searchEverywhere['windows']!['windows'];
  });

  test('letters and Enter typed while it opens answer it, and the editor is back', async function () {
    if (!isSupported()) {
      this.skip();
    }
    const document = await vscode.workspace.openTextDocument({ content: 'behind' });
    await vscode.window.showTextDocument(document);
    const answer = askText(windows, { ...question, checkbox: { label: 'Look', checked: true } });
    EarlyTyping.type('C');
    EarlyTyping.type('a');
    EarlyTyping['current']!['on'].accept();
    assert.deepStrictEqual(await answer, { text: 'Ca.java', checked: true });
    assert.strictEqual(pages().length, 0);
    assert.strictEqual(vscode.window.activeTextEditor?.document, document);
  });

  test('stays open on a wrong text, and closing it answers nothing', async function () {
    if (!isSupported()) {
      this.skip();
    }
    const answer = askText(windows, question);
    EarlyTyping.type(' ');
    EarlyTyping['current']!['on'].accept();
    await eventually('the page took over', () => pages().length === 1 && EarlyTyping['current'] === undefined);
    await vscode.window.tabGroups.close(pages());
    assert.strictEqual(await answer, undefined);
  });

  suite('confirmations', () => {
    const asked = { title: 'Force Push', question: 'Force push?', detail: 'Commits will be lost.', button: 'Force Push', irreversible: true };
    const { prototype } = ModalPage;
    const receive = prototype['receive'];
    let page: { receive(message: unknown): void } | undefined;
    /** Gives the extension a message as if the page had sent it. */
    const send = async (message: unknown) => {
      await eventually('the page started', () => page);
      page!.receive(message);
    };

    setup(function () {
      if (!isSupported()) {
        this.skip();
      }
      page = undefined;
      prototype['receive'] = function (message) {
        receive.call(this, message);
        page ??= this as unknown as typeof page;
      };
    });
    teardown(() => {
      prototype['receive'] = receive;
    });

    test('are true only for the button', async () => {
      const answer = confirm(windows, asked);
      await send({ type: 'submit', button: 0, values: {} });
      assert.strictEqual(await answer, true);
    });

    test('are refused when the window is closed, by the page or by VS Code', async () => {
      const escaped = confirm(windows, asked);
      await send({ type: 'close' });
      assert.strictEqual(await escaped, false);
      page = undefined;
      await eventually('it is closed', () => pages().length === 0);
      const closed = choose(windows, { ...asked, buttons: ['A', 'B'] });
      await eventually('the page started', () => page);
      await vscode.window.tabGroups.close(pages());
      assert.strictEqual(await closed, undefined);
    });

    test('are not given by a message that is not an answer', async () => {
      const answer = confirm(windows, asked);
      for (const message of [{ type: 'other' }, { type: 'other', button: 0 }, { type: 'submit' }, { type: 'submit', button: 1 }, { type: 'submit', button: 'length' }, { type: 'submit', button: '0' }]) {
        await send(message);
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.strictEqual(pages().length, 1);
      await send({ type: 'close' });
      assert.strictEqual(await answer, false);
    });
  });

  test('VS Code asks the confirmation where the window does not open', async () => {
    const { showWarningMessage } = vscode.window;
    const calls: unknown[][] = [];
    const answers = [undefined, 'Delete'];
    (vscode.window as { showWarningMessage: unknown }).showWarningMessage = async (...args: unknown[]) => {
      calls.push(args);
      return answers.shift();
    };
    windows.open = () => Promise.reject(new Error('no such command'));
    try {
      const question = { title: 'Delete', question: 'Delete it?', detail: 'For good.', button: 'Delete' };
      assert.strictEqual(await confirm(windows, question), false);
      assert.strictEqual(await confirm(windows, question), true);
      assert.deepStrictEqual(calls, Array(2).fill(['Delete it?', { modal: true, detail: 'For good.' }, 'Delete']));
    } finally {
      (vscode.window as { showWarningMessage: unknown }).showWarningMessage = showWarningMessage;
      delete (windows as unknown as { open?: unknown }).open;
      windows['failures'] = 0;
    }
  });

  test('an input box takes its place, with what was typed, where it does not open', async () => {
    windows.open = () => new Promise((_resolve, reject) => setTimeout(() => reject(new Error('no such command')), 100));
    try {
      let answer: Awaited<ReturnType<typeof askText>>;
      void askText(windows, question).then((given) => (answer = given));
      if (isSupported()) {
        EarlyTyping.type('C');
        await eventually('the window gave up', () => EarlyTyping['current'] === undefined);
      }
      await eventually('the input box answers', async () => {
        await vscode.commands.executeCommand('workbench.action.acceptSelectedQuickOpenItem');
        return answer !== undefined;
      });
      assert.deepStrictEqual(answer, { text: isSupported() ? 'C.java' : 'Order.java', checked: false });
    } finally {
      delete (windows as unknown as { open?: unknown }).open;
      windows['failures'] = 0;
    }
  });
});
