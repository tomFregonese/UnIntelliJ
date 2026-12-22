/**
 * Reaching a database through an SSH server, with the `ssh` of the system: its keys, agent and
 * ~/.ssh/config are used as they are. `ssh -W` carries the connection on its standard input and
 * output, so no local port is opened. Pure: no `vscode` import.
 */
import { ChildProcess, spawn } from 'node:child_process';
import { Duplex } from 'node:stream';
import { t } from '../i18n/i18n';
import { sshServer } from './dataSourceLogic';

/** Arguments of `ssh` relaying to `host:port`, as seen from the SSH server. */
export function sshArgs(server: string, host: string, port: number): string[] {
  const parts = sshServer(server);
  if (!parts) {
    throw new Error(t('SSH server must be user@host or user@host:port'));
  }
  // BatchMode: ssh fails instead of asking for a password that nobody could type.
  return ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', ...(parts.port ? ['-p', parts.port] : []), '-W', `[${host}]:${port}`, '--', parts.destination];
}

/** What ssh says, with what to do about the two refusals a terminal solves. */
export function sshError(stderr: string): string {
  const lines = stderr.split(/\r?\n/).filter((line) => line.trim());
  const text = lines.slice(-3).join(' ') || t('the connection was closed');
  const advice = /Host key verification failed/i.test(stderr)
    ? t('Connect once with ssh in a terminal to accept the key of this server.')
    : /Permission denied/i.test(stderr)
      ? t('The key must be usable without typing a password: loaded in the SSH agent, or without passphrase.')
      : '';
  return [t('SSH tunnel: {0}', text), advice].filter(Boolean).join('\n');
}

/** The socket node-postgres expects, carried by an `ssh` process. */
export class SshStream extends Duplex {
  private process: ChildProcess | undefined;
  private ended = false;

  constructor(
    private readonly server: string,
    private readonly program = 'ssh',
  ) {
    super();
  }

  connect(port: number, host: string): this {
    const ssh = spawn(this.program, sshArgs(this.server, host, port), { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.process = ssh;
    let stderr = '';
    ssh.stderr.on('data', (chunk: Buffer) => (stderr = (stderr + chunk.toString()).slice(-4000)));
    ssh.stdout.on('data', (chunk: Buffer) => {
      if (!this.push(chunk)) {
        ssh.stdout.pause();
      }
    });
    // Writing to a process that has just ended: its exit code tells why.
    ssh.stdin.on('error', () => undefined);
    ssh.on('error', (error: NodeJS.ErrnoException) => {
      this.ended = true;
      this.destroy(error.code === 'ENOENT' ? new Error(t('The ssh program was not found: it is needed for the SSH tunnel.')) : error);
    });
    ssh.on('close', (code) => {
      this.ended = true;
      if (this.destroyed) {
        return;
      }
      if (code && !this.writableEnded) {
        this.destroy(new Error(sshError(stderr)));
      } else {
        this.push(null);
        this.destroy();
      }
    });
    // What is written before the server answers waits in the pipe.
    process.nextTick(() => this.emit('connect'));
    return this;
  }

  override _read(): void {
    this.process?.stdout?.resume();
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error | null) => void): void {
    this.process!.stdin!.write(chunk, () => done());
  }

  override _final(done: () => void): void {
    this.process?.stdin?.end();
    done();
  }

  override _destroy(error: Error | null, done: (error: Error | null) => void): void {
    if (!this.process || this.ended) {
      done(error);
      return;
    }
    // Closed once ssh is gone: a refused certificate is then reported before the end of the connection.
    this.process.once('close', () => done(error));
    this.process.kill();
  }

  setNoDelay(): this {
    return this;
  }

  setKeepAlive(): this {
    return this;
  }

  ref(): this {
    return this;
  }

  unref(): this {
    return this;
  }
}
