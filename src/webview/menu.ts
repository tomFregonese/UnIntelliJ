/** Popup menus (runs in the webview): IntelliJ's, with a field that searches, groups to fold and submenus. */
import { setLanguage, t, type Language } from '../i18n/i18n';
import { bestLabel, findWords, type FromMenuPage, type MenuRow, type RowGroup, type ToMenuPage } from '../menu/menuProtocol';
import type { PageMessage } from '../window/pageMessage';
import { h } from './results/dom';

setLanguage((document.body.dataset.lang as Language | undefined) ?? 'en');

declare function acquireVsCodeApi(): { postMessage(message: FromMenuPage | PageMessage): void };
const vscode = acquireVsCodeApi();

/** A row, or the title of a group (without `row`). */
interface Line {
  element: HTMLElement;
  row?: MenuRow;
  /** Rank of the row in its menu. */
  index: number;
  label?: HTMLElement;
  buttons: { element: HTMLElement; index: number }[];
  /** The button of the row's own menu. */
  more?: HTMLElement;
  group: Group;
}

interface Group {
  element: HTMLElement;
  title?: Line;
  /** Of the title, without its count. */
  name?: string;
  rows: Line[];
  folded: boolean;
}

/** The menu or its submenu: a list of lines, one of them selected. */
class List {
  readonly element = h('div', { role: 'listbox' });
  private groups: Group[] = [];
  selected: Line | undefined;
  /** Of the selected line: what Enter presses, once the arrows went to it. */
  button: Line['buttons'][number] | undefined;

  constructor(className: string) {
    this.element.className = className;
  }

  fill(groups: readonly RowGroup[]): void {
    let index = 0;
    this.selected = undefined;
    // Rows with a detail and fewer buttons than others leave their place empty: the details stay aligned.
    const buttons = Math.max(0, ...groups.flatMap(({ rows }) => rows.map((row) => row.buttons?.length ?? 0)));
    this.groups = groups.map(({ label, fixed, count, folded = false, rows }) => {
      const group: Group = { element: h('div', { className: 'group', role: 'group' }), name: label, rows: [], folded };
      const caption = label && fixed && h('div', { className: 'caption' }, label);
      if (label && !fixed) {
        const element = h('div', { className: 'line title', role: 'option' }, h('span', { className: 'icon' }), h('span', { className: 'label' }, label), h('span', { className: 'count' }, count?.toString()));
        group.title = { element, index: -1, buttons: [], group };
      }
      group.rows = rows.map((row) => {
        const text = h('span', { className: 'label' }, row.label);
        const badges = (row.badges ?? []).map((badge) => {
          const element = h('span', { className: 'badge' }, badge.text);
          element.style.color = `var(--vscode-${badge.color.replace(/\./g, '-')})`;
          return element;
        });
        const button = (icon: string, label: string) => h('span', { className: `icon icon-${icon} button`, role: 'button', title: label, 'aria-label': label });
        const pressed = (row.buttons ?? []).map(({ icon, label }) => button(icon, label));
        const more = row.hasMore ? button('kebab-vertical', t('More Actions')) : undefined;
        const aligned = row.detail !== undefined;
        const element = h(
          'div',
          { className: `line${row.inert ? ' inert' : ''}${aligned ? ' aligned' : ''}`, role: 'option', title: row.tooltip ?? row.label },
          row.avatar
            ? h('span', { className: `avatar avatar-${row.avatar.color}`, 'aria-hidden': 'true' }, row.avatar.text)
            : row.image
              ? h('span', { className: `image image-${row.image}`, 'aria-hidden': 'true' })
              : h('span', { className: `icon${row.icon ? ` icon-${row.icon}` : ''}` }),
          text,
          ...badges,
          h('span', { className: 'detail' }, row.detail),
          ...Array.from({ length: aligned ? buttons - pressed.length : 0 }, () => h('span', { className: 'icon' })),
          ...pressed,
          more,
          row.hasSubmenu && h('span', { className: 'icon icon-chevron-right arrow' }),
        );
        return { element, row, index: index++, label: text, buttons: pressed.map((element, index) => ({ element, index })), more, group };
      });
      group.element.append(...(caption ? [caption] : []), ...(group.title ? [group.title.element] : []), ...group.rows.map((line) => line.element));
      return group;
    });
    this.element.replaceChildren(...this.groups.map((group) => group.element));
    this.filter('');
    const start = this.start();
    if (start) {
      this.select(start);
    }
  }

