/**
 * Project tool window UI (webview): IntelliJ's tree of modules, folders and files. It is drawn here, not by a
 * VS Code tree, so that a selected file keeps its Git color (VS Code paints every selected name in the selection
 * color). Only the rows in view are in the page, so "Expand All" on a big project stays fast.
 */
import type { FromProjectView, GitDecorations, GitStatus, ProjectContext, ProjectNode, ToProjectView } from '../project/projectProtocol';
import { mayHaveTests } from '../project/projectLogic';
import { click, flatten, folderStatuses, isIgnored, Modifiers, onKey, Row, scrollToCenter, scrollToShow, TreeState, typeAhead, visibleRange } from '../project/treeLogic';

declare function acquireVsCodeApi(): { postMessage(message: FromProjectView): void };
const vscode = acquireVsCodeApi();

const ROW_HEIGHT = 22;
const INDENT = 16;
/** Left padding, chevron and icon: what a row takes before its name. */
const GUTTER = 8 + 16 + 22;
const DRAG_TYPE = 'application/x-unintellij-project';

let roots: ProjectNode[] = [];
let children: Record<string, ProjectNode[]> = {};
let open = new Set<string>();
let state: TreeState = { selected: [] };
let rows: Row[] = [];
let iconBase = '';
let loaded = false;
let git: GitDecorations = { statuses: {}, ignored: [] };
let folders = new Map<string, GitStatus>();
let ignored = new Set<string>();
let contentWidth = 0;
/** Names typed to jump to a file, forgotten after a pause. */
let typed = '';
let typedTimer: number | undefined;

const app = document.getElementById('app')!;
const tree = document.createElement('div');
tree.className = 'tree';
tree.tabIndex = 0;
tree.setAttribute('role', 'tree');
tree.setAttribute('aria-multiselectable', 'true');
const spacer = document.createElement('div');
spacer.className = 'spacer';
tree.append(spacer);
app.append(tree);

function post(message: FromProjectView): void {
  vscode.postMessage(message);
}

const isLight = (): boolean => document.body.classList.contains('vscode-light') || document.body.classList.contains('vscode-high-contrast-light');

// --- Model -----------------------------------------------------------------------------------------

function setRows(): void {
  rows = flatten(roots, children, open);
  const known = new Set(rows.map((r) => r.node.id));
  const selected = state.selected.filter((id) => known.has(id));
  if (selected.length !== state.selected.length) {
    state = { selected, anchor: state.anchor && known.has(state.anchor) ? state.anchor : selected[0], focus: state.focus && known.has(state.focus) ? state.focus : selected[0] };
    post({ type: 'select', ids: selected });
  }
  measure();
  render();
}

let measureContext: CanvasRenderingContext2D | null | undefined;
const widths = new Map<string, number>();

function textWidth(text: string): number {
  if (measureContext === undefined) {
    measureContext = document.createElement('canvas').getContext('2d');
    if (measureContext) {
      const style = getComputedStyle(tree);
      measureContext.font = `${style.fontSize} ${style.fontFamily}`;
    }
  }
  let width = widths.get(text);
  if (width === undefined) {
    width = measureContext ? measureContext.measureText(text).width : text.length * 7;
    widths.set(text, width);
  }
  return width;
}

/** The width of the widest row: the list scrolls sideways instead of cutting names, and every row is as wide. */
function measure(): void {
  let widest = 0;
  for (const row of rows) {
    const { name, description } = row.node;
    widest = Math.max(widest, GUTTER + row.depth * INDENT + textWidth(name) + (description ? 8 + textWidth(description) : 0) + 16);
  }
  contentWidth = Math.ceil(widest);
  spacer.style.height = `${rows.length * ROW_HEIGHT}px`;
  spacer.style.minWidth = `${contentWidth}px`;
}

function statusOf(node: ProjectNode): GitStatus | undefined {
  if (node.kind === 'file') {
    return git.statuses[node.id];
  }
  return node.kind === 'folder' ? (git.statuses[node.id] ?? folders.get(node.id)) : undefined;
}

// --- Drawing ---------------------------------------------------------------------------------------

