import * as assert from 'node:assert';
import { cpSync, mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as vscode from 'vscode';
import { WebSocket } from 'ws';
import { PopupBridge, POPUP_PROTOCOL } from '../../src/navigation/popupBridge';
import { WorkbenchPatcher } from '../../src/islandsPlus/patcher';
import { checksum, checksumKey, WORKBENCH_CANDIDATES } from '../../src/islandsPlus/patchLogic';

suite('Islands+ patcher', () => {
  // Work on a copy of this VS Code's real files: never on the running installation.
  const appRoot = mkdtempSync(join(tmpdir(), 'unintellij-islands-'));
  const relative = WORKBENCH_CANDIDATES.find((c) => existsSync(join(vscode.env.appRoot, c)));
  const assets = join(vscode.extensions.getExtension('TomFregonese.UnIntelliJ')!.extensionPath, 'media', 'islands-plus');

  suiteSetup(function () {
    if (!relative) {
      this.skip();
    }
    cpSync(join(vscode.env.appRoot, relative!), join(appRoot, relative!));
    cpSync(join(vscode.env.appRoot, 'product.json'), join(appRoot, 'product.json'));
  });

  const html = () => readFileSync(join(appRoot, relative!), 'utf8');
  const product = () => JSON.parse(readFileSync(join(appRoot, 'product.json'), 'utf8')) as { checksums?: Record<string, string> };

  test('applies with a valid checksum and reverts to the exact original', async () => {
    const originalHtml = html();
    const originalChecksum = product().checksums?.[checksumKey(relative!)];
    const patcher = new WorkbenchPatcher(appRoot, assets);
    assert.strictEqual(await patcher.status(), 'clean');

    await patcher.apply();
    assert.strictEqual(await patcher.status(), 'patched');
    assert.strictEqual(readFileSync(join(appRoot, `${relative!}.unintellij-backup`), 'utf8'), originalHtml, 'backup of the original');
    assert.match(html(), /unintellij-islands\.js/);
    assert.ok(existsSync(join(appRoot, relative!, '..', 'unintellij-islands.css')));
    if (originalChecksum) {
      // VS Code reports a corrupt installation when this does not match.
      assert.strictEqual(product().checksums![checksumKey(relative!)], checksum(readFileSync(join(appRoot, relative!))));
    }

    await patcher.apply(); // idempotent
    assert.strictEqual(html().match(/UNINTELLIJ-ISLANDS-START/g)?.length, 1);

    await patcher.revert();
    assert.strictEqual(await patcher.status(), 'clean');
    assert.strictEqual(html(), originalHtml);
    assert.strictEqual(product().checksums?.[checksumKey(relative!)], originalChecksum);
    assert.ok(!existsSync(join(appRoot, relative!, '..', 'unintellij-islands.js')));
    assert.ok(!existsSync(join(appRoot, `${relative!}.unintellij-backup`)), 'backups are removed on revert');
    assert.ok(!existsSync(join(appRoot, 'product.json.unintellij-backup')));
  });

  test('the running installation is not patched by tests', async () => {
    assert.ok(!readFileSync(join(vscode.env.appRoot, relative!), 'utf8').includes('UNINTELLIJ-ISLANDS'));
  });
});

suite('Islands+ bridge', () => {
  test('asks the window where an entry is, and does not wait for a script that never answers', async () => {
    const bridge = new PopupBridge();
    const [port, token] = (await new Promise<string>((resolve) => bridge.open(resolve))).split(' ');
    const script = new WebSocket(`ws://127.0.0.1:${port}/?token=${token}`, { origin: 'vscode-file://vscode-app' });
    try {
      assert.strictEqual(await bridge.locate('entry'), undefined, 'no script yet');
      script.on('message', (data) => {
        const { type, entry } = JSON.parse(String(data)) as { type: string; entry: string };
        if (type === 'locate' && entry === 'entry') {
          script.send(JSON.stringify({ type: 'located', entry, left: 80, top: 36 }));
        }
      });
      await new Promise((resolve) => script.once('open', resolve));
      const hello = new Promise((resolve) => bridge.onMessage(resolve));
      script.send(JSON.stringify({ type: 'hello', protocol: POPUP_PROTOCOL }));
      await hello;
      assert.deepStrictEqual(await bridge.locate('entry'), { left: 80, top: 36 });
      assert.strictEqual(await bridge.locate('unknown'), undefined);
    } finally {
      script.close();
      bridge.dispose();
    }
  });

  test('listens only between open and close', async () => {
    const bridge = new PopupBridge();
    const connect = (address: string): Promise<WebSocket | undefined> => {
      const [port, token] = address.split(' ');
      const socket = new WebSocket(`ws://127.0.0.1:${port}/?token=${token}`, { origin: 'vscode-file://vscode-app' });
      return new Promise((resolve) => socket.once('open', () => resolve(socket)).once('error', () => resolve(undefined)));
    };
    try {
      const first = await new Promise<string>((resolve) => bridge.open(resolve));
      const socket = await connect(first);
      assert.ok(socket, 'open');
      const ended = new Promise((resolve) => socket.once('close', resolve));
      bridge.close();
      await ended;
      assert.strictEqual(await connect(first), undefined, 'nothing listens any more');
      const second = await new Promise<string>((resolve) => bridge.open(resolve));
      assert.notStrictEqual(second.split(' ')[1], first.split(' ')[1], 'a new secret each time');
      assert.ok(await connect(second), 'open again');
    } finally {
      bridge.dispose();
    }
  });
});
