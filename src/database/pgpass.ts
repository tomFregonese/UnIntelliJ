/** PostgreSQL's password file, as `psql` and IntelliJ read it. Pure: no `vscode` import. */
import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import * as path from 'node:path';
import { t } from '../i18n/i18n';

export interface PgAddress {
  host: string;
  port: number;
  database: string;
  user: string;
}

/** `$PGPASSFILE`, else `%APPDATA%\postgresql\pgpass.conf` on Windows and `~/.pgpass` elsewhere. */
export function pgpassPath(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform, home = homedir()): string {
  if (env.PGPASSFILE) {
    return env.PGPASSFILE;
  }
  return platform === 'win32' ? path.win32.join(env.APPDATA ?? path.win32.join(home, 'AppData', 'Roaming'), 'postgresql', 'pgpass.conf') : path.posix.join(home, '.pgpass');
}

/** The password of the first `host:port:database:user:password` line that matches (`*` matches all, `\` escapes `:` and `\`). */
export function findPgPassword(content: string, address: PgAddress): string | undefined {
  const wanted = [address.host, String(address.port), address.database, address.user];
  for (const line of content.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (line.startsWith('#')) {
      continue;
    }
    const fields = /^((?:\\.|[^:\\])*):((?:\\.|[^:\\])*):((?:\\.|[^:\\])*):((?:\\.|[^:\\])*):(.+)$/.exec(line)?.slice(1);
    if (fields?.slice(0, 4).every((field, i) => field === '*' || unescape(field) === wanted[i])) {
      return unescape(fields[4]);
    }
  }
  return undefined;
}

function unescape(field: string): string {
  return field.replace(/\\(.)/g, '$1');
}

/** The password for a server that asks for one when the data source has none; the error says what is missing. */
export async function pgpassPassword(address: PgAddress, file = pgpassPath()): Promise<string> {
  let content: string;
  try {
    // Like psql, a password file that others can read is not used (Windows has no such mode).
    if (process.platform !== 'win32' && (await fs.stat(file)).mode & 0o077) {
      throw new Error(t('No password for this data source, and {0} is ignored because other users can read it (chmod 600 fixes it).', file));
    }
    content = await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new Error(t('The server asks for a password: enter it in the data source, or in {0}.', file), { cause: error });
    }
    throw error;
  }
  const password = findPgPassword(content, address);
  if (password === undefined) {
    throw new Error(t('No password for this data source, and no line of {0} matches {1}.', file, [address.host, address.port, address.database, address.user].join(':')));
  }
  return password;
}
