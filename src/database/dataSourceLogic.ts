/**
 * PostgreSQL and H2 data sources, as in IntelliJ's "Data Sources and Drivers" dialog. Pure: no
 * `vscode` import. Passwords are never part of these objects: they live in VS Code's SecretStorage.
 */

export type Driver = 'postgresql' | 'h2';
export const DRIVERS: readonly Driver[] = ['postgresql', 'h2'];
export const DRIVER_NAMES: Record<Driver, string> = { postgresql: 'PostgreSQL', h2: 'H2' };
/** H2 database created in the user's home by default, like IntelliJ's H2 template. */
export const DEFAULT_H2_URL = 'jdbc:h2:~/test';

export type SslMode = 'disable' | 'prefer' | 'require' | 'verify-full';
export const SSL_MODES: readonly SslMode[] = ['disable', 'prefer', 'require', 'verify-full'];

/** IntelliJ's data source colors (none, then its palette). */
export const SOURCE_COLORS = ['none', 'red', 'orange', 'yellow', 'green', 'blue', 'violet', 'gray'] as const;
export type SourceColor = (typeof SOURCE_COLORS)[number];

/** Background tint of the editor and tree badge for each color (IntelliJ's "file colors"). */
export const COLOR_VALUES: Record<Exclude<SourceColor, 'none'>, string> = {
  red: '#E4656E',
  orange: '#E18C71',
  yellow: '#D59637',
  green: '#4E9D6C',
  blue: '#3871E1',
  violet: '#8B6FE3',
  gray: '#8B8E94',
};

export interface DataSource {
  id: string;
  name: string;
  /** Missing: PostgreSQL (sources saved before 0.7). */
  driver?: Driver;
  /** H2: the JDBC URL (embedded file, tcp:// server, mem:); host, port and ssl are not used. */
  url?: string;
  host: string;
  port: number;
  database: string;
  user: string;
  ssl: SslMode;
  /** PostgreSQL: SSH server to go through, `user@host:port` or an alias of ~/.ssh/config; missing: none. */
  ssh?: string;
  readOnly: boolean;
  color: SourceColor;
  /** Before 0.4: comma-separated schemas shown for `database`; moved to `schemaFilter` by `normalizeSource`. */
  schemas?: string;
  /** Databases shown in the tree (IntelliJ's "N of M"); missing or empty: the connection database only. */
  databases?: string[];
  /** Schemas shown, per database; a database without an entry shows every non-system schema. */
  schemaFilter?: Record<string, string[]>;
  /** Folder of the Database tool window, outermost first (see folderLogic); missing: at the top. */
  folder?: string[];
}

export function newDataSource(id: string, existingNames: readonly string[], driver: Driver = 'postgresql'): DataSource {
  const base = driver === 'h2' ? h2DatabaseName(DEFAULT_H2_URL) : 'postgres@localhost';
  let name = base;
  for (let i = 1; existingNames.includes(name); i++) {
    name = `${base} (${i})`;
  }
  const source: DataSource = { id, name, host: 'localhost', port: 5432, database: 'postgres', user: 'postgres', ssl: 'prefer', readOnly: false, color: 'none' };
  return driver === 'h2' ? withDriver(source, 'h2') : source;
}

/** The source with another driver, its fields set to that driver's defaults where they were the other's. */
export function withDriver(source: DataSource, driver: Driver): DataSource {
  if (driver === 'h2') {
    const url = source.url ?? DEFAULT_H2_URL;
    return { ...source, driver, url, user: source.user === 'postgres' ? 'sa' : source.user, database: h2DatabaseName(url) };
  }
  const rest = { ...source };
  delete rest.driver;
  delete rest.url;
  return { ...rest, user: source.user === 'sa' ? 'postgres' : source.user, database: source.driver === 'h2' ? 'postgres' : source.database };
}

/**
 * The database name of an H2 URL, shown in the tree: the file name of `jdbc:h2:~/data/shop;MODE=…`,
 * `jdbc:h2:tcp://localhost/~/shop`, `jdbc:h2:mem:shop` → `shop`.
 */
export function h2DatabaseName(url: string): string {
  const path = url.replace(/^jdbc:h2:/i, '').split(';')[0];
  const name = path.split(/[/\\:]/).filter(Boolean).pop() ?? '';
  return name.replace(/\.(mv|h2)\.db$/i, '') || 'h2';
}

