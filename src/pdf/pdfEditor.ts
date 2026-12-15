import { randomBytes } from 'node:crypto';
import { posix } from 'node:path';
import * as vscode from 'vscode';
import { language, t } from '../i18n/i18n';
import { FromPdfWebview, PDF_VIEW_TYPE, PdfAction, ToPdfWebview } from './pdfProtocol';

class PdfDocument implements vscode.CustomDocument {
  constructor(readonly uri: vscode.Uri) {}
  dispose(): void {}
}

/**
 * Opens `.pdf` files in the editor area. Everything is local: pdf.js and its fonts are bundled, the
 * webview has no network access (its Content-Security-Policy allows no remote source).
 */
export class PdfEditorProvider implements vscode.CustomReadonlyEditorProvider<PdfDocument>, vscode.Disposable {
  private readonly panels = new Set<vscode.WebviewPanel>();
  private readonly disposables: vscode.Disposable[] = [];

  constructor(private readonly extensionUri: vscode.Uri) {
    this.disposables.push(
      vscode.window.registerCustomEditorProvider(PDF_VIEW_TYPE, this, { webviewOptions: { retainContextWhenHidden: false }, supportsMultipleEditorsPerDocument: true }),
      ...(['zoomIn', 'zoomOut', 'actualSize', 'fitWidth', 'find'] as const).map((action) => vscode.commands.registerCommand(`unintellij.pdf.${action}`, () => this.send(action))),
    );
  }

  openCustomDocument(uri: vscode.Uri): PdfDocument {
    return new PdfDocument(uri);
  }

  resolveCustomEditor(document: PdfDocument, panel: vscode.WebviewPanel): void {
    this.panels.add(panel);
    panel.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'dist'), vscode.Uri.joinPath(this.extensionUri, 'media')] };
    panel.webview.html = this.html(panel.webview);

    const load = async (): Promise<void> => {
      try {
        const bytes = await vscode.workspace.fs.readFile(document.uri);
        // An ArrayBuffer crosses to the webview as binary data (a typed array would be turned into JSON).
        const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        await panel.webview.postMessage({ type: 'document', data } satisfies ToPdfWebview);
      } catch (error) {
        void vscode.window.showErrorMessage(t('Cannot read {0}: {1}', document.uri.fsPath, error instanceof Error ? error.message : String(error)));
      }
    };
    // A PDF rebuilt by another tool (LaTeX, a report generator) is shown again, at the same place.
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.joinPath(document.uri, '..'), posix.basename(document.uri.path)));
    let reload: NodeJS.Timeout | undefined;
    const changed = (): void => {
      clearTimeout(reload);
      reload = setTimeout(() => void load(), 300);
    };
    watcher.onDidChange(changed);
    watcher.onDidCreate(changed);

    panel.webview.onDidReceiveMessage((message: FromPdfWebview) => {
      if (message.type === 'ready') {
        void load();
      } else {
        void vscode.window.showErrorMessage(t('Cannot display {0}: {1}', document.uri.fsPath, message.message));
      }
    });
    panel.onDidDispose(() => {
      clearTimeout(reload);
      watcher.dispose();
      this.panels.delete(panel);
    });
  }

  /** Zoom and search commands act on the PDF in front. */
  private send(action: PdfAction): void {
    const panel = [...this.panels].find((p) => p.active);
    void panel?.webview.postMessage({ type: 'action', action } satisfies ToPdfWebview);
  }

  private html(webview: vscode.Webview): string {
    const nonce = randomBytes(16).toString('base64');
    const uri = (...segments: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, ...segments));
    const dist = uri('dist', 'pdf');
    // connect-src: the bundled worker, fonts and color profiles are fetched from the extension folder.
    // worker-src blob:: pdf.js starts its worker from a copy of the bundled script (see webview/pdf.ts).
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; font-src ${webview.cspSource} data:; img-src ${webview.cspSource} data: blob:; connect-src ${webview.cspSource}; worker-src blob:; script-src 'nonce-${nonce}' 'wasm-unsafe-eval';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${dist}/pdf_viewer.css">
<link rel="stylesheet" href="${uri('media', 'pdf.css')}">
</head>
<body data-lang="${language()}" data-base="${dist}">
<div id="container" tabindex="0"><div id="viewer" class="pdfViewer"></div></div>
<div id="message" hidden></div>
<script nonce="${nonce}" src="${uri('dist', 'webview', 'pdf.js')}"></script>
</body>
</html>`;
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