  private start(): Line | undefined {
    return this.lines().find((line) => line.row?.selected);
  }

  /** New rows for the same search: the selection stays at its place in the list, unless they tell where it goes. */
  update(groups: readonly RowGroup[], query: string): void {
    const at = this.selected ? this.lines().indexOf(this.selected) : 0;
    this.fill(groups);
    this.filter(query);
    const lines = this.lines();
    this.select(this.start() ?? lines[Math.min(at, lines.length - 1)]);
  }

  /** Shows the rows that have the words; folded groups open while there are some. */
  filter(query: string): void {
    const searching = query.trim() !== '';
    for (const group of this.groups) {
      const open = searching || !group.folded;
      let found = false;
      let last: Line | undefined;
      for (const line of group.rows) {
        const { element, row, label } = line;
        const detail = row!.detail ?? row!.foundDetail;
        const inLabel = findWords(query, row!.label);
        const shown = !(searching && row!.repeated) && (inLabel !== undefined || findWords(query, `${row!.label} ${detail ?? ''}`) !== undefined);
        element.hidden = !open || !shown;
        found ||= shown;
        element.querySelector('.detail')!.textContent = (searching ? detail : row!.detail) ?? '';
        if (shown) {
          element.classList.toggle('separated', last !== undefined && last.row!.section !== row!.section);
          last = line;
        }
        if (searching ? shown : label!.childElementCount > 0) {
          mark(label!, row!.label, inLabel ?? []);
        }
      }
      group.element.hidden = !found;
      group.title?.element.setAttribute('aria-expanded', String(open));
      group.title?.element.firstElementChild!.setAttribute('class', `icon icon-chevron-${open ? 'down' : 'right'}`);
    }
    const lines = this.lines();
    if (searching) {
      const rows = lines.filter((line) => line.row);
      this.select(rows[bestLabel(query, rows.map((line) => line.row!.label))]);
    } else if (!this.selected || !lines.includes(this.selected)) {
      this.select(lines[0]);
    }
  }

  /** The lines that show. */
  lines(): Line[] {
    return this.groups.filter((group) => !group.element.hidden).flatMap((group) => [...(group.title ? [group.title] : []), ...group.rows.filter((line) => !line.element.hidden)]);
  }

  lineOf(target: EventTarget | null): Line | undefined {
    const element = (target as Element | null)?.closest('.line');
    return element ? this.lines().find((line) => line.element === element) : undefined;
  }

  select(line: Line | undefined): void {
    this.selectButton(undefined);
    this.selected?.element.classList.remove('selected');
    this.selected?.element.removeAttribute('aria-selected');
    this.selected = line;
    line?.element.classList.add('selected');
    line?.element.setAttribute('aria-selected', 'true');
    line?.element.scrollIntoView({ block: 'nearest' });
  }

  selectButton(button: List['button']): void {
    this.button?.element.classList.remove('current');
    this.button = button;
    button?.element.classList.add('current');
  }

  /** To the next button of the selected line, or back to the line itself. False when there is none that way: the last one stays, except before a menu. */
  moveButton(step: 1 | -1): boolean {
    const buttons = this.selected?.buttons ?? [];
    const at = (this.button ? buttons.indexOf(this.button) : -1) + step;
    if (at < -1 || buttons.length === 0 || (at === buttons.length && this.selected!.more)) {
      return false;
    }
    this.selectButton(at < 0 ? undefined : buttons[Math.min(at, buttons.length - 1)]);
    return true;
  }

  move(to: (at: number, last: number) => number): void {
    const lines = this.lines();
    if (lines.length > 0) {
      this.select(lines[to(this.selected ? lines.indexOf(this.selected) : -1, lines.length - 1)]);
    }
  }

  fold(group: Group, folded: boolean): void {
    group.folded = folded;
    this.select(group.title);
    this.filter('');
    vscode.postMessage({ type: 'fold', label: group.name!, folded });
  }
}

