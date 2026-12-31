/**
 * Conflicts dialog UI (webview), after IntelliJ's: the files in conflict with what each side did,
 * Accept Yours / Accept Theirs / Merge… on the right.
 */
import type { ConflictRow, ConflictsModel, FromConflictsView, ToConflictsView } from '../vcs/conflictsProtocol';
import type { OperationKind, SideChange } from '../vcs/operationLogic';
import { setLanguage, t, type Language } from '../i18n/i18n';

setLanguage((document.body.dataset.lang as Language | undefined) ?? 'en');

declare function acquireVsCodeApi(): { postMessage(message: FromConflictsView): void };
const vscode = acquireVsCodeApi();

let model: ConflictsModel = { files: [] };
let selection = new Set<string>();
let anchor: string | undefined;

type Child = Node | string | false | null | undefined;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('on') && typeof value === 'function') {
      el.addEventListener(name.slice(2).toLowerCase(), value as EventListener);
    } else if (name === 'className') {
      el.className = String(value);
    } else if (typeof value === 'boolean') {
      if (value) {
        el.setAttribute(name, '');
      }
    } else if (value !== undefined && value !== null) {
      el.setAttribute(name, String(value));
    }
  }
  for (const child of children) {
    if (child !== false && child !== null && child !== undefined) {
      el.append(child);
    }
  }
  return el;
}

const CHANGE_LABELS: Record<SideChange, string> = { modified: t('Modified'), added: t('Added'), deleted: t('Deleted'), none: '' };

const LABELS: Record<OperationKind, string> = { merge: t('Merge'), rebase: t('Rebase'), 'cherry-pick': t('Cherry-pick'), revert: t('Revert') };

function heading(operation: OperationKind | undefined, count: number): string {
  const files = count === 1 ? t('1 file') : t('{0} files', count);
  switch (operation) {
    case 'rebase':
      return t('The rebase stopped: there are conflicts in {0}.', files);
    case 'cherry-pick':
      return t('The cherry-pick stopped: there are conflicts in {0}.', files);
    case 'revert':
      return t('The revert stopped: there are conflicts in {0}.', files);
    default:
      return t('There are conflicts in {0}.', files);
  }
}

function select(path: string, event: MouseEvent): void {
  const paths = model.files.map((f) => f.path);
  if (event.shiftKey && anchor && paths.includes(anchor)) {
    const [from, to] = [paths.indexOf(anchor), paths.indexOf(path)].sort((a, b) => a - b);
    selection = new Set(paths.slice(from, to + 1));
  } else if (event.ctrlKey || event.metaKey) {
    if (selection.has(path)) {
      selection.delete(path);
    } else {
      selection.add(path);
    }
    anchor = path;
  } else {
    selection = new Set([path]);
    anchor = path;
  }
  render();
}

function row(file: ConflictRow): HTMLElement {
  return h(
    'tr',
    {
      className: selection.has(file.path) ? 'selected' : '',
      title: `${file.dir ? `${file.dir}/` : ''}${file.name}`,
      onClick: (e: MouseEvent) => select(file.path, e),
      onDblclick: () => file.mergeable && vscode.postMessage({ type: 'merge', path: file.path }),
    },
    h(
      'td',
      { className: 'name' },
      file.icon && h('img', { className: 'file-icon dark', src: file.icon.dark, alt: '' }),
      file.icon && h('img', { className: 'file-icon light', src: file.icon.light, alt: '' }),
      h('span', { className: 'file' }, file.name),
      file.dir && h('span', { className: 'dir' }, file.dir),
    ),
    h('td', {}, CHANGE_LABELS[file.yours]),
    h('td', {}, CHANGE_LABELS[file.theirs]),
  );
}

function render(): void {
  const chosen = model.files.filter((f) => selection.has(f.path));
  const paths = chosen.map((f) => f.path);
  const rebase = model.operation === 'rebase';
  const app = document.getElementById('app')!;
  if (model.files.length === 0) {
    const { operation } = model;
    if (!operation) {
      app.replaceChildren(h('div', { className: 'empty' }, t('No merge conflicts.')));
      return;
    }
    // Resolved elsewhere, in an editor or a terminal: the operation still waits.
    app.replaceChildren(
      h('p', { className: 'heading' }, t('All conflicts are resolved.')),
      h('div', { className: 'buttons' }, h('button', { onClick: () => vscode.postMessage({ type: 'continue' }) }, t('Continue {0}', LABELS[operation])), h('button', { onClick: () => vscode.postMessage({ type: 'abort' }) }, t('Abort {0}', LABELS[operation]))),
    );
    return;
  }
  const table = h(
    'table',
    {},
    h('thead', {}, h('tr', {}, h('th', {}, t('Name')), h('th', {}, t('Yours')), h('th', {}, t('Theirs')))),
    h('tbody', {}, ...model.files.map(row)),
  );
  const buttons = h(
    'div',
    { className: 'buttons' },
    h('button', { disabled: chosen.length === 0, onClick: () => vscode.postMessage({ type: 'accept', side: 'yours', paths }) }, t('Accept Yours')),
    h('button', { disabled: chosen.length === 0, onClick: () => vscode.postMessage({ type: 'accept', side: 'theirs', paths }) }, t('Accept Theirs')),
    h('button', { disabled: chosen.length !== 1 || !chosen[0].mergeable, onClick: () => vscode.postMessage({ type: 'merge', path: chosen[0].path }) }, t('Merge…')),
    model.checkout && h('button', { className: 'abort', onClick: () => vscode.postMessage({ type: 'abort' }) }, t('Abort Checkout')),
  );
  app.replaceChildren(
    h('p', { className: 'heading' }, heading(model.operation, model.files.length)),
    h('div', { className: 'body' }, h('div', { className: 'files' }, table), buttons),
    h('p', { className: 'hint' }, rebase ? t('During a rebase, "Yours" is the branch being rebased onto and "Theirs" your commits') : model.checkout ? t('"Yours" is the branch you are on, "Theirs" your changes') : t('"Yours" is the branch you are on, "Theirs" the one being merged in')),
  );
}

window.addEventListener('message', (event: MessageEvent<ToConflictsView>) => {
  if (event.data.type === 'model') {
    model = event.data.model;
    const known = new Set(model.files.map((f) => f.path));
    selection = new Set([...selection].filter((p) => known.has(p)));
    render();
  }
});

vscode.postMessage({ type: 'ready' });
