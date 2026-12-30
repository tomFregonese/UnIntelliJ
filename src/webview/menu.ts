/** Popup menus (runs in the webview): IntelliJ's, with a field that searches, groups to fold, submenus, and trees with check boxes. */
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
  /** The row that this one is below, in a tree. */
  parent?: Line;
  /** Of a row with rows below it. */
  tree?: Tree;
  /** Has the words searched for, or a row below it has. */
  found?: boolean;
  matches?: boolean;
}

interface Tree {
  open: boolean;
  /** Opened during this search: all its rows show, not only those with the words. */
  whole: boolean;
  /** `loading` until the rows are there, `failed` when they cannot be: opening it again asks again. */
  state?: 'loading' | 'loaded' | 'failed';
  /** In place of the rows: that they are loading, or why there are none. */
  note?: Line;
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
  private query = '';
  /** Buttons of the row that has the most of them. */
  private places = 0;
  /** Keeps the place of the arrow on every row. */
  private isTree = false;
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
    this.places = Math.max(0, ...groups.flatMap(({ rows }) => rows.map((row) => row.buttons?.length ?? 0)));
    this.isTree = groups.some(({ rows }) => rows.some((row) => row.hasChildren));
    this.groups = groups.map(({ label, fixed, count, folded = false, rows }) => {
      const group: Group = { element: h('div', { className: 'group', role: 'group' }), name: label, rows: [], folded };
      const caption = label && fixed && h('div', { className: 'caption' }, label);
      if (label && !fixed) {
        const element = h('div', { className: 'line title', role: 'option' }, h('span', { className: 'icon' }), h('span', { className: 'label' }, label), h('span', { className: 'count' }, count?.toString()));
        group.title = { element, index: -1, buttons: [], group };
      }
      group.rows = rows.map((row) => this.line(row, index++, group));
      group.element.append(...(caption ? [caption] : []), ...(group.title ? [group.title.element] : []), ...group.rows.map((line) => line.element));
      return group;
    });
    this.element.replaceChildren(...this.groups.map((group) => group.element));
    this.filter('');
    const start = this.start();
    if (start) {
      this.select(start);
    }
    this.groups.flatMap(({ rows }) => rows).forEach((line) => line.row!.open && this.open(line));
  }

  private line(row: MenuRow, index: number, group: Group, parent?: Line): Line {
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
      { className: `line${row.inert && !row.hasChildren ? ' inert' : ''}${aligned ? ' aligned' : ''}`, role: 'option', title: row.tooltip ?? row.label, 'aria-checked': row.checked === undefined ? undefined : String(row.checked) },
      this.isTree && h('span', { className: `icon${row.hasChildren ? ' icon-chevron-right twist' : ''}` }),
      row.checked !== undefined && h('input', { type: 'checkbox', tabindex: '-1', 'aria-hidden': 'true', checked: row.checked }),
      row.avatar
        ? h('span', { className: `avatar avatar-${row.avatar.color}`, 'aria-hidden': 'true' }, row.avatar.text)
        : row.image
          ? h('span', { className: `image image-${row.image}`, 'aria-hidden': 'true' })
          : h('span', { className: `icon${row.icon ? ` icon-${row.icon}` : ''}` }),
      text,
      ...badges,
      h('span', { className: 'detail' }, row.detail),
      ...Array.from({ length: aligned ? this.places - pressed.length : 0 }, () => h('span', { className: 'icon' })),
      ...pressed,
      more,
      row.hasSubmenu && h('span', { className: 'icon icon-chevron-right arrow' }),
    );
    let level = 0;
    for (let above = parent; above; above = above.parent) {
      level++;
    }
    if (level > 0) {
      element.style.paddingLeft = `${8 + level * 20}px`;
    }
    return {
      element,
      row,
      index,
      label: text,
      buttons: pressed.map((element, index) => ({ element, index })),
      more,
      group,
      parent,
      tree: row.hasChildren ? { open: false, whole: false } : undefined,
    };
  }

  /** Rows below a row, or the note in their place, right after it. */
  private insert(parent: Line, lines: readonly Line[]): void {
    const { rows } = parent.group;
    rows.splice(rows.indexOf(parent) + 1, 0, ...lines);
    parent.element.after(...lines.map((line) => line.element));
  }

  /** Its rows show below the row. */
  isOpen(line: Line): boolean {
    return this.query === '' ? line.tree!.open : line.tree!.whole;
  }

  open(line: Line): void {
    const tree = line.tree!;
    tree[this.query === '' ? 'open' : 'whole'] = true;
    if (tree.state !== 'loading' && tree.state !== 'loaded') {
      tree.state = 'loading';
      this.setNote(line, { label: t('Loading…'), inert: true });
      vscode.postMessage({ type: 'children', row: line.index });
    }
    this.refresh();
  }

  close(line: Line): void {
    line.tree![this.query === '' ? 'open' : 'whole'] = false;
    this.refresh();
  }

  private setNote(line: Line, row?: MenuRow): void {
    const tree = line.tree!;
    const old = tree.note;
    if (old) {
      line.group.rows.splice(line.group.rows.indexOf(old), 1);
      old.element.remove();
    }
    tree.note = row && this.line(row, -1, line.group, line);
    if (tree.note) {
      this.insert(line, [tree.note]);
    }
    if (old && old === this.selected) {
      this.select(line);
    }
  }

  addChildren(row: number, first: number, rows: readonly MenuRow[], error?: string): void {
    const parent = this.groups.flatMap((group) => group.rows).find((line) => line.index === row);
    if (!parent?.tree) {
      return;
    }
    parent.tree.state = error === undefined ? 'loaded' : 'failed';
    this.setNote(parent, error !== undefined ? { label: error, image: 'warning', inert: true } : rows.length === 0 ? { label: t('Nothing found'), inert: true } : undefined);
    const lines = rows.map((child, i) => this.line(child, first + i, parent.group, parent));
    this.insert(parent, lines);
    this.refresh();
    // From the row above, where the user has not moved since: down to the one to start from.
    const start = lines.find((line) => line.row!.selected);
    if (start && this.selected === parent && this.query === '') {
      this.select(start);
    } else if (!this.selected) {
      this.selectBest();
    }
    lines.forEach((line) => line.row!.open && this.open(line));
  }

  setChecked(rows: readonly number[]): void {
    for (const { element, row, index } of this.groups.flatMap((group) => group.rows)) {
      if (row!.checked !== undefined) {
        row!.checked = rows.includes(index);
        element.querySelector('input')!.checked = row!.checked;
        element.setAttribute('aria-checked', String(row!.checked));
      }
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
    this.query = query.trim();
    for (const { tree } of this.groups.flatMap((group) => group.rows)) {
      if (tree) {
        tree.whole = false;
      }
    }
    this.refresh();
    if (this.query !== '') {
      this.selectBest();
    }
  }

  private selectBest(): void {
    const rows = this.lines().filter((line) => line.matches);
    this.select(rows[bestLabel(this.query, rows.map((line) => line.row!.label))]);
  }

  /** Shows what the search and the open rows let show. */
  private refresh(): void {
    const { query } = this;
    const searching = query !== '';
    for (const group of this.groups) {
      const open = searching || !group.folded;
      let last: Line | undefined;
      for (const line of group.rows) {
        const { element, row, label, parent } = line;
        const isNote = parent?.tree!.note === line;
        const detail = row!.detail ?? row!.foundDetail;
        const inLabel = isNote && searching ? undefined : findWords(query, row!.label);
        line.matches = !(searching && row!.repeated) && (inLabel !== undefined || (!isNote && findWords(query, `${row!.label} ${detail ?? ''}`) !== undefined));
        line.found = line.matches;
        for (let above = parent; line.matches && above && !above.found; above = above.parent) {
          above.found = true;
        }
        element.querySelector('.detail')!.textContent = (searching ? detail : row!.detail) ?? '';
        if (line.matches) {
          element.classList.toggle('separated', last !== undefined && last.row!.section !== row!.section);
          last = line;
        }
        if (searching || label!.childElementCount > 0) {
          mark(label!, row!.label, inLabel ?? []);
        }
      }
      for (const { element, parent, found } of group.rows) {
        element.hidden = !open || !(parent && !(searching && found) ? !parent.element.hidden && this.isOpen(parent) : found);
      }
      for (const line of group.rows.filter(({ tree }) => tree)) {
        const isOpen = this.isOpen(line) || (searching && group.rows.some(({ parent, found }) => parent === line && found));
        line.element.setAttribute('aria-expanded', String(isOpen));
        line.element.querySelector('.twist')!.className = `icon icon-chevron-${isOpen ? 'down' : 'right'} twist`;
      }
      group.element.hidden = !group.rows.some((line) => line.found);
      group.title?.element.setAttribute('aria-expanded', String(open));
      group.title?.element.firstElementChild!.setAttribute('class', `icon icon-chevron-${open ? 'down' : 'right'}`);
    }
    const lines = this.lines();
    if (this.selected && !lines.includes(this.selected)) {
      let above = this.selected.parent;
      while (above && !lines.includes(above)) {
        above = above.parent;
      }
      this.select(above);
    }
    if (!this.selected && !searching) {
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

function toggle(line: Line): void {
  if (main.isOpen(line)) {
    main.close(line);
  } else {
    main.open(line);
  }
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
  } else if (line.row.checked !== undefined) {
    vscode.postMessage({ type: 'check', row: line.index });
  } else if (line.row.inert && line.tree) {
    toggle(line);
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
  } else if (data.type === 'children') {
    main.addChildren(data.row, data.first, data.rows, data.error);
    showEmpty();
  } else if (data.type === 'checked') {
    main.setChecked(data.rows);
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
  if (selected.tree && !main.isOpen(selected)) {
    main.open(selected);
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
  const { selected } = main;
  if (selected?.tree && main.isOpen(selected)) {
    main.close(selected);
    return true;
  }
  if (input.value === '' && selected?.parent) {
    main.select(selected.parent);
    return true;
  }
  const group = selected?.group;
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
    // In a search, it separates two words.
    ' ': () => {
      if (input.value !== '' || current() === sub || main.selected?.row?.checked === undefined) {
        return false;
      }
      activate(main, main.selected);
      return true;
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
  } else if (line?.tree && (target as Element).classList.contains('twist')) {
    main.select(line);
    toggle(line);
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
