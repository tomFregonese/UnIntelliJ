/** Usages window (runs in the webview): IntelliJ's Show Usages popup, the code of each usage in the editor's colors. */
import { setLanguage, t, type Language } from '../i18n/i18n';
import type { Segment } from '../navigation/codeColorsLogic';
import type { FromUsagesPage, UsageRow, UsagesMessage } from '../navigation/usagesProtocol';
import type { PageMessage } from '../window/pageMessage';
import { h } from './results/dom';

setLanguage((document.body.dataset.lang as Language | undefined) ?? 'en');

declare function acquireVsCodeApi(): { postMessage(message: FromUsagesPage | PageMessage): void };
const vscode = acquireVsCodeApi();

let shown: UsagesMessage | undefined;
let active = 0;
let elements: HTMLElement[] = [];

const count = h('span', { className: 'dim' });
const input = h('input', { type: 'text', className: 'query', spellcheck: 'false', placeholder: t('Type to filter'), 'aria-label': t('Type to filter') });
const list = h('div', { className: 'list', role: 'listbox' });
const footer = h('div', { className: 'footer' });
document.getElementById('app')!.append(h('div', { className: 'field' }, h('span', { className: 'icon icon-search' }), input, count), list, footer);

/** The code, split where the usage starts and ends. */
function code({ segments, match }: UsageRow): HTMLElement {
  const [from, to] = match ?? [0, 0];
  const pieces: Node[] = [];
  const add = (segment: Segment, text: string, marked: boolean): void => {
    if (text) {
      const decoration = [segment.underline && 'underline', segment.strikethrough && 'line-through'].filter(Boolean).join(' ');
      const piece = h('span', { className: marked ? 'match' : '' }, text);
      Object.assign(piece.style, { color: segment.color ?? '', fontWeight: segment.bold ? 'bold' : '', fontStyle: segment.italic ? 'italic' : '', textDecoration: decoration });
      pieces.push(piece);
    }
  };
  let offset = 0;
  for (const segment of segments) {
    const { text } = segment;
    const [start, end] = [from, to].map((cut) => Math.max(0, Math.min(text.length, cut - offset)));
    add(segment, text.slice(0, start), false);
    add(segment, text.slice(start, end), true);
    add(segment, text.slice(end), false);
    offset += text.length;
  }
  return h('span', { className: 'code' }, ...pieces);
}

function rowElement(row: UsageRow, index: number): HTMLElement {
  return h(
    'div',
    { className: `row${row.test ? ' test' : ''}${row.file ? '' : ' more'}`, role: 'option', 'data-index': index },
    row.icon ? h('img', { className: 'file-icon', src: row.icon, alt: '' }) : h('span', { className: 'file-icon' }),
    code(row),
    h('span', { className: 'location' }, `${row.file} `, h('span', { className: 'line' }, row.line)),
    row.file && h('button', { className: 'tool side', tabindex: '-1', title: `${t('Open to the Side')} (Shift+Enter)` }, h('span', { className: 'icon icon-split-horizontal' })),
  );
}

const visible = (): HTMLElement[] => elements.filter((e) => !e.hidden);

function select(index: number, scroll: boolean): void {
  elements[active]?.classList.remove('selected');
  active = index;
  const element = elements[index];
  element?.classList.add('selected');
  if (scroll) {
    element?.scrollIntoView({ block: 'nearest' });
  }
  const row = shown?.rows[index];
  footer.replaceChildren(h('span', { className: 'path' }, row?.file ? `${row.path}:${row.line}` : ''), ...(row?.file ? [h('span', {}, `${t('Open to the Side')}  ⇧⏎`)] : []));
}

/** Keeps the rows whose code or file name contains the text. */
function filter(): void {
  const text = input.value.trim().toLowerCase();
  shown!.rows.forEach((row, i) => {
    elements[i].hidden = !`${row.segments.map((s) => s.text).join('')} ${row.file}`.toLowerCase().includes(text);
  });
  list.querySelector('.empty')?.remove();
  const rows = visible();
  if (rows.length === 0) {
    list.append(h('div', { className: 'empty' }, shown!.empty));
  }
  if (elements[active]?.hidden !== false) {
    select(rows.length ? elements.indexOf(rows[0]) : -1, true);
  }
}

function move(to: (at: number, last: number) => number): void {
  const rows = visible();
  if (rows.length > 0) {
    const at = rows.indexOf(elements[active]);
    select(elements.indexOf(rows[to(at, rows.length - 1)]), true);
  }
}

function open(index: number, toSide: boolean): void {
  if (shown && index >= 0) {
    vscode.postMessage({ type: 'open', id: shown.id, index, toSide });
  }
}

window.addEventListener('message', ({ data }: MessageEvent<UsagesMessage>) => {
  shown = data;
  count.textContent = [data.count, data.scope].filter(Boolean).join(' ');
  elements = data.rows.map(rowElement);
  list.replaceChildren(...elements);
  active = data.selected;
  filter();
  select(active, true);
});

input.addEventListener('input', () => shown && filter());

document.addEventListener('keydown', (event) => {
  const page = Math.max(1, Math.floor(list.clientHeight / 24) - 1);
  const actions: Record<string, () => void> = {
    ArrowDown: () => move((at, last) => (at === last ? 0 : at + 1)),
    ArrowUp: () => move((at, last) => (at <= 0 ? last : at - 1)),
    PageDown: () => move((at, last) => Math.min(last, at + page)),
    PageUp: () => move((at) => Math.max(0, at - page)),
    Enter: () => open(active, event.shiftKey),
    Escape: () => vscode.postMessage({ type: 'close' }),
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
    open(Number(index), event.shiftKey || target.closest('.side') !== null);
  }
});
// Only once it is drawn: the size it opens with is the one kept.
let resizes = 0;
new ResizeObserver(() => resizes++ > 0 && vscode.postMessage({ type: 'size', width: window.innerWidth, height: window.innerHeight })).observe(document.documentElement);

input.focus();
vscode.postMessage({ type: 'ready', theme: document.body.dataset.vscodeThemeId });
