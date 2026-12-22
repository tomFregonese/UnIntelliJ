import { createServer } from 'node:net';
import type { CancellationToken } from 'vscode';

/** Listens on a local port for an instant: the port, or undefined when a program already uses it. */
function tryPort(port: number): Promise<number | undefined> {
  return new Promise((resolve) => {
    const server = createServer();
    server.once('error', () => resolve(undefined));
    server.listen(port, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => resolve(typeof address === 'object' ? address?.port : undefined));
    });
  });
}

/** A local port no program uses. */
export async function freePort(): Promise<number> {
  const port = await tryPort(0);
  if (port === undefined) {
    throw new Error('No free local port');
  }
  return port;
}

/**
 * Waits until a program listens on this local port; false when cancelled before. Does not connect:
 * a JVM waiting for its debugger would take the connection for the debugger's.
 */
export async function untilListening(port: number, token: CancellationToken): Promise<boolean> {
  while (!token.isCancellationRequested) {
    if ((await tryPort(port)) === undefined) {
      return true;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}