function iconOf(node: ProjectNode): HTMLElement {
  if (!node.icon) {
    return span('icon-slot');
  }
  const img = document.createElement('img');
  img.className = 'file-icon';
  img.alt = '';
  img.draggable = false;
  img.src = `${iconBase}/${isLight() ? node.icon.light : node.icon.dark}`;
  return img;
}

function span(className: string, text?: string): HTMLSpanElement {
  const element = document.createElement('span');
  element.className = className;
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

function rowElement(row: Row, index: number): HTMLElement {
  const { node } = row;
  const selectable = node.kind !== 'message';
  const element = document.createElement('div');
  const status = statusOf(node);
  const classes = ['row'];
  if (state.selected.includes(node.id)) {
    classes.push('selected');
  }
  if (state.focus === node.id) {
    classes.push('focused');
  }
  if (status) {
    classes.push(`git-${status}`);
  }
  if (isIgnored(node.id, ignored)) {
    classes.push('ignored');
  }
  if (node.test) {
    classes.push('test');
  }
  if (node.kind === 'message') {
    classes.push('message');
  }
  element.className = classes.join(' ');
  element.style.top = `${index * ROW_HEIGHT}px`;
  element.dataset.id = node.id;
  element.setAttribute('role', node.kind === 'message' ? 'none' : 'treeitem');
  element.setAttribute('aria-level', String(row.depth + 1));
  element.setAttribute('aria-selected', String(state.selected.includes(node.id)));
  if (node.dir) {
    element.setAttribute('aria-expanded', String(row.open));
  }
  element.draggable = selectable && node.kind !== 'package' && !node.root;
  const chevron = node.dir ? span(`icon chevron icon-chevron-${row.open ? 'down' : 'right'}`) : span('chevron-space');
  element.append(span('indent'), chevron, ...(node.kind === 'message' ? [] : [iconOf(node)]), span('name', node.name));
  (element.firstChild as HTMLElement).style.width = `${row.depth * INDENT}px`;
  if (node.description) {
    element.append(span('description', node.description));
  }
  return element;
}

let frame = 0;
function render(): void {
  // At least as many rows as the screen can show. A hidden view is 150 px high, whatever it was, and nothing tells
  // the page when it is back to its size: the rows drawn meanwhile must be enough.
  const [first, end] = visibleRange(tree.scrollTop, Math.max(tree.clientHeight, window.screen.height), ROW_HEIGHT, rows.length);
  const fragment = document.createDocumentFragment();
  for (let i = first; i < end; i++) {
    fragment.append(rowElement(rows[i], i));
  }
  spacer.replaceChildren(fragment);
}

function renderSoon(): void {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(render);
}

// --- Actions ---------------------------------------------------------------------------------------

function setSelection(next: TreeState): void {
  const changed = next.selected.join('\n') !== state.selected.join('\n');
  state = next;
  if (changed) {
    post({ type: 'select', ids: state.selected });
  }
}

function toggle(id: string, wanted: boolean): void {
  if (wanted === open.has(id)) {
    return;
  }
  if (wanted) {
    open.add(id);
  } else {
    open.delete(id);
  }
  post({ type: 'expand', id, open: wanted });
  setRows();
}

function reveal(id: string | undefined, center = false): void {
  const index = rows.findIndex((r) => r.node.id === id);
  if (index >= 0) {
    tree.scrollTop = center ? scrollToCenter(tree.clientHeight, ROW_HEIGHT, index) : scrollToShow(tree.scrollTop, tree.clientHeight, ROW_HEIGHT, index);
  }
}

function modifiers(event: MouseEvent | KeyboardEvent): Modifiers {
  return { shift: event.shiftKey, mod: event.ctrlKey || event.metaKey };
}

tree.addEventListener('click', (event) => {
  const element = (event.target as HTMLElement).closest<HTMLElement>('.row');
  const row = rows.find((r) => r.node.id === element?.dataset.id);
  if (!element || !row || row.node.kind === 'message') {
    return;
  }
  const mods = modifiers(event);
  const onChevron = (event.target as HTMLElement).classList.contains('chevron');
  if (onChevron && !mods.shift && !mods.mod) {
    setSelection({ selected: [row.node.id], anchor: row.node.id, focus: row.node.id });
    toggle(row.node.id, !row.open);
    return;
  }
  setSelection(click(rows, state, row.node.id, mods));
  render();
  // Like IntelliJ, one click only selects: the arrow or a double click opens a folder, a double click opens a file.
  // Not `dblclick`: the first click redraws the rows, so the two clicks are not on the same element.
  if (event.detail === 2 && !mods.shift && !mods.mod) {
    if (row.node.dir) {
      toggle(row.node.id, !row.open);
    } else {
      post({ type: 'open', id: row.node.id });
    }
  }
});

tree.addEventListener('keydown', (event) => {
  // The pointer stays where it was: its hover highlight would show a second row while the keyboard moves the selection.
  document.documentElement.classList.add('keyboard');
  const mods = modifiers(event);
  const page = Math.max(1, Math.floor(tree.clientHeight / ROW_HEIGHT) - 1);
  const outcome = onKey(rows, state, event.key, mods, page);
  if (!outcome) {
    typeName(event);
    return;
  }
  event.preventDefault();
  setSelection(outcome.state);
  if (outcome.expand) {
    toggle(outcome.expand.id, outcome.expand.open);
  }
  if (outcome.open) {
    post({ type: 'open', id: outcome.open });
  }
  reveal(outcome.state.focus);
  render();
});

/** Typing a few letters jumps to the next name that starts with them. */
function typeName(event: KeyboardEvent): void {
  if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey || event.key === ' ') {
    return;
  }
  typed += event.key;
  window.clearTimeout(typedTimer);
  typedTimer = window.setTimeout(() => (typed = ''), 800);
  const from = rows.findIndex((r) => r.node.id === state.focus);
  const index = typeAhead(rows, from, typed);
  if (index >= 0) {
    const id = rows[index].node.id;
    setSelection({ selected: [id], anchor: id, focus: id });
    reveal(id);
    render();
  }
}

