import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { QueryArrayResult } from 'pg';
import { openClient } from './pgClient';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { DataSource, normalizeSource, sessionKey } from './dataSourceLogic';
import { dialectOf } from './dialect';
import { H2Drivers } from './h2Driver';
import { connectionUrl } from './h2DetectLogic';
import { JdbcSession } from './jdbcBridge';
import { jdbcParameters } from './sqlLogic';

/** Type parsers returning PostgreSQL's text output unchanged. */
const RAW_TEXT = { getTypeParser: () => (value: string) => value } as const;

const SECRET_PREFIX = 'unintellij.database.password.';
/** Before 0.6.3 the data sources were in the extension's global state, lost when its id changed. */
const STORE_KEY = 'database.dataSources';
/**
 * Data sources (without passwords), in the user's home: shared by every VS Code window and
 * profile, kept when UnIntelliJ is reinstalled. UNINTELLIJ_DATA_DIR moves it (test instances).
 */
export const DATA_SOURCES_FILE = path.join(process.env.UNINTELLIJ_DATA_DIR ?? path.join(os.homedir(), '.unintellij'), 'data-sources.json');

export interface QueryResult {
  columns: string[];
  rows: unknown[][];
  /** Rows affected by INSERT / UPDATE / DELETE, or returned by SELECT. */
  rowCount: number | null;
  command: string;
  durationMs: number;
}

/**
 * Data sources (global, like IntelliJ's global data sources), in their order in the Database
 * tool window, and their passwords (in VS Code's secret storage: the system keychain).
 */
