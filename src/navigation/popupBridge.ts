import { randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import * as vscode from 'vscode';
import { WebSocket, WebSocketServer } from 'ws';

/** Messages from the window (islands.js). */
export type FromWindow = { type: 'hello'; protocol: number } | { type: 'theme'; classes: string[] } | { type: 'open'; id: number; index: number; toSide: boolean } | { type: 'closed'; id: number } | { type: 'located'; entry: string; left: number; top?: number };

/** How long the window's script has to answer: one older than the extension never does. */
const ANSWER_MS = 200;

/** Version of the messages: islands.js older than the extension (window not reloaded) is not used. */
export const POPUP_PROTOCOL = 1;

/**
 * Link to the Islands+ script in this window, for popups VS Code's API cannot draw (IntelliJ's Show
 * Usages): a WebSocket server on 127.0.0.1, its port and a secret published in a hidden status bar
 * entry that only this window's script reads. Only connections from VS Code's own pages with the
 * secret are accepted. Nothing listens until `open`: Islands+ opens it only while it is in use.
 */
export class PopupBridge implements vscode.Disposable {
  private server: WebSocketServer | undefined;
  private client: WebSocket | undefined;
  private readonly received = new vscode.EventEmitter<FromWindow>();
  readonly onMessage = this.received.event;

  /** Starts listening, unless it does already. `publish` gets "port secret", for the hidden status bar entry the window's script reads. */
  open(publish: (address: string) => void): void {
    if (this.server) {
      return;
    }
    const token = randomBytes(24).toString('hex');
    const server = new WebSocketServer({
      host: '127.0.0.1',
      port: 0,
      maxPayload: 64 * 1024,
      verifyClient: ({ origin, req }: { origin: string; req: IncomingMessage }) => origin === 'vscode-file://vscode-app' && new URL(req.url ?? '/', 'ws://localhost').searchParams.get('token') === token,
    });
    this.server = server;
    server.on('listening', () => {
      const address = server.address();
      if (typeof address === 'object' && address) {
        publish(`${address.port} ${token}`);
      }
    });
    server.on('connection', (socket) => {
      socket.on('message', (data) => {
        let message: FromWindow;
        try {
          message = JSON.parse(String(data)) as FromWindow;
        } catch {
          return;
        }
        if (message.type === 'hello') {
          if (message.protocol !== POPUP_PROTOCOL) {
            socket.close();
            return;
          }
          // The newest connection wins (the window was reloaded).
          this.client?.close();
          this.client = socket;
        }
        if (socket === this.client) {
          this.received.fire(message);
        }
      });
      socket.on('close', () => {
        if (this.client === socket) {
          this.client = undefined;
        }
      });
    });
    server.on('error', () => undefined);
  }

  /** Stops listening and ends the connections. */
  close(): void {
    this.server?.clients.forEach((client) => client.terminate());
    this.server?.close();
    this.server = undefined;
    this.client = undefined;
  }

  /** Whether the window's script is listening (Islands+ on, window reloaded since the update). */
  get connected(): boolean {
    return this.client?.readyState === WebSocket.OPEN;
  }

  send(message: unknown): boolean {
    if (!this.connected) {
      return false;
    }
    this.client!.send(JSON.stringify(message));
    return true;
  }

  /** Where a status bar entry is in the window; `top` only when it is in the title bar. */
  async locate(entry: string): Promise<{ left: number; top?: number } | undefined> {
    if (!this.connected) {
      return undefined;
    }
    return new Promise((resolve) => {
      const done = (place?: { left: number; top?: number }): void => {
        clearTimeout(timer);
        listener.dispose();
        resolve(place);
      };
      const timer = setTimeout(done, ANSWER_MS);
      const listener = this.onMessage((message) => message.type === 'located' && message.entry === entry && done({ left: message.left, top: message.top }));
      this.send({ type: 'locate', entry });
    });
  }

  dispose(): void {
    this.close();
    this.received.dispose();
  }
}