// Not on the body: every change of its classes, even one that changes nothing, redraws the rows (the theme, see below).
window.addEventListener('mousemove', () => document.documentElement.classList.remove('keyboard'));
tree.addEventListener('scroll', renderSoon, { passive: true });
new ResizeObserver(renderSoon).observe(tree);
// The view was focused from outside (Alt+1, the Project button): the keyboard goes to the list.
window.addEventListener('focus', () => tree.focus());
// The focused look is CSS only. Rebuilding the rows here would remove the row under the pointer between the
// press and the release of the click that gives the focus, and that click would be lost.
tree.addEventListener('focus', () => post({ type: 'focus', focused: true }));
tree.addEventListener('blur', () => post({ type: 'focus', focused: false }));
new MutationObserver(render).observe(document.body, { attributes: true, attributeFilter: ['class'] });

// --- Context menu and drag and drop ----------------------------------------------------------------

/** The menu of a row applies to the selection when the row is part of it, else to the row alone. */
tree.addEventListener(
  'contextmenu',
  (event) => {
    const element = (event.target as HTMLElement).closest<HTMLElement>('.row');
    const row = rows.find((r) => r.node.id === element?.dataset.id);
    if (!row) {
      return;
    }
    if (!state.selected.includes(row.node.id)) {
      setSelection({ selected: [row.node.id], anchor: row.node.id, focus: row.node.id });
      renderSoon();
    }
    const webviewSection = row.node.kind === 'file' || row.node.kind === 'folder' ? row.node.kind : 'other';
    tree.dataset.vscodeContext = JSON.stringify({ webviewSection, mayHaveTests: mayHaveTests(row.node), ids: state.selected, notInGit: statusOf(row.node) === 'U' || isIgnored(row.node.id, ignored), preventDefaultContextMenuItems: true } satisfies ProjectContext);
  },
  true,
);

