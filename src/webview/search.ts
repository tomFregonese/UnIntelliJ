/** Search Everywhere (runs in the webview): IntelliJ's popup, with its tabs, its field and the results. */
import { setLanguage, t, type Language } from '../i18n/i18n';
import { matchName, parseQuery } from '../search/matcher';
import type { FromSearchPage, SearchChrome, SearchRow, ToSearchPage } from '../search/searchProtocol';
import { h } from './results/dom';

setLanguage((document.body.dataset.lang as Language | undefined) ?? 'en');

declare function acquireVsCodeApi(): { postMessage(message: FromSearchPage): void };
const vscode = acquireVsCodeApi();
const post = (message: FromSearchPage): void => vscode.postMessage(message);
const icons = document.body.dataset.icons ?? '';

let rows: SearchRow[] = [];
let version = 0;
let active = -1;
let opened = false;
/** Text of the rows shown: another one starts again from the top. */
let shownFor: string | undefined;

const header = h('div', { className: 'header' });
/** Already in the page, to take the letters typed before this script runs. */
const input = document.querySelector<HTMLInputElement>('.query')!;
const progress = h('div', { className: 'progress' });
const list = h('div', { className: 'list', role: 'listbox' });
const footer = h('div', { className: 'footer' });
document.getElementById('app')!.append(header, h('div', { className: 'field' }, h('span', { className: 'icon icon-search' }), input), progress, list, footer);

function renderChrome(chrome: SearchChrome): void {
  input.placeholder = chrome.placeholder;
  const box = h('input', { type: 'checkbox', tabindex: '-1', onChange: () => post({ type: 'nonProject', include: box.checked }) });
  box.checked = chrome.includeNonProject;
  header.replaceChildren(
    h('div', { className: 'tabs', role: 'tablist' }, ...chrome.tabs.map((tab) => h('div', { className: `tab${tab.id === chrome.tab ? ' selected' : ''}`, role: 'tab', 'aria-selected': String(tab.id === chrome.tab), onClick: () => post({ type: 'tab', tab: tab.id }) }, tab.label))),
    h('label', { className: 'non-project' }, box, t('Include non-project items')),
    ...(chrome.find ? [h('button', { className: 'tool', tabindex: '-1', title: t('Open in Find Tool Window'), onClick: () => post({ type: 'find' }) }, h('span', { className: 'icon icon-search-view-icon' }))] : []),
  );
}

/** The characters of `text` that match what is typed: a piece of it as is, else IntelliJ's abbreviations. */
export function matched(typed: string, text: string): Set<number> {
  const name = parseQuery(typed).name;
  for (const piece of [typed.trim(), name]) {
    const at = piece ? text.toLowerCase().indexOf(piece.toLowerCase()) : -1;
    if (at >= 0) {
      return new Set(Array.from(piece, (_, i) => at + i));
    }
  }
  return new Set(name ? matchName(name, text)?.positions : []);
}

function highlighted(text: string): Node[] {
  const positions = matched(input.value, text);
  const nodes: Node[] = [];
  for (let start = 0, end = 1; start < text.length; start = end++) {
    while (end < text.length && positions.has(end) === positions.has(start)) {
      end++;
    }
    const piece = text.slice(start, end);
    nodes.push(positions.has(start) ? h('mark', {}, piece) : document.createTextNode(piece));
  }
  return nodes;
}

function rowElement(row: SearchRow, index: number): HTMLElement {
  if (row.separator) {
    return h('div', { className: 'section' }, row.label);
  }
  // Rows acting on the popup start with an icon of VS Code: `$(library) Include…`.
  const own = /^\$\(([\w-]+)(?:~\w+)?\) (.*)$/.exec(row.label);
  return h(
    'div',
    { className: `row${row.test ? ' test' : ''}${row.code ? ' code' : ''}${own ? ' own' : ''}`, role: 'option', 'data-index': index },
    row.icon ? h('img', { className: 'file-icon dark', src: `${icons}/${row.icon.dark}`, alt: '' }) : h('span', { className: 'file-icon' }, own && h('span', { className: `icon icon-${own[1]}` })),
    row.icon && h('img', { className: 'file-icon light', src: `${icons}/${row.icon.light}`, alt: '' }),
    h('span', { className: 'name' }, ...(own ? [own[2]] : highlighted(row.label))),
    row.description && h('span', { className: 'description' }, row.description),
    row.detail && h('span', { className: 'description' }, row.detail),
    row.toSide && h('button', { className: 'tool side', tabindex: '-1', title: `${t('Open to the Side')} (Shift+Enter)` }, h('span', { className: 'icon icon-split-horizontal' })),
  );
}

