import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type AddressInfo, type Server } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { describeSource, newDataSource, validateDataSource } from '../../src/database/dataSourceLogic';
import { openClient } from '../../src/database/pgClient';
import { sshArgs, sshError } from '../../src/database/sshStream';

describe('SSH tunnel', () => {
  const source = { ...newDataSource('id', []), host: 'db.internal', ssl: 'disable' as const };

  it('gives ssh the server and the database as seen from it', () => {
    expect(sshArgs('ann@bastion:2222', 'db.internal', 5432).slice(-5)).toEqual(['2222', '-W', '[db.internal]:5432', '--', 'ann@bastion']);
    expect(sshArgs('bastion', '::1', 5432)).not.toContain('-p');
    expect(describeSource({ ...source, ssh: 'bastion' })).toBe('postgres@db.internal:5432/postgres (ssh bastion)');
  });

  it('refuses what is not a server, options of ssh first', () => {
    for (const ssh of ['-oProxyCommand=x', 'ann@-x', 'a b', 'ann@bastion:x', 'a@b@c']) {
      expect(validateDataSource({ ...source, ssh }), ssh).toEqual(['SSH server must be user@host or user@host:port']);
      expect(() => sshArgs(ssh, 'db', 5432)).toThrow();
    }
    expect(validateDataSource({ ...source, ssh: 'ann@bastion.example:22' })).toEqual([]);
    expect(validateDataSource(source)).toEqual([]);
  });

  it('says what to do about a refusal', () => {
    expect(sshError('ann@bastion: Permission denied (publickey).\r\n')).toContain('SSH agent');
    expect(sshError('Host key verification failed.\n')).toContain('in a terminal');
    expect(sshError('')).toBe('SSH tunnel: the connection was closed');
  });

  // An `ssh` first in the PATH that relays to the port asked for, whatever the host.
  describe.skipIf(process.platform === 'win32')('with a stand-in for ssh', () => {
    const folder = mkdtempSync(join(tmpdir(), 'unintellij-ssh-'));
    const program = (script: string) => {
      writeFileSync(join(folder, 'ssh'), `#!${process.execPath}\n${script}`);
      chmodSync(join(folder, 'ssh'), 0o755);
    };
    let server: Server;
    let received = '';

    beforeAll(async () => {
      vi.stubEnv('PATH', [folder, process.env.PATH].join(delimiter));
      const ready = Buffer.from([0x52, 0, 0, 0, 8, 0, 0, 0, 0, 0x5a, 0, 0, 0, 5, 0x49]);
      server = createServer((socket) => socket.on('data', (data) => ((received += data.toString('latin1')), data[0] === 0 && socket.write(ready))).on('error', () => undefined));
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    });
    afterAll(() => {
      vi.unstubAllEnvs();
      server.close();
      rmSync(folder, { recursive: true });
    });
    const connect = () => openClient({ ...source, ssh: 'ann@bastion', port: (server.address() as AddressInfo).port }, 'x', 2000);

    it('carries the connection, and ends with it', async () => {
      program(`const port = /:(\\d+)$/.exec(process.argv[process.argv.indexOf('-W') + 1])[1];
const socket = require('net').connect(port, '127.0.0.1'); process.stdin.pipe(socket).pipe(process.stdout); socket.on('close', () => process.exit(0));`);
      const client = await connect();
      expect(received).toContain('postgres');
      await client.end();
    });

    it('fails with the message of ssh', async () => {
      program(`console.error('ann@bastion: Permission denied (publickey).'); process.exit(255);`);
      await expect(connect()).rejects.toThrow(/SSH tunnel: ann@bastion: Permission denied/);
    });
  });
});
