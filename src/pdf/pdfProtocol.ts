/** Messages between the PDF editor and its webview. Pure: no `vscode` import. */

export type PdfAction = 'zoomIn' | 'zoomOut' | 'actualSize' | 'fitWidth' | 'find';

export type ToPdfWebview =
  | { type: 'document'; data: ArrayBuffer }
  | { type: 'action'; action: PdfAction };

export type FromPdfWebview =
  | { type: 'ready' }
  | { type: 'error'; message: string };

/** The webview keeps the PDF in memory; the extension re-sends it when the file changes on disk. */
export const PDF_VIEW_TYPE = 'unintellij.pdfViewer';