function select(index: number, scroll: boolean): void {
  list.querySelector('.selected')?.classList.remove('selected');
  active = index;
  const element = list.querySelector<HTMLElement>(`[data-index="${index}"]`);
  element?.classList.add('selected');
  if (scroll) {
    element?.scrollIntoView({ block: 'nearest' });
  }
  const row = rows[index];
  footer.replaceChildren(h('span', { className: 'path' }, row?.toSide ? (row.description ?? '') : ''), ...(row?.toSide ? [h('span', {}, `${t('Open to the Side')}  ⇧⏎`)] : []));
}

function move(to: number, step: 1 | -1): void {
  if (rows.some((row) => !row.separator)) {
    let index = (to + rows.length) % rows.length;
    while (rows[index].separator) {
      index = (index + step + rows.length) % rows.length;
    }
    select(index, true);
    post({ type: 'active', version, index });
    if (rows.slice(0, index).every((row) => row.separator)) {
      list.scrollTop = 0; // with the title of its section
    }
  }
}

function renderRows(): void {
  const { scrollTop } = list;
  const typed = input.value;
  const nothing = rows.length === 0 && typed.trim() !== '' && !progress.classList.contains('busy');
  list.replaceChildren(...(nothing ? [h('div', { className: 'empty' }, t('Nothing found'))] : rows.map(rowElement)));
  list.scrollTop = shownFor === typed ? scrollTop : 0;
  shownFor = typed;
  select(active, false);
}

/** `before`: the last search, or, if `typed`, the letters typed before this page had the focus. */
function open(before: string, typed: boolean): void {
  const since = input.value;
  opened = true;
  if (typed || since === '') {
    input.value = before + since;
  }
  if (!typed && since === '') {
    input.select();
  }
  if (since !== '') {
    post({ type: 'value', value: input.value });
  }
}

window.addEventListener('message', ({ data }: MessageEvent<ToSearchPage>) => {
  switch (data.type) {
    case 'open':
      renderChrome(data.chrome);
      open(data.value, data.typed);
      break;
    case 'chrome':
      renderChrome(data.chrome);
      break;
    case 'busy':
      progress.classList.toggle('busy', data.busy);
      if (!data.busy && rows.length === 0) {
        renderRows();
      }
      break;
    case 'rows':
      ({ rows, version, active } = data);
      renderRows();
      break;
  }
});

input.addEventListener('input', () => opened && post({ type: 'value', value: input.value }));

document.addEventListener('keydown', (event) => {
  const page = Math.max(1, Math.floor(list.clientHeight / 24) - 1);
  const actions: Record<string, () => void> = {
    ArrowDown: () => move(active + 1, 1),
    ArrowUp: () => move(active - 1, -1),
    PageDown: () => move(Math.min(rows.length - 1, active + page), -1),
    PageUp: () => move(Math.max(0, active - page), 1),
    Enter: () => post({ type: 'accept', version, index: active, toSide: event.shiftKey }),
    Tab: () => post({ type: 'cycle', delta: event.shiftKey ? -1 : 1 }),
    Escape: () => post({ type: 'close' }),
  };
  const action = event.isComposing || event.ctrlKey || event.metaKey || event.altKey ? undefined : actions[event.key];
  if (action) {
    event.preventDefault();
    event.stopPropagation();
    action();
  }
});

// The field keeps the focus, whatever is clicked.
document.addEventListener('mousedown', (event) => event.target !== input && event.preventDefault());
window.addEventListener('focus', () => input.focus());
list.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  const index = target.closest<HTMLElement>('.row')?.dataset.index;
  if (index !== undefined) {
    post({ type: 'accept', version, index: Number(index), toSide: event.shiftKey || target.closest('.side') !== null });
  }
});
// Only once it is drawn: the size it opens with is the one kept.
let resizes = 0;
new ResizeObserver(() => resizes++ > 0 && post({ type: 'size', width: window.innerWidth, height: window.innerHeight })).observe(document.documentElement);

input.focus();
post({ type: 'ready' });
