import * as assert from 'node:assert';
import * as vscode from 'vscode';
import { askText } from '../../src/dialog/dialog';
import type { UnIntelliJApi } from '../../src/extension';
import { EarlyTyping } from '../../src/window/earlyTyping';
import { isSupported, type ModalWindows } from '../../src/window/modalWindows';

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
