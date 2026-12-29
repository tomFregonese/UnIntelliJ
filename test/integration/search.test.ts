import * as assert from 'node:assert';
import * as vscode from 'vscode';
import type { UnIntelliJApi } from '../../src/extension';
import type { SearchWindow, SearchWindows } from '../../src/search/searchWindow';

const EXTENSION_ID = 'TomFregonese.UnIntelliJ';
const labels = (items: vscode.QuickPickItem[]) => items.filter((i) => i.kind !== vscode.QuickPickItemKind.Separator).map((i) => i.label);

async function eventually<T>(produce: () => Promise<T>, accept: (value: T) => boolean, timeoutMs = 15000): Promise<T> {
  const start = Date.now();
  let value = await produce();
  while (!accept(value) && Date.now() - start < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    value = await produce();
  }
  return value;
}

suite('Search Everywhere', () => {
  let api: UnIntelliJApi;
  const workspace = () => vscode.workspace.workspaceFolders![0].uri;

  suiteSetup(async () => {
    api = await vscode.extensions.getExtension<UnIntelliJApi>(EXTENSION_ID)!.activate();
  });

  suiteTeardown(async () => {
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });

  test('Files: camel humps and abbreviations', async () => {
    const results = labels(await api.search('files', 'usrsvc'));
    assert.strictEqual(results[0], 'user.service.ts');
  });

  test('Files: directory fragments', async () => {
    assert.deepStrictEqual(labels(await api.search('files', 'app/user/card')), ['user-card.component.ts']);
    assert.deepStrictEqual(labels(await api.search('files', 'node/card')), []);
  });

  test('Files: excludes non-project items by default', async () => {
    assert.ok(!labels(await api.search('files', 'user-service-lib')).includes('user-service-lib.js'));
  });

  test('Files: includes non-project items when configured', async () => {
    const config = vscode.workspace.getConfiguration('unintellij');
    await config.update('searchEverywhere.includeNonProjectItems', true, vscode.ConfigurationTarget.Global);
    try {
      assert.ok(labels(await api.search('files', 'user-service-lib')).includes('user-service-lib.js'));
    } finally {
      await config.update('searchEverywhere.includeNonProjectItems', undefined, vscode.ConfigurationTarget.Global);
    }
  });

  test('Actions: IntelliJ action names with their shortcut', async () => {
    const [first] = await api.search('actions', 'reformat code');
    assert.strictEqual(first.label, 'Reformat Code');
    assert.ok(first.description, 'shortcut should be shown');
  });

  test('Actions: options can be toggled', async () => {
    const results = labels(await api.search('actions', 'soft wraps'));
    assert.match(results[0], /^Soft-Wraps: (ON|OFF)$/);
  });

  test('Text: finds occurrences with their location', async () => {
    const results = await api.search('text', 'findUser(');
    const descriptions = results.map((r) => r.description ?? '');
    assert.ok(descriptions.some((d) => /user\.service\.ts:9$/.test(d)), descriptions.join(', '));
    assert.ok(descriptions.some((d) => /user-card\.component\.ts:7$/.test(d)), descriptions.join(', '));
    assert.ok(!descriptions.some((d) => d.includes('node_modules')));
  });

  test('Classes: workspace symbols from the language server', async () => {
    // The TypeScript server needs an open file to load the project.
    await vscode.window.showTextDocument(vscode.Uri.joinPath(workspace(), 'src/app/user/user.service.ts'));
    const results = await eventually(
      () => api.search('classes', 'UsrSvc'),
      (items) => labels(items).includes('UserService'),
    );
    assert.strictEqual(labels(results)[0], 'UserService');
    assert.ok(!labels(results).includes('findUser'), 'Classes tab must not list methods');
  });

  test('All: recent files first when the query is empty', async () => {
    await vscode.window.showTextDocument(vscode.Uri.joinPath(workspace(), 'src/app/user/user-card.component.ts'));
    await vscode.window.showTextDocument(vscode.Uri.joinPath(workspace(), 'src/app/app.component.html'));
    const results = await eventually(
      () => api.search('all', ''),
      (items) => labels(items).includes('user-card.component.ts'),
      3000,
    );
    // The current file is excluded; the previous one comes first.
    assert.strictEqual(labels(results)[0], 'user-card.component.ts');
  });

  test('All: recent files whose name matches best come first, then the last opened', async () => {
    const popup = api.searchEverywhere;
    const file = (name: string) => ({ uri: vscode.Uri.joinPath(workspace(), 'src/app', name).toString(), edited: false });
    const history = popup['history'];
    const files = history.files;
    const recentRows = async (query: string) => {
      const rows = (await api.search('all', query)).filter((r) => r.kind !== vscode.QuickPickItemKind.Separator);
      return labels(rows);
    };
    try {
      history.files = () => ['audit-documents.component.html', 'UserDetailController.java', 'UserDataCleaner.java'].map(file);
      assert.deepStrictEqual((await recentRows('UDC')).slice(0, 3), ['UserDetailController.java', 'UserDataCleaner.java', 'audit-documents.component.html']);
      // Letters inside words only: the files and classes that start with them go first.
      history.files = () => ['audit-documents.sample.html'].map(file);
      const rows = await recentRows('US');
      assert.ok(rows.includes('audit-documents.sample.html'), rows.join(', '));
      assert.match(rows[0], /^user\W?service/i);
    } finally {
      history.files = files;
    }
  });

  test('All: groups results by kind', async () => {
    const results = await api.search('all', 'user');
    const separators = results.filter((r) => r.kind === vscode.QuickPickItemKind.Separator).map((r) => r.label);
    // Files already listed under Recent Files are not repeated, as in IntelliJ.
    assert.ok(separators.includes('Recent Files') && separators.includes('Classes') && separators.includes('Actions'), separators.join(', '));
  });

  test('All: a search replaced by the next one does not send it to the non-project items', async () => {
    const popup = api.searchEverywhere;
    const textItems = popup['textItems'].bind(popup);
    const wide: boolean[] = [];
    let second: Promise<void> | undefined;
    popup['textItems'] = (...args) => {
      wide.push(popup['includeNonProject']);
      const items = textItems(...args);
      // As when a language server answers late: a new search, which cancels this one. It has then no result, and
      // that does not mean that the project has none.
      if (wide.length === 1) {
        second = popup['update']();
      }
      return items;
    };
    popup.show('all', 'findUser(id: string)');
    try {
      await popup['update']();
      await second;
      // The popup may search once more by itself: the rows are those of the last search.
      const found = await eventually(async () => labels([...popup['quickPick']!.items]), (rows) => rows.includes('findUser(id: string): User | undefined {'));
      assert.ok(found.includes('findUser(id: string): User | undefined {'), found.join(', '));
      assert.deepStrictEqual([...new Set(wide)], [false]);
    } finally {
      delete (popup as unknown as { textItems?: unknown }).textItems;
      popup['quickPick']?.hide();
    }
  });

  test('All: code selected in a diff has its own place in the file first', async () => {
    const popup = api.searchEverywhere;
    const file = vscode.Uri.joinPath(workspace(), 'src/app/user/user.service.ts');
    const old = await vscode.workspace.openTextDocument({ content: 'old\n', language: 'typescript' });
    await vscode.commands.executeCommand('vscode.diff', old.uri, file);
    const editor = await eventually(async () => vscode.window.activeTextEditor, (e) => e?.document.uri.toString() === file.toString());
    editor!.selection = new vscode.Selection(8, 2, 8, 10);
    await eventually(async () => vscode.window.activeTextEditor!.selection.isEmpty, (empty) => !empty);
    popup.show('all');
    try {
      const [section, first] = await eventually(async () => popup['quickPick']!.items, (items) => items.length > 0);
      assert.deepStrictEqual([section.label, first.label], ['Selected Code', 'findUser(id: string): User | undefined {']);
      popup['quickPick']!.hide();
      await first.open!(false);
      assert.strictEqual(vscode.window.activeTextEditor!.selection.start.line, 8);
      assert.ok(vscode.window.tabGroups.activeTabGroup.activeTab!.input instanceof vscode.TabInputText);
    } finally {
      popup['quickPick']?.hide();
    }
  });

  test('opens in a window of its own, which closes on the file chosen and leaves nothing behind', async function () {
    const popup = api.searchEverywhere;
    const windows = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((tab) => tab.input instanceof vscode.TabInputCustom && tab.input.viewType === 'unintellij.searchEverywhere').length;
    if (!popup['windows']!.create({ switchTab: () => undefined, cycleTab: () => undefined, setNonProject: () => undefined, find: () => undefined }, () => undefined)) {
      this.skip(); // before VS Code 1.113: Quick Pick
    }
    await vscode.window.showTextDocument(vscode.Uri.joinPath(workspace(), 'src/app/app.component.html'));
    popup.show('files', 'usrsvc');
    const page = popup['quickPick'] as SearchWindow;
    await eventually(async () => page['ready'] && labels([...page.items]).includes('user.service.ts'), Boolean);
    assert.strictEqual(windows(), 1);
    page['onMessage']({ type: 'accept', version: page['version'], index: page.items.findIndex((i) => i.label === 'user.service.ts'), toSide: false });
    const opened = await eventually(async () => vscode.window.activeTextEditor?.document.uri.path ?? '', (path) => path.endsWith('/user.service.ts'));
    assert.ok(opened.endsWith('/user.service.ts'), opened);
    assert.strictEqual(windows(), 0);
    assert.strictEqual(popup.visible, false);
    await new Promise((resolve) => setTimeout(resolve, 500));
    await vscode.commands.executeCommand('workbench.action.reopenClosedEditor');
    assert.strictEqual(windows(), 0, 'Reopen Closed Tab must not bring the search back');
  });

  test('Show Usages opens in a window of its own', async function () {
    const windows = () => vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((tab) => tab.input instanceof vscode.TabInputCustom && tab.input.uri.path.includes('/usages-'));
    if (Number(vscode.version.split('.')[1]) < 113) {
      this.skip(); // Quick Pick
    }
    const uri = vscode.Uri.joinPath(workspace(), 'src/app/app.component.html');
    const at = (line: number) => new vscode.Location(uri, new vscode.Range(line, 0, line, 1));
    const provider = vscode.languages.registerReferenceProvider({ pattern: '**/app.component.html' }, { provideReferences: () => [at(0), at(1)] });
    try {
      await vscode.window.showTextDocument(uri);
      await vscode.commands.executeCommand('unintellij.showUsages');
      assert.strictEqual((await eventually(async () => windows(), (w) => w.length > 0)).length, 1);
    } finally {
      provider.dispose();
      await vscode.window.tabGroups.close(windows());
    }
  });

  test('keeps the letters typed while its window opens', async function () {
    const popup = api.searchEverywhere;
    popup.show('files', 'order');
    const window = popup['quickPick'] as SearchWindow;
    if (!('attach' in window)) {
      popup['quickPick']!.hide();
      await eventually(async () => popup.visible, (visible) => !visible);
      this.skip(); // before VS Code 1.113: Quick Pick
    }
    for (const letter of 'usrsvc') {
      await vscode.commands.executeCommand('unintellij.searchEverywhere.type', letter);
    }
    try {
      const found = await eventually(async () => (window['ready'] ? labels([...window.items]) : []), (items) => items.includes('user.service.ts'));
      assert.ok(found.includes('user.service.ts'), found.join());
      assert.strictEqual(window.value, 'usrsvc');
      assert.strictEqual(window['typing']!['fields'].length, 0);
    } finally {
      await window.hide();
    }
  });

  test('opens its window although the extensions were blocked meanwhile', async function () {
    const popup = api.searchEverywhere;
    popup.show('files', 'usrsvc');
    const window = popup['quickPick'] as SearchWindow;
    try {
      if (!('attach' in window)) {
        this.skip(); // before VS Code 1.113: Quick Pick
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
      const end = Date.now() + 3500;
      while (Date.now() < end) {
        // blocked, as another extension would
      }
      await eventually(async () => window['ready'], Boolean);
      assert.strictEqual(popup['quickPick'], window);
    } finally {
      popup['quickPick']?.hide();
      await eventually(async () => popup.visible, (visible) => !visible);
    }
  }).timeout(15000);

  test('gives up its window only where none ever opened', () => {
    const windows = api.searchEverywhere['windows']!['windows'];
    const context = windows['context'];
    let worksIn: string | undefined;
    const globalState = { get: () => worksIn, update: (_key: string, value: string) => void (worksIn = value) };
    (windows as unknown as { context: unknown }).context = { globalState };
    try {
      windows['failures'] = 1;
      assert.strictEqual(windows.unavailable, false, 'one may be slow');
      windows['failures'] = 2;
      assert.strictEqual(windows.unavailable, true);
      windows.started();
      windows['failures'] = 5;
      assert.strictEqual(windows.unavailable, false, 'slow, but it works in this version');
    } finally {
      (windows as unknown as { context: unknown }).context = context;
      windows['failures'] = 0;
    }
  });

  const failures: [string, (windows: SearchWindows) => Promise<unknown>][] = [
    ['VS Code refuses to open the window', () => Promise.reject(new Error('no such command'))],
    ['nothing opens', () => Promise.resolve()],
    ['VS Code opens something else', async (windows) => vscode.window.showTextDocument(windows.uri)],
    ['the page stays empty', async (windows) => vscode.commands.executeCommand('vscode.openWith', windows.uri, 'unintellij.searchEverywhere')],
  ];
  for (const [title, open] of failures) {
    test(`goes on in a Quick Pick when ${title}`, async () => {
      const popup = api.searchEverywhere;
      const windows = popup['windows']!;
      let opened = 0;
      windows.open = async () => (opened++, void (await open(windows)));
      try {
        popup.show('files', 'usrsvc');
        const tried = 'attach' in popup['quickPick']!; // not before VS Code 1.113
        const quickPick = () => (popup['quickPick'] && !('attach' in popup['quickPick']) ? popup['quickPick'] : undefined);
        const found = await eventually(async () => labels([...(quickPick()?.items ?? [])]), (items) => items.length > 0);
        assert.strictEqual(found[0], 'user.service.ts');
        assert.strictEqual(quickPick()!.value, 'usrsvc');
        assert.strictEqual(opened, tried ? 1 : 0);
        assert.strictEqual(windows['windows']['failures'], tried ? 1 : 0);
        assert.strictEqual(windows['windows'].unavailable, false, 'the window is tried again next time');
        const left = vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter(({ input }) => (input instanceof vscode.TabInputText || input instanceof vscode.TabInputCustom) && input.uri.scheme === windows.uri.scheme);
        assert.strictEqual(left.length, 0, 'what opened instead is closed');
      } finally {
        delete (windows as unknown as { open?: unknown }).open;
        windows['windows']['failures'] = 0;
        popup['quickPick']?.hide();
        await eventually(async () => popup.visible, (visible) => !visible);
      }
    }).timeout(30000);
  }
});
