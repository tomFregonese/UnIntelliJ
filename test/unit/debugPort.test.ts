import { createServer } from 'node:net';
import { describe, expect, it } from 'vitest';
import type { CancellationToken } from 'vscode';
import { freePort, untilListening } from '../../src/testing/debugPort';

describe('debug port of the tests', () => {
  it('waits until something listens, without connecting to it', async () => {
    const port = await freePort();
    let connections = 0;
    const server = createServer(() => connections++);
    setTimeout(() => server.listen(port, '127.0.0.1'), 100);
    expect(await untilListening(port, { isCancellationRequested: false } as CancellationToken)).toBe(true);
    expect(connections).toBe(0);
    server.close();
  });
  it('gives up when the run ends', async () => {
    const token = { isCancellationRequested: false };
    setTimeout(() => (token.isCancellationRequested = true), 100);
    expect(await untilListening(await freePort(), token as CancellationToken)).toBe(false);
  });
});
