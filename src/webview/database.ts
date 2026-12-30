/**
 * Database tool window (webview): the tree of data sources, with IntelliJ's speed search typed
 * into a box at the top left, keyboard navigation, drag and drop of data sources and folders.
 */
import type { DragItem, FromDatabaseView, ToDatabaseView, TreeRow } from '../database/databaseProtocol';
import { setLanguage, t, type Language } from '../i18n/i18n';
import { matchRanges, pickMatch, speedSearchMatch, step } from '../search/speedSearch';
import { h } from './results/dom';

setLanguage((document.body.dataset.lang as Language | undefined) ?? 'en');

declare function acquireVsCodeApi(): { postMessage(message: FromDatabaseView): void; getState(): { selected?: string } | undefined; setState(state: unknown): void };
const vscode = acquireVsCodeApi();

let rows: TreeRow[] = [];
let empty: string | undefined;
let selected: string | undefined = vscode.getState()?.selected;
/** Speed search: the typed text; undefined when no search is going on. */
let query: string | undefined;

const post = (message: FromDatabaseView): void => vscode.postMessage(message);

const isTable = (row: TreeRow): boolean => row.icon === 'table' || row.icon === 'view';

function iconUrl(name: string): string {
  const light = document.body.classList.contains('vscode-light') || document.body.classList.contains('vscode-high-contrast-light');
  const base = document.body.dataset.media ?? '';
  return name === 'folder' ? `${document.body.dataset.icons}/folder${light ? '_light' : ''}.svg` : `${base}/${name}-${light ? 'light' : 'dark'}.svg`;
}

const positionsOf = (row: TreeRow): number[] | undefined => (query ? speedSearchMatch(query, row.label) : undefined);

function labelNodes(row: TreeRow): (string | HTMLElement)[] {
  const positions = positionsOf(row);
  if (!positions) {
    return [row.label];
  }
  const parts: (string | HTMLElement)[] = [];
  let at = 0;
  for (const [start, end] of matchRanges(positions)) {
    parts.push(row.label.slice(at, start), h('mark', { className: 'speed-match' }, row.label.slice(start, end)));
    at = end;
  }
  parts.push(row.label.slice(at));
  return parts;
}

/** Selects a row without redrawing the tree (a redraw between the two clicks of a double-click would lose it). */
function select(key: string | undefined, scroll = true): void {
  selected = key;
  vscode.setState({ selected });
  post({ type: 'select', key });
  for (const row of document.querySelectorAll<HTMLElement>('.row')) {
    row.classList.toggle('selected', row.dataset.key === key);
  }
  if (scroll) {
    document.querySelector('.row.selected')?.scrollIntoView({ block: 'nearest' });
  }
}

function renderRow(row: TreeRow): HTMLElement {
  const dragging = row.drag;
  const element = h(
    'div',
    {
      className: `row${row.key === selected ? ' selected' : ''}${row.error ? ' error' : ''}`,
      role: 'treeitem',
      title: row.tooltip,
      draggable: dragging ? 'true' : undefined,
      'data-key': row.key,
      'aria-level': row.depth + 1,
      'aria-expanded': row.expandable ? String(row.expanded) : undefined,
      // The native context menu of the row, entries of package.json (webviewSection).
      'data-vscode-context': JSON.stringify({ webviewSection: row.section ?? 'none', key: row.key, preventDefaultContextMenuItems: true }),
      style: `padding-left:${4 + row.depth * 14}px`,
      onMousedown: (e: MouseEvent) => {
        if ((e.button === 0 || e.button === 2) && row.key !== selected) {
          select(row.key, false);
        }
      },
      // A table opens; the other nodes are containers: double-click expands or collapses them.
      onDblclick: () => (isTable(row) ? post({ type: 'open', key: row.key }) : row.expandable ? post({ type: 'toggle', key: row.key }) : undefined),
    },
    row.expandable
      ? h('span', { className: `twisty icon icon-chevron-${row.expanded ? 'down' : 'right'}`, onClick: (e: Event) => (e.stopPropagation(), post({ type: 'toggle', key: row.key })), onMousedown: (e: Event) => e.stopPropagation() })
      : h('span', { className: 'twisty' }),
    row.icon === 'error' ? h('span', { className: 'error-mark' }, '!') : h('img', { className: 'node-icon', src: iconUrl(row.icon), alt: '' }),
    h('span', { className: 'label' }, ...labelNodes(row)),
    row.loading && h('span', { className: 'muted' }, t('Loading…')),
    row.description && h('span', { className: 'description' }, row.description),
    row.action &&
      h('span', {
        className: 'row-action icon icon-filter',
        title: row.action === 'chooseSchemas' ? t('Choose Schemas…') : t('Choose Databases…'),
        onMousedown: (e: Event) => e.stopPropagation(),
        onClick: (e: Event) => (e.stopPropagation(), post({ type: 'action', key: row.key, action: row.action! })),
      }),
  );
  if (dragging) {
    element.addEventListener('dragstart', (e) => {
      e.dataTransfer?.setData('text/plain', row.label);
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
      }
      dragged = dragging;
    });
    element.addEventListener('dragend', () => (dragged = undefined));
  }
  if (row.dropTarget) {
    element.addEventListener('dragover', (e) => {
      if (dragged) {
        e.preventDefault();
        element.classList.add('drop');
      }
    });
    element.addEventListener('dragleave', () => element.classList.remove('drop'));
    element.addEventListener('drop', (e) => {
      e.preventDefault();
      e.stopPropagation();
      element.classList.remove('drop');
      if (dragged) {
        post({ type: 'drop', items: [dragged], target: row.key });
      }
    });
  }
  return element;
}