function mark(label: HTMLElement, text: string, ranges: readonly [number, number][]): void {
  const pieces: (string | Node)[] = [];
  let from = 0;
  for (const [start, end] of ranges) {
    pieces.push(text.slice(from, start), h('span', { className: 'match' }, text.slice(start, end)));
    from = end;
  }
  label.replaceChildren(...pieces, text.slice(from));
}

const input = h('input', { type: 'text', className: 'query', spellcheck: 'false' });
const main = new List('list');
const sub = new List('submenu');
const empty = h('div', { className: 'empty' }, t('Nothing found'));
sub.element.hidden = true;
empty.hidden = true;
document.getElementById('app')!.append(h('div', { className: 'field' }, h('span', { className: 'icon icon-search' }), input), main.element, empty, sub.element);

/** The row whose submenu is open or asked for, and where the mouse asked for it. */
let parent: { line: Line; x?: number; y?: number } | undefined;

function closeSubmenu(): void {
  parent?.line.element.classList.remove('open');
  parent = undefined;
  sub.element.hidden = true;
}

function openSubmenu(line: Line, x?: number, y?: number): void {
  closeSubmenu();
  main.select(line);
  parent = { line, x, y };
  line.element.classList.add('open');
  vscode.postMessage({ type: 'submenu', row: line.index });
}

/** Beside the pointer, or over the right part of the row: the page cannot draw outside its window. */
function showSubmenu(groups: readonly RowGroup[]): void {
  const { line, x, y } = parent!;
  const { element } = sub;
  sub.fill(groups);
  element.hidden = false;
  const row = line.element.getBoundingClientRect();
  const margin = 6;
  element.style.left = `${Math.max(margin, Math.min(x ?? window.innerWidth, window.innerWidth - element.offsetWidth - margin))}px`;
  element.style.top = `${Math.max(margin, Math.min(y ?? row.top, window.innerHeight - element.offsetHeight - margin))}px`;
}

function search(): void {
  closeSubmenu();
  main.filter(input.value);
  showEmpty();
}

function showEmpty(): void {
  empty.hidden = main.lines().length > 0;
  main.element.hidden = !empty.hidden;
}

/** Something was chosen that may change the menu: until the answer, the rows may be gone. */
let updating = false;

function press(line: Line, button: number): void {
  if (updating) {
    return;
  }
  updating = true;
  vscode.postMessage({ type: 'button', row: line.index, button });
}

/** The key presses a button of the selected row: only where it has no text to act on. */
function pressWithKey(key: string, repeated: boolean): boolean {
  const { selected } = main;
  const button = selected?.row?.buttons?.findIndex((b) => b.key === key) ?? -1;
  const more = selected?.row?.keys?.includes(key);
  if ((button < 0 && !more) || current() === sub || input.selectionStart !== input.value.length) {
    return false;
  }
  if (more && !repeated && !updating) {
    updating = true;
    vscode.postMessage({ type: 'key', row: selected!.index, key });
  } else if (!more && !repeated) {
    press(selected!, button);
  }
  return true;
}

const current = (): List => (sub.element.hidden ? main : sub);

function activate(list: List, line: Line | undefined, x?: number, y?: number): void {
  if (!line || updating) {
    return;
  }
  if (!line.row) {
    if (input.value.trim() === '') {
      list.fold(line.group, !line.group.folded);
    }
  } else if (line.row.hasSubmenu) {
    openSubmenu(line, x, y);
  } else if (!line.row.inert) {
    if (list === sub) {
      updating = true;
      vscode.postMessage({ type: 'run', row: parent!.line.index, sub: line.index });
    } else {
      vscode.postMessage({ type: 'run', row: line.index });
    }
  }
}

window.addEventListener('message', ({ data }: MessageEvent<ToMenuPage>) => {
  if (data.type === 'menu') {
    updating = false;
    input.placeholder = data.placeholder;
    input.setAttribute('aria-label', data.placeholder);
    main.fill(data.groups);
    search(); // what was typed while the page waited for the menu
  } else if (data.type === 'update') {
    updating = false;
    closeSubmenu();
    main.update(data.groups, input.value);
    showEmpty();
  } else if (data.row === parent?.line.index) {
    showSubmenu(data.groups);
  }
});