/** The file system path of a `file:` URI (`c:\dev\a.txt` on Windows). */
function fsPath(id: string): string {
  const path = decodeURIComponent(new URL(id).pathname);
  return /^\/[a-zA-Z]:/.test(path) ? path.slice(1).replace(/\//g, '\\') : path;
}

/** A URI the way VS Code writes it in a drag: what its editors read to open the file. */
function dragUri(id: string): Record<string, unknown> {
  const url = new URL(id);
  return { $mid: 1, fsPath: fsPath(id), external: id, path: decodeURIComponent(url.pathname), scheme: url.protocol.slice(0, -1) };
}

tree.addEventListener('dragstart', (event) => {
  const element = (event.target as HTMLElement).closest<HTMLElement>('.row');
  const id = element?.dataset.id;
  if (!id || !event.dataTransfer) {
    return;
  }
  if (!state.selected.includes(id)) {
    setSelection({ selected: [id], anchor: id, focus: id });
    render();
  }
  const ids = state.selected.filter((s) => s.startsWith('file:'));
  const data = event.dataTransfer;
  data.effectAllowed = 'copyMove';
  data.setData(DRAG_TYPE, JSON.stringify(ids));
  // What VS Code's own lists give, so that the editor, its tabs and the terminal take the files.
  data.setData('text/uri-list', ids.join('\r\n'));
  data.setData('application/vnd.code.uri-list', ids.join('\r\n'));
  data.setData('ResourceURLs', JSON.stringify(ids));
  data.setData('CodeEditors', JSON.stringify(ids.map((id) => ({ resource: dragUri(id) }))));
  data.setData('CodeFiles', JSON.stringify(ids.map(fsPath)));
  data.setData('text/plain', ids.map(fsPath).join('\n'));
});

let dropTarget: HTMLElement | undefined;
function setDropTarget(element: HTMLElement | undefined): void {
  if (dropTarget !== element) {
    dropTarget?.classList.remove('drop-target');
    dropTarget = element;
    dropTarget?.classList.add('drop-target');
  }
}

tree.addEventListener('dragover', (event) => {
  if (!event.dataTransfer?.types.includes(DRAG_TYPE)) {
    return;
  }
  const element = (event.target as HTMLElement).closest<HTMLElement>('.row');
  const row = rows.find((r) => r.node.id === element?.dataset.id);
  if (!element || !row || (row.node.kind !== 'file' && row.node.kind !== 'folder')) {
    setDropTarget(undefined);
    return;
  }
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  setDropTarget(element);
});

tree.addEventListener('dragleave', (event) => {
  if (!tree.contains(event.relatedTarget as Node | null)) {
    setDropTarget(undefined);
  }
});

tree.addEventListener('dragend', () => setDropTarget(undefined));

tree.addEventListener('drop', (event) => {
  const target = dropTarget?.dataset.id;
  setDropTarget(undefined);
  const raw = event.dataTransfer?.getData(DRAG_TYPE);
  if (target && raw) {
    event.preventDefault();
    post({ type: 'move', ids: JSON.parse(raw) as string[], target });
  }
});

// --- Messages from the extension -------------------------------------------------------------------

function applyGit(next: GitDecorations): void {
  git = next;
  folders = folderStatuses(next.statuses);
  ignored = new Set(next.ignored);
  render();
}

window.addEventListener('message', (event: MessageEvent<ToProjectView>) => {
  const message = event.data;
  switch (message.type) {
    case 'snapshot':
      iconBase = message.iconBase;
      roots = message.snapshot.roots;
      children = message.snapshot.children;
      open = new Set(message.snapshot.open);
      loaded = true;
      setRows();
      break;
    case 'children':
      children = { ...children, ...message.children };
      message.open?.forEach((id) => open.add(id));
      setRows();
      break;
    case 'git':
      applyGit(message.git);
      break;
    case 'failed':
      roots = [{ id: 'message:failed', name: message.message, kind: 'message', dir: false }];
      children = {};
      loaded = true;
      setRows();
      break;
    case 'select': {
      const ids = message.ids.filter((id) => rows.some((r) => r.node.id === id));
      if (ids.length > 0) {
        setSelection({ selected: ids, anchor: ids[0], focus: ids[0] });
        reveal(ids[0], message.center);
        render();
        tree.focus();
      }
      break;
    }
  }
});

window.addEventListener('error', (event) => post({ type: 'error', message: `${event.message} (${event.filename}:${event.lineno})` }));
window.addEventListener('unhandledrejection', (event) => post({ type: 'error', message: String(event.reason) }));

if (!loaded) {
  post({ type: 'ready' });
}
