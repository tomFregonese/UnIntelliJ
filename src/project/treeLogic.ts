/**
 * The Project view's tree, without the DOM: the visible rows, selection, keyboard navigation, the window of
 * rows drawn and the Git colors of folders. Pure, so it is tested without a browser.
 */
import type { GitStatus, ProjectNode } from './projectProtocol';

export interface Row {
  node: ProjectNode;
  depth: number;
  open: boolean;
  parent?: string;
}

/** The rows shown, depth first: a folder's children follow it when it is open and its children are loaded. */
export function flatten(roots: readonly ProjectNode[], children: Readonly<Record<string, readonly ProjectNode[]>>, open: ReadonlySet<string>): Row[] {
  const rows: Row[] = [];
  const visit = (nodes: readonly ProjectNode[], depth: number, parent?: string) => {
    for (const node of nodes) {
      const isOpen = node.dir && open.has(node.id);
      rows.push({ node, depth, open: isOpen, parent });
      if (isOpen) {
        visit(children[node.id] ?? [], depth + 1, node.id);
      }
    }
  };
  visit(roots, 0);
  return rows;
}

export interface TreeState {
  selected: string[];
  /** Where Shift+click or Shift+arrow starts. */
  anchor?: string;
  /** The row with the keyboard focus. */
  focus?: string;
}

export interface Modifiers {
  shift: boolean;
  /** Ctrl, or Cmd on a Mac. */
  mod: boolean;
}

const indexOf = (rows: readonly Row[], id: string | undefined): number => (id === undefined ? -1 : rows.findIndex((r) => r.node.id === id));

/** The selection after a click: the row alone, toggled with Ctrl/Cmd, or the range from the anchor with Shift. */
export function click(rows: readonly Row[], state: TreeState, id: string, mods: Modifiers): TreeState {
  if (mods.shift && state.anchor !== undefined && indexOf(rows, state.anchor) >= 0) {
    return range(rows, state.anchor, id);
  }
  if (mods.mod) {
    const selected = state.selected.includes(id) ? state.selected.filter((s) => s !== id) : [...state.selected, id];
    return { selected, anchor: id, focus: id };
  }
  return { selected: [id], anchor: id, focus: id };
}

function range(rows: readonly Row[], anchor: string, to: string): TreeState {
  const a = indexOf(rows, anchor);
  const b = indexOf(rows, to);
  const [from, end] = a <= b ? [a, b] : [b, a];
  return { selected: rows.slice(from, end + 1).map((r) => r.node.id), anchor, focus: to };
}

export interface Outcome {
  state: TreeState;
  /** Open or close a folder. */
  expand?: { id: string; open: boolean };
  /** Open a file in the editor. */
  open?: string;
}

/** What a key does, undefined when it is not the tree's. `page` is the number of rows in a screen. */
export function onKey(rows: readonly Row[], state: TreeState, key: string, mods: Modifiers, page: number): Outcome | undefined {
  if (rows.length === 0) {
    return undefined;
  }
  const at = indexOf(rows, state.focus);
  const row = at >= 0 ? rows[at] : undefined;
  const moveTo = (index: number): Outcome => {
    const target = rows[Math.max(0, Math.min(rows.length - 1, index))].node.id;
    return { state: mods.shift ? range(rows, state.anchor ?? state.focus ?? target, target) : { selected: [target], anchor: target, focus: target } };
  };
  switch (key) {
    case 'ArrowDown':
      return moveTo(at + 1);
    case 'ArrowUp':
      return moveTo(at < 0 ? 0 : at - 1);
    case 'PageDown':
      return moveTo(at + page);
    case 'PageUp':
      return moveTo(at - page);
    case 'Home':
      return moveTo(0);
    case 'End':
      return moveTo(rows.length - 1);
    case 'ArrowRight':
      if (!row?.node.dir) {
        return undefined;
      }
      return row.open ? (rows[at + 1]?.parent === row.node.id ? moveTo(at + 1) : { state }) : { state, expand: { id: row.node.id, open: true } };
    case 'ArrowLeft':
      if (!row) {
        return undefined;
      }
      if (row.open) {
        return { state, expand: { id: row.node.id, open: false } };
      }
      return row.parent === undefined ? { state } : moveTo(indexOf(rows, row.parent));
    case 'Enter':
      if (!row) {
        return undefined;
      }
      return row.node.dir ? { state, expand: { id: row.node.id, open: !row.open } } : { state, open: row.node.id };
    case 'a':
    case 'A':
      return mods.mod ? { state: { selected: rows.map((r) => r.node.id), anchor: rows[0].node.id, focus: state.focus ?? rows[0].node.id } } : undefined;
    default:
      return undefined;
  }
}

