import { existsSync } from 'node:fs';
import * as net from 'node:net';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type { H2Drivers } from './h2Driver';
import { H2_NOT_FOUND_CODES, H2_SERVER_PORTS, H2Detected, h2FilePath, h2UrlsInConfig, h2UrlSettings, isMemoryUrl, probeUrl, serverUrl, sharedFileUrl } from './h2DetectLogic';
import { BridgeError, JdbcSession } from './jdbcBridge';

/** Build output and dependencies hold copies of the configuration: not the project's. */
const EXCLUDE = '**/{node_modules,target,build,out,dist,bin,.git,.gradle,.idea}/**';

/** The directory an application runs from: its module (the folder holding `src`), else the workspace folder. */
function applicationDir(file: vscode.Uri): string {
  const index = file.fsPath.split(path.sep).lastIndexOf('src');
  if (index > 0) {
    return file.fsPath.split(path.sep).slice(0, index).join(path.sep);
  }
  return vscode.workspace.getWorkspaceFolder(file)?.uri.fsPath ?? path.dirname(file.fsPath);
}

const fileExists = (filePath: string) => existsSync(`${filePath}.mv.db`) || existsSync(`${filePath}.h2.db`);

/** H2 URLs of the workspace's Spring and JPA configuration. */
async function fromConfiguration(): Promise<H2Detected[]> {
  const files = [
    ...(await vscode.workspace.findFiles('**/{application,bootstrap}*.{properties,yml,yaml}', EXCLUDE, 200)),
    ...(await vscode.workspace.findFiles('**/persistence.xml', EXCLUDE, 50)),
  ];
  const detected: H2Detected[] = [];
  for (const file of files) {
    const text = new TextDecoder().decode(await vscode.workspace.fs.readFile(file));
    const origin = vscode.workspace.asRelativePath(file);
    for (const { url, user } of h2UrlsInConfig(text)) {
      if (isMemoryUrl(url)) {
        detected.push({ url, user, origin, usable: false, note: 'memory' });
        continue;
      }
      const filePath = h2FilePath(url, applicationDir(file), os.homedir());
      if (filePath === undefined) {
        detected.push({ url, user, origin, usable: true });
      } else {
        detected.push({ url: sharedFileUrl(filePath, h2UrlSettings(url)), user, origin, usable: true, note: fileExists(filePath) ? undefined : 'missing' });
      }
    }
  }
  return detected;
}

/** H2 database files of the workspace. */
async function fromFiles(): Promise<H2Detected[]> {
  const files = await vscode.workspace.findFiles('**/*.{mv,h2}.db', EXCLUDE, 100);
  return files.map((file) => ({ url: sharedFileUrl(file.fsPath.replace(/\.(mv|h2)\.db$/, '')), origin: vscode.workspace.asRelativePath(file), usable: true }));
}

/** Whether something listens on the local port. */
function listening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: '127.0.0.1', port });
    const done = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(500, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

/** H2 TCP servers on the usual ports: asked for a database that does not exist, an H2 server says so. */
async function fromServers(drivers: H2Drivers): Promise<H2Detected[]> {
  const open = (await Promise.all(H2_SERVER_PORTS.map(async (port) => ((await listening(port)) ? port : undefined)))).filter((p) => p !== undefined);
  if (open.length === 0) {
    return [];
  }
  const bridge = await drivers.get();
  const found = await Promise.all(
    open.map(async (port) => {
      const answer = JdbcSession.open(bridge, probeUrl(port), 'sa', '').then(
        async ({ session }) => {
          await session.close().catch(() => undefined);
          return true;
        },
        (error: unknown) => error instanceof BridgeError && H2_NOT_FOUND_CODES.includes(error.code ?? ''),
      );
      // Another program may never answer the H2 handshake.
      const timeout = new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 3000));
      return (await Promise.race([answer, timeout])) ? port : undefined;
    }),
  );
  return found.filter((p) => p !== undefined).map((port) => ({ url: serverUrl(port), origin: `localhost:${port}`, usable: true, note: 'server' as const }));
}

/** Everything the Detect button proposes, configuration first; the same URL once. */
export async function detectH2(drivers: H2Drivers): Promise<H2Detected[]> {
  const [configured, files, servers] = await Promise.all([fromConfiguration(), fromFiles(), fromServers(drivers).catch(() => [])]);
  // A file found both in the configuration and on disk: once, with the configuration's settings.
  const seen = new Set<string>();
  return [...configured, ...files, ...servers].filter((d) => {
    const key = d.url.split(';')[0];
    return !seen.has(key) && !!seen.add(key);
  });
}
