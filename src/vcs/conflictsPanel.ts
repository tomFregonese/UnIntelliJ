import { randomBytes } from 'node:crypto';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { language, t } from '../i18n/i18n';
import { fileIconPath } from '../search/fileIcons';
import type { BranchSwitch } from './branchSwitch';
import type { ConflictRow, ConflictsModel, FromConflictsView, ToConflictsView } from './conflictsProtocol';
import { conflictSides, type OperationAction, Side } from './operationLogic';
import type { VcsService } from './vcsService';

interface Actions {
  accept(side: Side, paths: string[]): Promise<void>;
  merge(path: string): Promise<void>;
  run(action: OperationAction): Promise<void>;
}

/** IntelliJ's Conflicts dialog, as an editor tab: the files in conflict, with Accept Yours, Accept Theirs and Merge…. */
export class ConflictsPanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private readonly subscription: vscode.Disposable;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly vcs: VcsService,
    private readonly branchSwitch: BranchSwitch,
    private readonly actions: Actions,
  ) {
    this.subscription = vcs.onDidChange(() => this.post());
  }

  async show(): Promise<void> {
    if (this.panel) {
      this.panel.reveal();
      this.post();
      return;
    }
    const panel = vscode.window.createWebviewPanel('unintellij.conflicts', t('Conflicts'), vscode.ViewColumn.Active, {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'dist'), vscode.Uri.joinPath(this.extensionUri, 'media'), vscode.Uri.joinPath(this.extensionUri, 'icons')],
    });
    this.panel = panel;
    panel.webview.html = this.html(panel.webview);
    panel.webview.onDidReceiveMessage((message: FromConflictsView) => {
      switch (message.type) {
        case 'ready':
          this.post();
          break;
        case 'accept':
          void this.actions.accept(message.side, message.paths);
          break;
        case 'merge':
          void this.actions.merge(message.path);
          break;
        case 'continue':
        case 'abort':
          void this.actions.run(message.type);
          break;
      }
    });
    panel.onDidDispose(() => (this.panel = undefined));
  }

  close(): void {
    this.panel?.dispose();
  }

  model(webview?: vscode.Webview): ConflictsModel {
    const root = this.vcs.repository?.rootUri.fsPath ?? '';
    const files: ConflictRow[] = this.vcs.conflicts().map((c) => {
      const sides = conflictSides(c.status);
      const name = path.basename(c.path);
      const icon = webview ? fileIconPath(this.extensionUri, name) : undefined;
      return {
        path: c.path,
        name,
        dir: path.relative(root, path.dirname(c.path)).split(path.sep).join('/'),
        ...sides,
        mergeable: sides.yours !== 'deleted' && sides.yours !== 'none' && sides.theirs !== 'deleted' && sides.theirs !== 'none',
        icon: icon && webview ? { dark: webview.asWebviewUri(icon.dark).toString(), light: webview.asWebviewUri(icon.light).toString() } : undefined,
      };
    });
    return { operation: this.vcs.operation, checkout: !this.vcs.operation && this.branchSwitch.canAbort, files };
  }

  private post(): void {
    if (this.panel) {
      void this.panel.webview.postMessage({ type: 'model', model: this.model(this.panel.webview) } satisfies ToConflictsView);
    }
  }

  private html(webview: vscode.Webview): string {
    const nonce = randomBytes(16).toString('base64');
    const uri = (...parts: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, ...parts));
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; font-src ${webview.cspSource}; img-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${uri('media', 'controls.css')}">
<link rel="stylesheet" href="${uri('media', 'conflicts.css')}">
</head>
<body data-lang="${language()}">
<div id="app"></div>
<script nonce="${nonce}" src="${uri('dist', 'webview', 'conflicts.js')}"></script>
</body>
</html>`;
  }

  dispose(): void {
    this.subscription.dispose();
    this.panel?.dispose();
  }
}