let dragged: DragItem | undefined;

function render(): void {
  const app = document.getElementById('app')!;
  const tree = h('div', { className: 'tree', role: 'tree', tabindex: '0' }, ...rows.map(renderRow));
  if (rows.length === 0 && empty) {
    tree.append(h('div', { className: 'empty' }, empty));
  }
  tree.addEventListener('keydown', onKey);
  tree.addEventListener('dragover', (e) => dragged && e.preventDefault());
  tree.addEventListener('drop', (e) => {
    // Under the rows: back to the top of the tree.
    if (dragged) {
      e.preventDefault();
      post({ type: 'drop', items: [dragged] });
    }
  });
  const scroll = document.querySelector('.tree')?.scrollTop ?? 0;
  const hadFocus = document.activeElement?.classList.contains('tree') || document.activeElement === document.body;
  app.replaceChildren(...(query !== undefined ? [searchBox()] : []), tree);
  tree.scrollTop = scroll;
  // Not from a menu or an editor that has the keyboard: a refresh would take it.
  if (hadFocus && document.hasFocus()) {
    tree.focus({ preventScroll: true });
  }
}

window.addEventListener('focus', () => document.activeElement === document.body && document.querySelector<HTMLElement>('.tree')?.focus({ preventScroll: true }));

/** IntelliJ's "Search for:" box: top left of the window, shows what is typed. */
function searchBox(): HTMLElement {
  const found = rows.some((r) => positionsOf(r));
  return h('div', { className: `search${found ? '' : ' no-match'}` }, h('span', { className: 'icon icon-search' }), h('span', { className: 'query' }, query ?? ''));
}

/** Moves the selection to the current, next or previous row matching the search. */
function searchMove(direction?: 1 | -1): void {
  const matches = rows.map((r) => !!positionsOf(r));
  const current = rows.findIndex((r) => r.key === selected);
  const index = direction ? step(matches, current, direction) : pickMatch(matches, current);
  if (index >= 0 && rows[index].key !== selected) {
    select(rows[index].key);
  }
  render();
}

function onKey(e: KeyboardEvent): void {
  // The pointer stays where it was: its hover highlight would show a second row while the keyboard moves the selection.
  document.documentElement.classList.add('keyboard');
  const index = rows.findIndex((r) => r.key === selected);
  const row = rows[index];
  const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
  if (query !== undefined) {
    if (e.key === 'Escape') {
      query = undefined;
      render();
    } else if (e.key === 'Backspace') {
      query = query.length > 1 ? query.slice(0, -1) : undefined;
      if (query === undefined) {
        render();
      } else {
        searchMove();
      }
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      searchMove(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key.length === 1 && plain) {
      query += e.key;
      searchMove();
    } else if (e.key !== 'Shift') {
      // Any other key ends the search and does its own job (Enter opens, the arrows toggle...).
      query = undefined;
      render();
      if (e.key === 'Enter') {
        e.preventDefault();
        return;
      }
      onKey(e);
      return;
    }
    e.preventDefault();
    return;
  }
  const go = (to: number) => rows[to] && select(rows[Math.max(0, Math.min(rows.length - 1, to))].key);
  switch (e.key) {
    case 'ArrowDown':
      go(index + 1);
      break;
    case 'ArrowUp':
      go(index < 0 ? 0 : index - 1);
      break;
    case 'Home':
      go(0);
      break;
    case 'End':
      go(rows.length - 1);
      break;
    case 'ArrowRight':
      if (row?.expandable && !row.expanded) {
        post({ type: 'toggle', key: row.key });
      } else if (row?.expanded) {
        go(index + 1);
      }
      break;
    case 'ArrowLeft':
      if (row?.expanded) {
        post({ type: 'toggle', key: row.key });
      } else if (row) {
        // To the parent: the closest row above that is less deep.
        const parent = rows.slice(0, index).reverse().find((r) => r.depth < row.depth);
        if (parent) {
          select(parent.key);
        }
      }
      break;
    case 'Enter':
      if (row && isTable(row)) {
        post({ type: 'open', key: row.key });
      } else if (row?.expandable) {
        post({ type: 'toggle', key: row.key });
      }
      break;
    default:
      // Typing starts a search over the visible rows, like IntelliJ's speed search.
      if (e.key.length === 1 && e.key !== ' ' && plain) {
        query = e.key;
        searchMove();
        break;
      }
      return;
  }
  e.preventDefault();
}

// Not on the body: every change of its classes, even one that changes nothing, redraws the tree (the theme, see
// below), and a redraw stops the scroll that the mouse wheel has started.
window.addEventListener('mousemove', () => document.documentElement.classList.remove('keyboard'));

window.addEventListener('message', (event: MessageEvent<ToDatabaseView>) => {
  if (event.data.type === 'rows') {
    rows = event.data.rows;
    empty = event.data.empty;
    if (selected && !rows.some((r) => r.key === selected)) {
      selected = undefined;
    }
    render();
  }
});

new MutationObserver(() => render()).observe(document.body, { attributes: true, attributeFilter: ['class'] });

post({ type: 'ready' });
render();
