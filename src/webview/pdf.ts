/**
 * PDF viewer (runs in the webview): pdf.js pages in a continuous scroll, with trackpad pinch and
 * Ctrl + wheel zoom around the pointer, and a small search box (⌘F / Ctrl+F). No toolbar: the whole
 * area is the document. Everything is bundled, nothing is loaded from the network.
 */
import * as pdfjs from 'pdfjs-dist/build/pdf.mjs';
import { EventBus, PDFFindController, PDFLinkService, PDFViewer } from 'pdfjs-dist/web/pdf_viewer.mjs';
import { setLanguage, t, type Language } from '../i18n/i18n';
import type { FromPdfWebview, PdfAction, ToPdfWebview } from '../pdf/pdfProtocol';
import { toBytes } from './pdf/bytes';
import { wheelScale } from './pdf/zoom';

setLanguage((document.body.dataset.lang as Language | undefined) ?? 'en');

declare function acquireVsCodeApi(): { postMessage(message: FromPdfWebview): void; getState(): ViewState | undefined; setState(state: ViewState): void };
const vscode = acquireVsCodeApi();

interface ViewState {
  scale?: string;
  scrollTop?: number;
  scrollLeft?: number;
}

const base = document.body.dataset.base ?? '';
const container = document.getElementById('container') as HTMLDivElement;
const viewerElement = document.getElementById('viewer') as HTMLDivElement;
const messageElement = document.getElementById('message') as HTMLDivElement;

const eventBus = new EventBus();
const linkService = new PDFLinkService({ eventBus });
const findController = new PDFFindController({ linkService, eventBus, updateMatchesCountOnProgress: true });
const viewer = new PDFViewer({ container, viewer: viewerElement, eventBus, linkService, findController, textLayerMode: 1, maxCanvasPixels: 2 ** 25 });
linkService.setViewer(viewer);

let saved = vscode.getState() ?? {};
let restoring = true;
let loaded: pdfjs.PDFDocumentLoadingTask | undefined;

function showMessage(text: string | undefined): void {
  messageElement.hidden = text === undefined;
  messageElement.textContent = text ?? '';
}

/** pdf.js runs its parser in a worker; a webview cannot start a worker from its resource URL, so the bundled script is started from a copy. */
async function startWorker(): Promise<void> {
  const script = await (await fetch(`${base}/pdf.worker.min.mjs`)).text();
  pdfjs.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([script], { type: 'text/javascript' }));
}

async function open(data: Uint8Array): Promise<void> {
  const previous = loaded;
  const task = pdfjs.getDocument({
    data,
    cMapUrl: `${base}/cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}/standard_fonts/`,
    iccUrl: `${base}/iccs/`,
    wasmUrl: `${base}/wasm/`,
  });
  task.onPassword = (answer: (password: string) => void, reason: number) => askPassword(answer, reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
  let pdf: pdfjs.PDFDocumentProxy;
  try {
    pdf = await task.promise;
  } catch (error) {
    showMessage(t('Cannot display this file: {0}', error instanceof Error ? error.message : String(error)));
    vscode.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    return;
  }
  showMessage(undefined);
  // Same place after a reload of the file.
  if (previous) {
    saved = { scale: viewer.currentScaleValue, scrollTop: container.scrollTop, scrollLeft: container.scrollLeft };
  }
  restoring = true;
  loaded = task;
  viewer.setDocument(pdf);
  linkService.setDocument(pdf, null);
  findController.setDocument(pdf);
  void previous?.destroy();
}

function askPassword(answer: (password: string) => void, wrong: boolean): void {
  messageElement.hidden = false;
  messageElement.replaceChildren();
  const input = document.createElement('input');
  input.type = 'password';
  input.placeholder = wrong ? t('Wrong password, try again') : t('This document is password protected');
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && input.value) {
      answer(input.value);
    }
  });
  messageElement.append(input);
  input.focus();
}

eventBus.on('pagesinit', () => {
  viewer.currentScaleValue = saved.scale ?? 'auto';
});
eventBus.on('pagesloaded', () => {
  if (saved.scrollTop !== undefined) {
    container.scrollTop = saved.scrollTop;
    container.scrollLeft = saved.scrollLeft ?? 0;
  }
  restoring = false;
  container.focus({ preventScroll: true });
});

let saving: number | undefined;
function remember(): void {
  if (restoring) {
    return;
  }
  window.clearTimeout(saving);
  saving = window.setTimeout(() => vscode.setState({ scale: viewer.currentScaleValue, scrollTop: container.scrollTop, scrollLeft: container.scrollLeft }), 200);
}
container.addEventListener('scroll', remember, { passive: true });
eventBus.on('scalechanging', remember);

