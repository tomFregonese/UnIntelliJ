/** Finding H2 databases to connect to: URLs in a project's configuration, database files, H2 servers. Pure. */

/** One proposal of the Detect button; an in-memory database is shown, not usable from outside. */
export interface H2Detected {
  url: string;
  usable: boolean;
  user?: string;
  /** Where it was found: a file relative to the workspace, or a port. */
  origin: string;
  /** In-memory database / file not created yet / H2 server: what to know before using it. */
  note?: 'memory' | 'missing' | 'server';
}

/** Ports tried for H2 TCP servers (9092 is H2's default; next ones when it is taken). */
export const H2_SERVER_PORTS = [9092, 9093, 9094, 9095, 9096, 9097, 9098, 9099];

/** H2 errors meaning "a server answered, this database does not exist there": the port is an H2 server. */
export const H2_NOT_FOUND_CODES = ['90146', '90149'];

const URL_PATTERN = /jdbc:h2:[^\s"'<>]+/g;

/**
 * The H2 URLs of a configuration file (Spring's application.properties / .yml, persistence.xml…), with
 * the user written next to them (`spring.datasource.username`, `username:`, `javax.persistence.jdbc.user`).
 */
export function h2UrlsInConfig(text: string): { url: string; user?: string }[] {
  // .properties escape ":" and "=" ("jdbc\:h2\:mem\:db").
  const plain = text.replace(/\\([:=])/g, '$1');
  const found =
    /^\s*(?:[\w-]+\.)*username\s*[:=]\s*["']?([^\s"'#]+)/m.exec(plain)?.[1] ??
    /name="(?:javax|jakarta)\.persistence\.jdbc\.user"\s+value="([^"]*)"/.exec(plain)?.[1];
  // A placeholder (${DB_USER}) is not a user name.
  const user = found && !found.includes('${') ? found : undefined;
  const urls = [...new Set((plain.match(URL_PATTERN) ?? []).map((u) => u.replace(/[,;]+$/, '')))];
  return urls.map((url) => ({ url, user }));
}

/** Whether the URL is an in-memory database (only reachable inside the process that created it). */
export function isMemoryUrl(url: string): boolean {
  return /^jdbc:h2:mem:/i.test(url);
}

/** Whether the URL goes through an H2 server (`tcp:` / `ssl:`). */
function isServerUrl(url: string): boolean {
  return /^jdbc:h2:(tcp|ssl):/i.test(url);
}

function hasSetting(url: string, name: string): boolean {
  return new RegExp(`;\\s*${name}\\s*=`, 'i').test(url);
}

/**
 * The file a file URL opens, without `.mv.db`; relative paths (`./data/app`) resolved from `baseDir`
 * (the application's working directory). Undefined for in-memory and server URLs.
 */
export function h2FilePath(url: string, baseDir: string, home: string): string | undefined {
  if (isMemoryUrl(url) || isServerUrl(url)) {
    return undefined;
  }
  const path = url.replace(/^jdbc:h2:(file:)?/i, '').split(';')[0];
  if (/^[a-z]+:/i.test(path) && !/^[a-z]:[\\/]/i.test(path)) {
    // Another H2 file system (zip:, split:, nio…): left as written.
    return undefined;
  }
  if (path.startsWith('~')) {
    return home + path.slice(1);
  }
  if (path.startsWith('/') || /^[a-z]:[\\/]/i.test(path)) {
    return path;
  }
  return `${baseDir.replace(/[\\/]+$/, '')}/${path.replace(/^\.\//, '')}`;
}

/**
 * The URL to open a file database the application may also have open: its absolute path (the extension
 * does not run in the application's directory) and AUTO_SERVER=TRUE (else the file is locked by it).
 */
export function sharedFileUrl(path: string, settings = ''): string {
  const rest = settings
    .split(';')
    .map((s) => s.trim())
    .filter((s) => s && !/^AUTO_SERVER\s*=/i.test(s));
  return ['jdbc:h2:file:' + path.replace(/\\/g, '/'), ...rest, 'AUTO_SERVER=TRUE'].join(';');
}

/** The settings of a URL after its path (`MODE=PostgreSQL;DB_CLOSE_DELAY=-1`). */
export function h2UrlSettings(url: string): string {
  return url.split(';').slice(1).join(';');
}

/**
 * The URL actually opened: IFEXISTS=TRUE unless set, so a wrong path fails instead of creating an empty
 * database (in-memory databases are always new: left as they are).
 */
export function connectionUrl(url: string): string {
  if (isMemoryUrl(url) || hasSetting(url, 'IFEXISTS')) {
    return url;
  }
  return `${url.replace(/;+\s*$/, '')};IFEXISTS=TRUE`;
}

/** The URL probing an H2 server on a port: an in-memory database that does not exist (a path could be outside the server's -baseDir), never created. */
export function probeUrl(port: number): string {
  return `jdbc:h2:tcp://localhost:${port}/mem:unintellij-probe-does-not-exist;IFEXISTS=TRUE`;
}

/** The URL proposed for an H2 server found on a port (the database name is left to the user). */
export function serverUrl(port: number): string {
  return `jdbc:h2:tcp://localhost:${port}/~/test`;
}