/** Problems that prevent saving, as English texts (translated by the caller). */
export function validateDataSource(source: DataSource): string[] {
  const problems: string[] = [];
  if (!source.name.trim()) {
    problems.push('Name is required');
  }
  if (source.driver === 'h2') {
    if (!/^jdbc:h2:\S/i.test(source.url?.trim() ?? '')) {
      problems.push('The URL must start with jdbc:h2:');
    }
    return problems;
  }
  if (!source.host.trim()) {
    problems.push('Host is required');
  }
  if (!Number.isInteger(source.port) || source.port < 1 || source.port > 65535) {
    problems.push('Port must be between 1 and 65535');
  }
  if (!source.database.trim()) {
    problems.push('Database is required');
  }
  if (!source.user.trim()) {
    problems.push('User is required');
  }
  if (source.ssh && !sshServer(source.ssh)) {
    problems.push('SSH server must be user@host or user@host:port');
  }
  return problems;
}

const SSH_SERVER = /^((?:[^\s@:-][^\s@:]*@)?[^\s@:-][^\s@:]*)(?::(\d{1,5}))?$/;

/** `user@host:port` in its parts; the user and the port are optional, the host may be an alias of ~/.ssh/config. */
export function sshServer(text: string): { destination: string; port?: string } | undefined {
  const [, destination, port] = SSH_SERVER.exec(text.trim()) ?? [];
  return destination ? { destination, port } : undefined;
}

/** `postgresql://user@host:port/db`, shown next to the name like IntelliJ. */
export function describeSource(source: DataSource): string {
  if (source.driver === 'h2') {
    return source.url ?? '';
  }
  return `${source.user}@${source.host}:${source.port}/${source.database}${source.ssh ? ` (ssh ${source.ssh})` : ''}`;
}

/** Moves the pre-0.4 `schemas` text into `schemaFilter` (stored sources are normalized when read). */
export function normalizeSource(source: DataSource): DataSource {
  const legacy = (source.schemas ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const rest = { ...source };
  delete rest.schemas;
  if (rest.driver === 'h2') {
    rest.database = h2DatabaseName(rest.url ?? '');
  }
  if (legacy.length === 0 || rest.schemaFilter?.[source.database]) {
    return rest;
  }
  return { ...rest, schemaFilter: { ...rest.schemaFilter, [source.database]: legacy } };
}

/** Databases shown under the source in the tree. */
export function shownDatabases(source: DataSource): string[] {
  return source.databases && source.databases.length > 0 ? source.databases : [source.database];
}

/** Schemas shown for `database` (default: the source's): undefined when every schema is shown. */
export function visibleSchemas(source: DataSource, database = source.database): string[] | undefined {
  const names = source.schemaFilter?.[database];
  return names && names.length > 0 ? names : undefined;
}

/** The same source, connected to another database of the server (sessions are per source and database). */
export function inDatabase(source: DataSource, database: string): DataSource {
  return database === source.database ? source : { ...source, database };
}

/** Key of the session of a source on its database. */
export function sessionKey(source: DataSource): string {
  return `${source.id}/${source.database}`;
}

/** New `databases` value after choosing `chosen` (undefined when it is the default: the connection database only). */
export function withDatabases(source: DataSource, chosen: readonly string[]): DataSource {
  const only = chosen.length === 0 || (chosen.length === 1 && chosen[0] === source.database);
  const rest = { ...source };
  delete rest.databases;
  return only ? rest : { ...rest, databases: [...chosen] };
}

/** New `schemaFilter` after choosing `chosen` among `all` schemas of `database` (everything chosen: no filter). */
export function withSchemas(source: DataSource, database: string, chosen: readonly string[], all: readonly string[]): DataSource {
  const filter = { ...source.schemaFilter };
  if (chosen.length === 0 || all.every((s) => chosen.includes(s))) {
    delete filter[database];
  } else {
    filter[database] = [...chosen];
  }
  const rest = { ...source };
  delete rest.schemaFilter;
  return Object.keys(filter).length > 0 ? { ...rest, schemaFilter: filter } : rest;
}

/** node-postgres `ssl` option for a mode. */
export function sslOption(mode: SslMode): false | { rejectUnauthorized: boolean } {
  switch (mode) {
    case 'disable':
      return false;
    case 'verify-full':
      return { rejectUnauthorized: true };
    default:
      // prefer / require: encrypted without certificate verification (libpq semantics).
      return { rejectUnauthorized: false };
  }
}