input.addEventListener('input', search);

/** Right opens what is selected or goes to its buttons, Left does the reverse: only where the arrows have no text to move in. */
function openWithArrow(): boolean {
  const { selected } = main;
  if (current() === sub || input.selectionStart !== input.value.length || !selected) {
    return false;
  }
  if (selected.row?.hasSubmenu) {
    openSubmenu(selected);
    return true;
  }
  if (main.moveButton(1)) {
    return true;
  }
  if (selected.row?.hasMore) {
    openSubmenu(selected);
    return true;
  }
  if (!selected.row && selected.group.folded && input.value === '') {
    main.fold(selected.group, false);
    return true;
  }
  return false;
}

function closeWithArrow(): boolean {
  if (current() === sub) {
    closeSubmenu();
    return true;
  }
  if (main.moveButton(-1)) {
    return true;
  }
  const group = main.selected?.group;
  if (input.value !== '' || !group?.title || group.folded) {
    return false;
  }
  main.fold(group, true);
  return true;
}

document.addEventListener('keydown', (event) => {
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) {
    return;
  }
  const page = Math.max(1, Math.floor(main.element.clientHeight / 24) - 1);
  const move = (to: (at: number, last: number) => number) => () => {
    // A submenu asked for and not there yet is not the one of the row that the arrows go to.
    if (sub.element.hidden) {
      closeSubmenu();
    }
    current().move(to);
  };
  const actions: Record<string, () => boolean | void> = {
    ArrowDown: move((at, last) => (at === last ? 0 : at + 1)),
    ArrowUp: move((at, last) => (at <= 0 ? last : at - 1)),
    PageDown: move((at, last) => Math.min(last, at + page)),
    PageUp: move((at) => Math.max(0, at - page)),
    ArrowRight: openWithArrow,
    ArrowLeft: closeWithArrow,
    Enter: () => {
      if (current() === main && main.button) {
        press(main.selected!, main.button.index);
      } else {
        activate(current(), current().selected);
      }
    },
    Escape: () => (current() === sub ? closeSubmenu() : vscode.postMessage({ type: 'close' })),
  };
  const action = actions[event.key] ?? (() => pressWithKey(event.key, event.repeat));
  // `false`: the key keeps its meaning in the field.
  if (action() !== false) {
    event.preventDefault();
    event.stopPropagation();
  }
});

// The field keeps the focus, whatever is clicked.
document.addEventListener('mousedown', (event) => event.target !== input && event.preventDefault());
window.addEventListener('focus', () => input.focus());

document.addEventListener('click', (event) => {
  const { target, clientX } = event;
  if (sub.element.contains(target as Node)) {
    activate(sub, sub.lineOf(target));
    return;
  }
  const line = main.lineOf(target);
  const wasOpen = parent?.line === line;
  closeSubmenu();
  const button = line?.buttons.find(({ element }) => element === target);
  if (line && button) {
    main.select(line);
    press(line, button.index);
  } else if (line?.more && line.more === target) {
    if (!wasOpen) {
      openSubmenu(line, clientX + 12);
    }
  } else if (line && !wasOpen) {
    main.select(line);
    activate(main, line, line.row?.hasSubmenu ? clientX + 12 : undefined);
  }
});
document.addEventListener('contextmenu', (event) => {
  const line = main.lineOf(event.target);
  if ((line?.row?.hasSubmenu || line?.row?.hasMore) && !updating) {
    openSubmenu(line, event.clientX, event.clientY);
  }
});
// Like in any menu, the submenu follows the pointer.
sub.element.addEventListener('mousemove', (event) => {
  const line = sub.lineOf(event.target);
  if (line && line !== sub.selected) {
    sub.select(line);
  }
});

// Only once it is drawn: the size it opens with is the one kept.
let resizes = 0;
new ResizeObserver(() => resizes++ > 0 && vscode.postMessage({ type: 'size', width: window.innerWidth, height: window.innerHeight })).observe(document.documentElement);

input.focus();
vscode.postMessage({ type: 'ready', height: window.outerHeight });