/** The index of the next row (after `from`, wrapping) whose name starts with what was typed, -1 when none does. */
export function typeAhead(rows: readonly Row[], from: number, typed: string): number {
  const wanted = typed.toLowerCase();
  if (!wanted) {
    return -1;
  }
  for (let step = 0; step < rows.length; step++) {
    // A single letter typed again moves on to the next match; a longer text may stay on the current row.
    const index = (from + (wanted.length === 1 ? 1 : 0) + step + rows.length) % rows.length;
    if (rows[index].node.name.toLowerCase().startsWith(wanted)) {
      return index;
    }
  }
  return -1;
}

/** The rows to draw (`[first, end)`), with a margin, for a list of fixed row height scrolled by `scrollTop`. */
export function visibleRange(scrollTop: number, height: number, rowHeight: number, count: number, overscan = 8): [number, number] {
  const first = Math.max(0, Math.floor(scrollTop / rowHeight) - overscan);
  const end = Math.min(count, Math.ceil((scrollTop + height) / rowHeight) + overscan);
  return [first, Math.max(first, end)];
}

/** After a row was selected by key or reveal: the scroll position that shows it. */
export function scrollToShow(scrollTop: number, height: number, rowHeight: number, index: number): number {
  const top = index * rowHeight;
  if (top < scrollTop) {
    return top;
  }
  return top + rowHeight > scrollTop + height ? top + rowHeight - height : scrollTop;
}

/** The scroll position that puts a row in the middle of the list. */
export function scrollToCenter(height: number, rowHeight: number, index: number): number {
  return Math.max(0, index * rowHeight - (height - rowHeight) / 2);
}

// --- Git colors ------------------------------------------------------------------------------------

/** A folder takes the color of the most important change inside it (Explorer and IntelliJ do the same). */
const FOLDER_RANK: Record<GitStatus, number> = { C: 5, M: 4, A: 3, U: 2, R: 1, D: 0 };

function ancestors(id: string): string[] {
  const schemeEnd = id.indexOf('://') + 3;
  const result: string[] = [];
  for (let slash = id.lastIndexOf('/'); slash > schemeEnd; slash = id.lastIndexOf('/', slash - 1)) {
    result.push(id.slice(0, slash));
  }
  return result;
}

/** The status of every folder that contains a changed file (a deleted file does not color its folder). */
export function folderStatuses(statuses: Readonly<Record<string, GitStatus>>): Map<string, GitStatus> {
  const folders = new Map<string, GitStatus>();
  for (const [id, status] of Object.entries(statuses)) {
    if (status === 'D') {
      continue;
    }
    for (const folder of ancestors(id)) {
      const known = folders.get(folder);
      if (!known || FOLDER_RANK[status] > FOLDER_RANK[known]) {
        folders.set(folder, status);
      }
    }
  }
  return folders;
}

/** Whether the file or folder, or a folder above it, is ignored by Git. */
export function isIgnored(id: string, ignored: ReadonlySet<string>): boolean {
  return ignored.size > 0 && (ignored.has(id) || ancestors(id).some((a) => ignored.has(a)));
}
