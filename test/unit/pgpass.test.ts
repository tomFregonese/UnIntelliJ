import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { newDataSource } from '../../src/database/dataSourceLogic';
import { openClient } from '../../src/database/pgClient';
import { findPgPassword, pgpassPath } from '../../src/database/pgpass';

const address = { host: 'db.example', port: 5432, database: 'shop', user: 'ann' };

describe('pgpass file', () => {
  it('is where psql looks for it', () => {
    expect(pgpassPath({}, 'linux', '/home/ann')).toBe('/home/ann/.pgpass');
    expect(pgpassPath({ APPDATA: 'C:\\Users\\ann\\AppData\\Roaming' }, 'win32', 'C:\\Users\\ann')).toBe('C:\\Users\\ann\\AppData\\Roaming\\postgresql\\pgpass.conf');
    expect(pgpassPath({ PGPASSFILE: '/etc/pass' }, 'linux', '/home/ann')).toBe('/etc/pass');
  });

  it('gives the password of the first line that matches', () => {
    const file = '# db.example:5432:shop:ann:commented\n\nnot a line\ndb.example:5433:shop:ann:port\r\ndb.example:*:shop:ann:first\r\n*:*:*:*:last\n';
    expect(findPgPassword(file, address)).toBe('first');
    expect(findPgPassword(file, { ...address, user: 'bob' })).toBe('last');
    expect(findPgPassword('db.example:5432:other:ann:x', address)).toBeUndefined();
  });

  it('reads escaped characters, and a colon in the password', () => {
    expect(findPgPassword('\\:\\:1:5432:a\\\\b:ann:p\\:a\\\\s:s', { ...address, host: '::1', database: 'a\\b' })).toBe('p:a\\s:s');
  });
});

/** A server that knows only the start of a PostgreSQL connection: it asks for the password `secret`, in clear. */
function passwordServer(asks: boolean): Server {
  const message = (type: string, body: Buffer) => Buffer.concat([Buffer.from(type), Buffer.from([0, 0, 0, body.length + 4]), body]);
  const ready = Buffer.concat([message('R', Buffer.alloc(4)), message('Z', Buffer.from('I'))]);
  return createServer((socket) => {
    socket.on('error', () => undefined);
    socket.on('data', (data) => {
      if (data[0] === 0x70) {
        const ok = data.toString('utf8', 5, data.length - 1) === 'secret';
        socket.write(ok ? ready : message('E', Buffer.from('SFATAL\0C28P01\0Mwrong password\0\0')));
      } else if (data[0] === 0) {
        socket.write(asks ? message('R', Buffer.from([0, 0, 0, 3])) : ready);
      }
    });
  });
}

describe('connection without a password in the data source', () => {
  const folder = mkdtempSync(join(tmpdir(), 'unintellij-pgpass-'));
  const file = join(folder, 'pgpass');
  const servers = [passwordServer(true), passwordServer(false)];
  const connect = async (server: Server, password?: string) => {
    const source = { ...newDataSource('id', []), host: '127.0.0.1', port: (server.address() as AddressInfo).port, database: 'shop', user: 'ann', ssl: 'disable' as const };
    const client = await openClient(source, password, 2000);
    client.on('error', () => undefined);
    await client.end();
  };
  const write = (content: string, mode = 0o600) => {
    writeFileSync(file, content);
    chmodSync(file, mode);
  };

  beforeAll(async () => {
    for (const server of servers) {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    }
    vi.stubEnv('PGPASSWORD', undefined);
    vi.stubEnv('PGPASSFILE', file);
  });
  afterEach(() => rmSync(file, { force: true }));
  afterAll(() => {
    vi.unstubAllEnvs();
    servers.forEach((server) => server.close());
    rmSync(folder, { recursive: true });
  });

  it('takes the one of the password file, also when the field was emptied', async () => {
    write('127.0.0.1:*:shop:ann:secret');
    await connect(servers[0]);
    await connect(servers[0], '');
  });

  it('prefers the one of the data source', async () => {
    write('*:*:*:*:other');
    await connect(servers[0], 'secret');
    await expect(connect(servers[0])).rejects.toThrow('wrong password');
  });

  it('says what is missing', async () => {
    await expect(connect(servers[0])).rejects.toThrow(`enter it in the data source, or in ${file}`);
    write('*:*:other:ann:secret');
    await expect(connect(servers[0])).rejects.toThrow(/no line of .* matches 127\.0\.0\.1:\d+:shop:ann/);
  });

  it.skipIf(process.platform === 'win32')('ignores a password file that others can read', async () => {
    write('*:*:*:*:secret', 0o644);
    await expect(connect(servers[0])).rejects.toThrow('chmod 600');
  });

  it('needs nothing when the server asks for no password', () => connect(servers[1]));
});
