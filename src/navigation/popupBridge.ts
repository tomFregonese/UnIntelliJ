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
 * secret are accepted.
 */
export class PopupBridge implements vscode.Disposable {
  private readonly server: WebSocketServer;
  private client: WebSocket | undefined;
  private readonly token = randomBytes(24).toString('hex');
  private readonly received = new vscode.EventEmitter<FromWindow>();
  readonly onMessage = this.received.event;
  /** "port secret", for the hidden status bar entry the window's script reads. */
  readonly address: Promise<string>;

  constructor() {
    let publish: (address: string) => void = () => undefined;
    this.address = new Promise((resolve) => (publish = resolve));
    this.server = new WebSocketServer({
      host: '127.0.0.1',
      port: 0,
      maxPayload: 64 * 1024,
      verifyClient: ({ origin, req }: { origin: string; req: IncomingMessage }) => origin === 'vscode-file://vscode-app' && new URL(req.url ?? '/', 'ws://localhost').searchParams.get('token') === this.token,
    });
    this.server.on('listening', () => {
      const address = this.server.address();
      if (typeof address === 'object' && address) {
        publish(`${address.port} ${this.token}`);
      }
    });
    this.server.on('connection', (socket) => {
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
    this.server.on('error', () => undefined);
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
    this.client?.close();
    this.server.close();
    this.received.dispose();
  }
}
