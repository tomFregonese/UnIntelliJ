/**
 * Database results panel (runs in the webview): tabs, toolbar (rerun, cancel, copy, CSV), grid,
 * status line, NOTICE output; table data tabs add WHERE / ORDER BY filters and pages.
 */
import type { FromResultsWebview, ResultsModel, ResultTab, ToResultsWebview } from '../database/resultsProtocol';
import { setLanguage, t, type Language } from '../i18n/i18n';
import { h } from './results/dom';
import { renderTableFilters } from './results/filterBar';
import { afterRender, grid, onKey, pendingBar, pendingCount, toolbarItems } from './results/tableEditor';

setLanguage((document.body.dataset.lang as Language | undefined) ?? 'en');

declare function acquireVsCodeApi(): { postMessage(message: FromResultsWebview): void };
const vscode = acquireVsCodeApi();

let model: ResultsModel = { tabs: [] };
let active: string | undefined;
let lastShown: string | undefined;

const tool = (icon: string, title: string, onClick: () => void, disabled = false): HTMLElement =>
  h('button', { className: 'tool', title, disabled, onClick }, h('span', { className: `icon icon-${icon}` }));

/** The error of a script belongs to its output, not to the results it got before. */
const failed = (tab: ResultTab): boolean => tab.error !== undefined && !tab.results?.shown;

function status(tab: ResultTab): string {
  if (tab.running) {
    return t('Running…');
  }
  if (failed(tab)) {
    return t('Failed');
  }
  const time = t('{0} ms', tab.durationMs);
  if (tab.columns.length === 0) {
    return tab.rowCount !== null ? t('{0}: {1} rows affected in {2}', tab.command || 'OK', tab.rowCount, time) : t('{0} in {1}', tab.command || 'OK', time);
  }
  const shown = tab.truncated ? t('first {0} rows', tab.rows.length) : t('{0} rows', tab.rows.length);
  return t('{0} retrieved in {1}', shown, time);
}

const post = (message: FromResultsWebview): void => vscode.postMessage(message);

function currentTab(): ResultTab | undefined {
  return model.tabs.find((x) => x.id === active) ?? model.tabs[model.tabs.length - 1];
}

function render(): void {
  const app = document.getElementById('app')!;
  if (model.tabs.length === 0) {
    app.replaceChildren(h('div', { className: 'empty' }, t('Run a statement with Ctrl+Enter (⌘↩ on macOS) in a .sql file attached to a data source.')));
    return;
  }
  const tab = model.tabs.find((x) => x.id === active) ?? model.tabs[model.tabs.length - 1];
  active = tab.id;
  const tabs = h(
    'div',
    { className: 'tabs' },
    ...model.tabs.map((x) =>
      h(
        'div',
        {
          className: `tab${x.id === tab.id ? ' active' : ''}`,
          title: x.sql,
          onClick: () => ((active = x.id), vscode.postMessage({ type: 'select', id: x.id }), render()),
          // A middle click closes; its press alone would start Chromium's autoscroll on Windows.
          onMouseDown: (e: MouseEvent) => e.button === 1 && e.preventDefault(),
          onAuxClick: (e: MouseEvent) => e.button === 1 && vscode.postMessage({ type: 'close', id: x.id }),
        },
        x.color && h('span', { className: 'dot', style: `background:${x.color}` }),
        h('span', { className: x.error ? 'error-text' : '' }, `${x.source}: ${x.title}`),
        h('span', { className: 'close icon icon-close', title: t('Close Tab'), onClick: (e: Event) => (e.stopPropagation(), vscode.postMessage({ type: 'close', id: x.id })) }),
      ),
    ),
  );
  const toolbar = h(
    'div',
    { className: 'toolbar' },
    tool('refresh', t('Rerun'), () => vscode.postMessage({ type: 'rerun', id: tab.id, pending: pendingCount(tab) }), tab.running),
    tool('debug-stop', t('Cancel Running Statements'), () => vscode.postMessage({ type: 'cancel', id: tab.id }), !tab.running),
    tool('copy', t('Copy'), () => vscode.postMessage({ type: 'copy', id: tab.id }), tab.rows.length === 0),
    tool('export', t('Export to CSV…'), () => vscode.postMessage({ type: 'exportCsv', id: tab.id }), tab.rows.length === 0),
    ...toolbarItems(tab, tool, render),
    h('span', { className: `status${failed(tab) ? ' error-text' : ''}` }, status(tab)),
  );
  const body: HTMLElement[] = [];
  if (tab.table) {
    body.push(renderTableFilters(tab, post, pendingCount, tool));
  }
  if (tab.results) {
    const { titles, shown } = tab.results;
    body.push(
      h(
        'div',
        { className: 'tabs results' },
        ...titles.map((title, index) => h('div', { className: `tab${index === shown ? ' active' : ''}`, title, onClick: () => post({ type: 'result', id: tab.id, index }) }, title)),
      ),
    );
  }
  if (failed(tab)) {
    body.push(h('pre', { className: 'error' }, tab.error));
  } else if (tab.edit && tab.columns.length > 0) {
    const bar = pendingBar(tab, post, render);
    if (bar) {
      body.push(bar);
    }
    body.push(grid(tab, tab.table ? tab.table.page * tab.table.pageSize : 0, render));
  } else if (tab.columns.length > 0) {
    body.push(
      h(
        'div',
        { className: 'grid-wrap' },
        h(
          'table',
          { className: 'grid' },
          h('thead', {}, h('tr', {}, h('th', { className: 'num' }), ...tab.columns.map((c) => h('th', {}, c)))),
          h('tbody', {}, ...tab.rows.map((r, i) => h('tr', {}, h('td', { className: 'num' }, String(i + 1 + (tab.table ? tab.table.page * tab.table.pageSize : 0))), ...r.map((v) => h('td', { className: v === null ? 'null' : '' }, v ?? 'null'))))),
        ),
      ),
    );
  }
  if (tab.notices.length > 0 && !tab.results?.shown) {
    body.push(h('pre', { className: 'notices' }, tab.notices.join('\n')));
  }
  // The same rows (not another tab, a reload or a page): the grid stays where it was scrolled.
  const shown = `${tab.id}:${tab.edit?.version}:${tab.table?.page}:${tab.rows.length}:${tab.results?.shown}`;
  const scrolled = shown === lastShown ? document.querySelector('.grid-wrap') : null;
  lastShown = shown;
  const { scrollTop, scrollLeft } = scrolled ?? { scrollTop: 0, scrollLeft: 0 };
  app.replaceChildren(...(model.single ? [] : [tabs]), toolbar, ...body);
  const wrap = document.querySelector('.grid-wrap');
  if (wrap && scrolled) {
    wrap.scrollTop = scrollTop;
    wrap.scrollLeft = scrollLeft;
  }
  if (tab.edit) {
    afterRender(tab, render);
  }
}

document.addEventListener('keydown', (e) => {
  const tab = currentTab();
  if (tab && onKey(e, tab, post, render)) {
    e.preventDefault();
    e.stopPropagation();
  }
});

window.addEventListener('message', (event: MessageEvent<ToResultsWebview>) => {
  if (event.data.type === 'model') {
    model = event.data.model;
    active = model.active ?? active;
    render();
  }
});

vscode.postMessage({ type: 'ready' });
render();