export class DataSourceStore implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private readonly watcher: vscode.FileSystemWatcher;

  constructor(
    state: vscode.Memento,
    private readonly secrets: vscode.SecretStorage,
    private readonly file = DATA_SOURCES_FILE,
  ) {
    const previous = state.get<DataSource[]>(STORE_KEY, []);
    if (!existsSync(file) && previous.length > 0) {
      this.write(previous);
    }
    // Another window changed them: refresh the tree here too.
    this.watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(path.dirname(file)), path.basename(file)));
    this.watcher.onDidChange(() => this.changed.fire());
    this.watcher.onDidCreate(() => this.changed.fire());
  }

  get all(): DataSource[] {
    try {
      const data: unknown = JSON.parse(readFileSync(this.file, 'utf8'));
      return Array.isArray(data) ? (data as DataSource[]).filter((s) => typeof s?.id === 'string').map(normalizeSource) : [];
    } catch {
      return [];
    }
  }

  private write(sources: readonly DataSource[]): void {
    mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify(sources, null, 2)}\n`, { mode: 0o600 });
    renameSync(temp, this.file);
  }

  get(id: string): DataSource | undefined {
    return this.all.find((s) => s.id === id);
  }

  async save(sources: DataSource[], passwords: Record<string, string | null>, copies: Record<string, string> = {}): Promise<void> {
    // A duplicated source takes the stored password of the original (before it is deleted, if it was).
    for (const [id, from] of Object.entries(copies)) {
      const password = passwords[id] === undefined && sources.some((s) => s.id === id) ? await this.secrets.get(SECRET_PREFIX + from) : undefined;
      if (password !== undefined) {
        await this.secrets.store(SECRET_PREFIX + id, password);
      }
    }
    const removed = this.all.filter((s) => !sources.some((n) => n.id === s.id));
    for (const source of removed) {
      await this.secrets.delete(SECRET_PREFIX + source.id);
    }
    for (const [id, password] of Object.entries(passwords)) {
      if (password === null) {
        await this.secrets.delete(SECRET_PREFIX + id);
      } else {
        await this.secrets.store(SECRET_PREFIX + id, password);
      }
    }
    this.write(sources);
    this.changed.fire();
  }

  password(id: string): Thenable<string | undefined> {
    return this.secrets.get(SECRET_PREFIX + id);
  }

  dispose(): void {
    this.watcher.dispose();
    this.changed.dispose();
  }
}

/** An open connection, whatever the database. */
export interface Session {
  query(sql: string, values: readonly unknown[] | undefined, rawText: boolean): Promise<Omit<QueryResult, 'durationMs'>>;
  cancel(): Promise<void>;
  close(): Promise<void>;
}

/** Callbacks of a session: server notices, and its end (closed, or the server went away). */
interface SessionEvents {
  notice(message: string): void;
  ended(): void;
}

/** Makes `schema` (or a comma-separated list) the search path of the session. */
export async function useSchema(session: Session, source: DataSource, schema: string): Promise<void> {
  for (const statement of dialectOf(source).searchPathSql(schema.split(',').map((s) => s.trim()))) {
    await session.query(statement, undefined, false);
  }
}

async function openPostgres(source: DataSource, password: string | undefined, events: SessionEvents): Promise<Session> {
  const client = await openClient(source, password);
  client.on('notice', (n) => events.notice(`${n.severity ?? 'NOTICE'}: ${n.message}`));
  client.on('error', () => void client.end().catch(() => undefined));
  client.on('end', () => events.ended());
  return {
    async query(sql, values, rawText) {
      const result = (await client.query({ text: sql, values: values as unknown[] | undefined, rowMode: 'array', ...(rawText && { types: RAW_TEXT }) })) as QueryArrayResult | QueryArrayResult[];
      // A simple-protocol multi-statement query returns one result per statement: show the last one.
      const last = Array.isArray(result) ? result[result.length - 1] : result;
      return { columns: (last.fields ?? []).map((f) => f.name), rows: last.rows ?? [], rowCount: last.rowCount, command: last.command ?? '' };
    },
    // From a second connection (pg_cancel_backend).
    async cancel() {
      const pid = (client as unknown as { processID?: number }).processID;
      if (!pid) {
        return;
      }
      const canceller = await openClient(source, password);
      try {
        await canceller.query('SELECT pg_cancel_backend($1)', [pid]);
      } finally {
        await canceller.end().catch(() => undefined);
      }
    },
    close: () => client.end(),
  };
}

/** "Java was not found" instead of spawn's ENOENT. */
function javaError(error: unknown): unknown {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? new Error(t('Java was not found: H2 runs through Java. Install a JDK or set JAVA_HOME.')) : error;
}

async function openH2(drivers: H2Drivers, source: DataSource, password: string | undefined, events: SessionEvents): Promise<{ session: Session; version: string }> {
  const bridge = await drivers.get();
  const opened = await JdbcSession.open(bridge, connectionUrl(source.url ?? ''), source.user, password).catch((error: unknown) => {
    throw javaError(error);
  });
  const stop = bridge.onExit(() => events.ended());
  return {
    version: opened.version,
    session: {
      query: (sql, values, rawText) => {
        const converted = jdbcParameters(sql, values ?? []);
        return opened.session.query(converted.sql, converted.values, rawText);
      },
      cancel: () => opened.session.cancel(),
      close: async () => {
        stop();
        await opened.session.close();
        events.ended();
      },
    },
  };
}

/** One open session per data source and database, created on first use (IntelliJ's "connect on demand"). */
export class Connections implements vscode.Disposable {
  private readonly sessions = new Map<string, Promise<Session>>();
  private readonly notices = new vscode.EventEmitter<{ sourceId: string; message: string }>();
  readonly onNotice = this.notices.event;
  private readonly states = new vscode.EventEmitter<string>();
  /** Fired with a source id when it connects or disconnects. */
  readonly onDidChangeState = this.states.event;

  constructor(
    private readonly store: DataSourceStore,
    private readonly h2: H2Drivers,
  ) {}

  /** Whether a session is open on any database of the source. */
  isConnected(id: string): boolean {
    return [...this.sessions.keys()].some((key) => key.startsWith(`${id}/`));
  }

  /** Opens a session of the source's database (`events` follow it), whatever its driver. */
  private async open(source: DataSource, password: string | undefined, events: SessionEvents): Promise<{ session: Session; version?: string }> {
    if (source.driver === 'h2') {
      return openH2(this.h2, source, password, events);
    }
    return { session: await openPostgres(source, password, events) };
  }

  /** A new session with the stored password, read-only when the source is. */
  private async connect(source: DataSource, ended: () => void): Promise<Session> {
    const { session } = await this.open(source, await this.store.password(source.id), {
      notice: (message) => this.notices.fire({ sourceId: source.id, message }),
      ended,
    });
    const readOnly = dialectOf(source).readOnlySql;
    if (source.readOnly && readOnly) {
      // Enforced by the server: every transaction of this session is read-only.
      await session.query(readOnly, undefined, false);
    }
    return session;
  }

  /** A session apart from the shared one, closed by the caller (scripts). */
  dedicated(source: DataSource): Promise<Session> {
    return this.connect(source, () => undefined);
  }

  private session(source: DataSource): Promise<Session> {
    const key = sessionKey(source);
    let session = this.sessions.get(key);
    if (!session) {
      const created = (async () => {
        return this.connect(source, () => {
          if (this.sessions.get(key) === created) {
            this.sessions.delete(key);
            this.states.fire(source.id);
          }
        });
      })();
      session = created;
      this.sessions.set(key, session);
      session.then(
        () => this.states.fire(source.id),
        () => this.sessions.get(key) === created && this.sessions.delete(key),
      );
    }
    return session;
  }

  /**
   * Runs one statement; `schema` becomes the search path first (the file's schema selector).
   * `rawText` returns every value as the database's text output (the table editor writes it back).
   */
  async query(source: DataSource, sql: string, schema?: string, values?: unknown[], rawText = false): Promise<QueryResult> {
    const session = await this.session(source);
    if (schema) {
      await useSchema(session, source, schema);
    }
    const started = Date.now();
    const result = await session.query(sql, values, rawText);
    return { ...result, durationMs: Date.now() - started };
  }

  /**
   * Runs statements in one transaction: all or nothing. A statement marked `expectOneRow` that
   * changes another number of rows rolls everything back.
   */
  async transaction(source: DataSource, statements: readonly { text: string; values: unknown[]; expectOneRow: boolean }[]): Promise<number> {
    const session = await this.session(source);
    await session.query('BEGIN', undefined, false);
    try {
      let changed = 0;
      for (const statement of statements) {
        const result = await session.query(statement.text, statement.values, false);
        if (statement.expectOneRow && result.rowCount !== 1) {
          throw new Error(`${t('{0} rows matched instead of 1: the row was changed or deleted meanwhile. Nothing was saved.', result.rowCount ?? 0)}\n${statement.text}`);
        }
        changed += result.rowCount ?? 0;
      }
      await session.query('COMMIT', undefined, false);
      return changed;
    } catch (error) {
      await session.query('ROLLBACK', undefined, false).catch(() => undefined);
      throw error;
    }
  }

  /** Cancels the running statement of a source. */
  async cancel(source: DataSource): Promise<void> {
    const session = this.sessions.get(sessionKey(source));
    if (session) {
      await (await session).cancel();
    }
  }

  /** Closes every session of the source (all its databases). */
  async disconnect(id: string): Promise<void> {
    await Promise.all([...this.sessions.keys()].filter((key) => key.startsWith(`${id}/`)).map((key) => this.disconnectSession(key)));
  }

  private async disconnectSession(key: string): Promise<void> {
    const session = this.sessions.get(key);
    this.sessions.delete(key);
    if (session) {
      await session.then((s) => s.close()).catch(() => undefined);
      this.states.fire(key.slice(0, key.indexOf('/')));
    }
  }

  /** Test Connection: opens and closes a separate session, returns the server version. */
  async test(source: DataSource, password: string | undefined): Promise<string> {
    const { session, version } = await this.open(source, password, { notice: () => undefined, ended: () => undefined });
    try {
      if (version) {
        return version;
      }
      const result = await session.query(dialectOf(source).versionSql, undefined, false);
      return String(result.rows[0]?.[0] ?? t('Connected')).split(',')[0];
    } finally {
      await session.close().catch(() => undefined);
    }
  }

  dispose(): void {
    for (const key of [...this.sessions.keys()]) {
      void this.disconnectSession(key);
    }
    this.notices.dispose();
    this.states.dispose();
  }
}
