/** node-postgres connection opening, shared by the extension and the tests. Pure: no `vscode` import. */
import type { Socket } from 'node:net';
import { Client } from 'pg';
import { DataSource, sslOption } from './dataSourceLogic';
import { pgpassPassword } from './pgpass';
import { SshStream } from './sshStream';

/** Opens a node-postgres client; "prefer" tries SSL first, then a plain connection (libpq behavior). */
export async function openClient(source: DataSource, password: string | undefined, timeoutMs = 10000): Promise<Client> {
  const attempt = async (ssl: ReturnType<typeof sslOption>): Promise<Client> => {
    const client = new Client({
      host: source.host,
      port: source.port,
      database: source.database,
      user: source.user,
      // Called only when the server asks for a password.
      password: password || (() => process.env.PGPASSWORD || pgpassPassword(source)),
      ssl,
      // Through a tunnel, host and port are seen from the SSH server. Logging in there takes time too.
      ...(source.ssh && { stream: () => new SshStream(source.ssh!) as unknown as Socket }),
      connectionTimeoutMillis: source.ssh ? timeoutMs + 10000 : timeoutMs,
      application_name: 'UnIntelliJ',
    });
    await client.connect();
    return client;
  };
  if (source.ssl !== 'prefer') {
    return attempt(sslOption(source.ssl));
  }
  try {
    return await attempt(sslOption('prefer'));
  } catch (error) {
    if (/does not support SSL|SSL off|no pg_hba\.conf entry.*SSL/i.test(String(error))) {
      return attempt(false);
    }
    throw error;
  }
}

