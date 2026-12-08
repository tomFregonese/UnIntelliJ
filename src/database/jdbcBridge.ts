/**
 * Node side of java/JdbcBridge.java: one Java process per driver, JSON lines both ways. Pure: no
 * `vscode` import.
 */
import { ChildProcess, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

export interface BridgeResult {
  columns: string[];
  rows: unknown[][];
  rowCount: number | null;
  command: string;
}

/** A database error from the driver, with its SQL state like node-postgres' errors. */
export class BridgeError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

type Pending = { resolve: (value: Record<string, unknown>) => void; reject: (error: Error) => void };

export class JdbcBridge {
  private readonly process: ChildProcess;
  private readonly pending = new Map<number, Pending>();
  private nextId = 0;
  private exited: Error | undefined;
  private readonly exitListeners = new Set<() => void>();
  private stderr = '';

  /** `java` runs the bridge (`classDir`) with the driver jar on the class path. */
  constructor(java: string, classDir: string, driverJar: string) {
    const separator = process.platform === 'win32' ? ';' : ':';
    this.process = spawn(java, ['-Xss4m', '-cp', [classDir, driverJar].join(separator), 'JdbcBridge'], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    createInterface({ input: this.process.stdout! }).on('line', (line) => this.receive(line));
    this.process.stderr!.on('data', (chunk: Buffer) => {
      this.stderr = (this.stderr + chunk.toString()).slice(-4000);
    });
    const exit = (error: Error) => {
      if (this.exited) {
        return;
      }
      this.exited = error;
      for (const pending of this.pending.values()) {
        pending.reject(error);
      }
      this.pending.clear();
      this.exitListeners.forEach((listener) => listener());
    };
    this.process.on('error', (error) => exit(error));
    this.process.on('exit', (code) => exit(new Error(`Java stopped (exit code ${code ?? '?'})${this.stderr.trim() ? `: ${this.stderr.trim().split('\n').slice(-3).join(' ')}` : ''}`)));
  }

  get alive(): boolean {
    return !this.exited;
  }

  onExit(listener: () => void): () => void {
    this.exitListeners.add(listener);
    return () => this.exitListeners.delete(listener);
  }

  request(body: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (this.exited) {
      return Promise.reject(this.exited);
    }
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.process.stdin!.write(`${JSON.stringify({ ...body, id })}\n`);
    });
  }

  private receive(line: string): void {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return;
    }
    const pending = this.pending.get(Number(message.id));
    if (!pending) {
      return;
    }
    this.pending.delete(Number(message.id));
    const error = message.error as { message?: string; sqlState?: string } | undefined;
    if (error) {
      pending.reject(new BridgeError(error.message ?? 'Error', error.sqlState));
    } else {
      pending.resolve(message);
    }
  }

  dispose(): void {
    this.process.stdin?.end();
    setTimeout(() => this.process.kill(), 2000).unref();
  }
}

let sessions = 0;

/** One connection through the bridge. */
export class JdbcSession {
  private readonly conn = `c${++sessions}`;

  private constructor(private readonly bridge: JdbcBridge) {}

  static async open(bridge: JdbcBridge, url: string, user: string, password: string | undefined): Promise<{ session: JdbcSession; version: string }> {
    const session = new JdbcSession(bridge);
    const reply = await bridge.request({ op: 'connect', conn: session.conn, url, user, password: password ?? '' });
    return { session, version: String(reply.version ?? '') };
  }

  async query(sql: string, values: readonly unknown[] = [], raw = false): Promise<BridgeResult> {
    const reply = await this.bridge.request({ op: 'query', conn: this.conn, sql, params: values, raw });
    return {
      columns: (reply.columns as string[]) ?? [],
      rows: (reply.rows as unknown[][]) ?? [],
      rowCount: typeof reply.rowCount === 'number' ? reply.rowCount : null,
      command: String(reply.command ?? ''),
    };
  }

  async cancel(): Promise<void> {
    await this.bridge.request({ op: 'cancel', conn: this.conn });
  }

  async close(): Promise<void> {
    await this.bridge.request({ op: 'close', conn: this.conn }).catch(() => undefined);
  }
}