// Zoom: a trackpad pinch arrives as a wheel event with ctrlKey set, like Ctrl + wheel.
let target: number | undefined;
let idle: number | undefined;
container.addEventListener(
  'wheel',
  (event) => {
    if (!event.ctrlKey) {
      return;
    }
    event.preventDefault();
    target = wheelScale(target ?? viewer.currentScale, event.deltaY, event.deltaMode);
    viewer.updateScale({ scaleFactor: target / viewer.currentScale, drawingDelay: 120, origin: [event.clientX, event.clientY] });
    window.clearTimeout(idle);
    idle = window.setTimeout(() => (target = undefined), 250);
  },
  { passive: false },
);

function act(action: PdfAction): void {
  switch (action) {
    case 'zoomIn':
      viewer.increaseScale({ steps: 1 });
      break;
    case 'zoomOut':
      viewer.decreaseScale({ steps: 1 });
      break;
    case 'actualSize':
      viewer.currentScaleValue = 'page-actual';
      break;
    case 'fitWidth':
      viewer.currentScaleValue = 'page-width';
      break;
    case 'find':
      openFind();
      break;
  }
}

// Search.
const findBox = document.createElement('div');
findBox.id = 'find';
findBox.hidden = true;
const findInput = document.createElement('input');
findInput.type = 'text';
findInput.spellcheck = false;
findInput.placeholder = t('Find');
findInput.setAttribute('aria-label', t('Find'));
const findCount = document.createElement('span');
findCount.id = 'find-count';
const button = (label: string, title: string, onClick: () => void): HTMLButtonElement => {
  const b = document.createElement('button');
  b.textContent = label;
  b.title = title;
  b.addEventListener('click', onClick);
  return b;
};
let matchCase = false;
const caseButton = button('Aa', t('Match Case'), () => {
  matchCase = !matchCase;
  caseButton.classList.toggle('on', matchCase);
  search(false);
});
findBox.append(findInput, findCount, caseButton, button('↑', t('Previous Occurrence'), () => search(true, true)), button('↓', t('Next Occurrence'), () => search(true)), button('✕', t('Close'), closeFind));
document.body.append(findBox);

function search(again: boolean, previous = false): void {
  eventBus.dispatch('find', { source: findInput, type: again ? 'again' : '', query: findInput.value, caseSensitive: matchCase, entireWord: false, highlightAll: true, findPrevious: previous, matchDiacritics: false });
}

function openFind(): void {
  findBox.hidden = false;
  const selection = window.getSelection()?.toString().trim();
  if (selection && !selection.includes('\n')) {
    findInput.value = selection;
    search(false);
  }
  findInput.focus();
  findInput.select();
}

function closeFind(): void {
  findBox.hidden = true;
  eventBus.dispatch('findbarclose', { source: findInput });
  container.focus({ preventScroll: true });
}

findInput.addEventListener('input', () => search(false));
findInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') {
    event.preventDefault();
    search(true, event.shiftKey);
  } else if (event.key === 'Escape') {
    closeFind();
  }
});
function showCount({ current, total }: { current: number; total: number }): void {
  findCount.textContent = !findInput.value ? '' : total ? t('{0} of {1}', current, total) : t('No results');
  findInput.classList.toggle('none', !!findInput.value && !total);
}
eventBus.on('updatefindmatchescount', (e: { matchesCount: { current: number; total: number } }) => showCount(e.matchesCount));
eventBus.on('updatefindcontrolstate', (e: { matchesCount: { current: number; total: number } }) => showCount(e.matchesCount));

// ⌘F / Ctrl+F also from the page; F3 / ⌘G for the next occurrence.
window.addEventListener('keydown', (event) => {
  const mod = event.metaKey || event.ctrlKey;
  if (mod && event.key.toLowerCase() === 'f') {
    event.preventDefault();
    openFind();
  } else if ((event.key === 'F3' || (mod && event.key.toLowerCase() === 'g')) && findInput.value) {
    event.preventDefault();
    search(true, event.shiftKey);
  } else if (event.key === 'Escape' && !findBox.hidden) {
    closeFind();
  }
});

window.addEventListener('message', (event: MessageEvent<ToPdfWebview>) => {
  const message = event.data;
  if (message.type === 'document') {
    void open(toBytes(message.data));
  } else {
    act(message.action);
  }
});

void startWorker().then(
  () => vscode.postMessage({ type: 'ready' }),
  (error: unknown) => showMessage(t('Cannot display this file: {0}', error instanceof Error ? error.message : String(error))),
);
