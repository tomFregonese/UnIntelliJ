/** Git tool window (log) UI: filters, commit graph, details. Runs in the webview. */
import type { CommitDetails, CommitContext, CommitRow, FromGitLog, LogFilters, ToGitLog } from '../vcs/gitLogProtocol';
import { buildBranchTree, filterBranchTree, firstBranch, matchRange, type BranchNode } from '../vcs/branchTreeLogic';
import type { ChangedFile, GraphRow } from '../vcs/logLogic';
import { ConsoleTab } from './gitConsole';
import { setLanguage, t, type Language } from '../i18n/i18n';

setLanguage((document.body.dataset.lang as Language | undefined) ?? 'en');

interface Persisted {
  branchesOpen?: boolean;
  /** Width of the Branches panel, in pixels. */
  branchesWidth?: number;
  /** Folders and sections of the Branches panel that are collapsed. */
  collapsed?: string[];
}

declare function acquireVsCodeApi(): { postMessage(message: FromGitLog): void; getState(): Persisted | undefined; setState(state: Persisted): void };
const vscode = acquireVsCodeApi();
const saved = vscode.getState();

const LANE = 12;
const ROW = 22;
const DOT = 3.5;
const COLORS = ['#548AF7', '#5FAD65', '#E5A33B', '#C77DBB', '#2AACB8', '#DB5C5C', '#B3AE60', '#8B8EF0'];
const SVG = 'http://www.w3.org/2000/svg';

const consoleTab = new ConsoleTab((message) => vscode.postMessage(message));
let commits: CommitRow[] = [];
let graph: GraphRow[] = [];
let branches: string[] = [];
let remoteBranches: string[] = [];
let current: string | undefined;
let authors: string[] = [];
let filters: LogFilters | undefined;
let hasMore = false;
/** The commit whose details are shown. */
let selected: string | undefined;
/** The other selected commits (Ctrl+click, Shift+click). */
let alsoSelected = new Set<string>();
/** Where Shift+arrow goes on from. */
let rangeEnd: string | undefined;
/** The message being edited: of one commit, or of the commit that several will become. */
let editing: { hashes: string[]; message: string; pushed: boolean } | undefined;
let details: CommitDetails | undefined;
let unavailable: string | undefined;
let textTimer: ReturnType<typeof setTimeout> | undefined;
/** The searched text until its commits are there: those of an earlier search may arrive in between. */
let pendingText: string | undefined;
/** The selected file of the commit whose details are shown. */
let selectedFile: string | undefined;
let previewTimer: ReturnType<typeof setTimeout> | undefined;
/** The Branches panel (IntelliJ's): open by default, except in the narrow side bar where it would crowd the log. */
let branchesOpen = saved?.branchesOpen ?? !window.matchMedia?.('(max-width: 700px)').matches;
let branchesWidth = saved?.branchesWidth ?? 220;
const collapsed = new Set(saved?.collapsed ?? []);
let branchQuery = '';

function persist(): void {
  vscode.setState({ branchesOpen, branchesWidth, collapsed: [...collapsed] });
}

type Child = Node | string | false | null | undefined;
/** The New UI file icon, one image per theme kind (CSS shows the right one). */
function fileIcons(icon: { dark: string; light: string } | undefined): HTMLElement[] {
  return icon ? [h('img', { className: 'file-icon dark', src: icon.dark, alt: '' }), h('img', { className: 'file-icon light', src: icon.light, alt: '' })] : [];
}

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

function svg(tag: string, attrs: Record<string, string | number>): SVGElement {
  const el = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attrs)) {
    el.setAttribute(name, String(value));
  }
  return el;
}

const x = (lane: number) => lane * LANE + LANE / 2;
const color = (index: number) => COLORS[index % COLORS.length];

function graphCell(row: GraphRow, width: number): SVGElement {
  const cell = svg('svg', { width: width * LANE, height: ROW, class: 'graph' });
  const line = (x1: number, y1: number, x2: number, y2: number, c: number) =>
    cell.append(svg('path', { d: `M${x1},${y1} C${x1},${(y1 + y2) / 2} ${x2},${(y1 + y2) / 2} ${x2},${y2}`, stroke: color(c), 'stroke-width': 1.6, fill: 'none' }));
  for (const edge of row.incoming) {
    line(x(edge.from), 0, x(edge.to), ROW / 2, edge.color);
  }
  for (const edge of row.outgoing) {
    line(x(edge.from), ROW / 2, x(edge.to), ROW, edge.color);
  }
  cell.append(svg('circle', { cx: x(row.lane), cy: ROW / 2, r: DOT, fill: color(row.color) }));
  return cell;
}

function setFilter(patch: Partial<LogFilters>): void {
  if (!filters) {
    return;
  }
  filters = { ...filters, ...patch };
  vscode.postMessage({ type: 'filter', filters });
}

function select(hash: string): void {
  selected = hash;
  alsoSelected = new Set();
  details = undefined;
  selectedFile = undefined;
  vscode.postMessage({ type: 'select', hash });
  render();
}

/** Ctrl+click adds or removes a commit, Shift+click takes the range. */
function onCommitClick(e: MouseEvent, hash: string): void {
  if (e.shiftKey && selected) {
    selectRange(hash);
  } else if ((e.ctrlKey || e.metaKey) && selected && hash !== selected) {
    if (!alsoSelected.delete(hash)) {
      alsoSelected.add(hash);
    }
    render();
  } else {
    select(hash);
  }
}

function selectRange(to: string): void {
  const [a, b] = [selected!, to].map((hash) => commits.findIndex((c) => c.hash === hash)).sort((x, y) => x - y);
  alsoSelected = new Set(commits.slice(a, b + 1).map((c) => c.hash).filter((c) => c !== selected));
  rangeEnd = to;
  render();
}

const isSelected = (hash: string): boolean => hash === selected || alsoSelected.has(hash);

function commitContext(commit: CommitRow): string {
  const several = alsoSelected.size > 0 && isSelected(commit.hash);
  const branches = commit.refs.filter((ref) => ref.kind === 'local').map((ref) => ref.name);
  const context: CommitContext = {
    webviewSection: several ? 'commits' : 'commit',
    hash: commit.hash,
    hashes: several ? commits.map((c) => c.hash).filter(isSelected) : [commit.hash],
    branches,
    hasBranches: branches.length > 0,
    preventDefaultContextMenuItems: true,
  };
  return JSON.stringify(context);
}

function dropdown(label: string, value: string, options: [string, string][], onChange: (v: string) => void): HTMLElement {
  const el = h('select', { title: label, onChange: (e: Event) => onChange((e.target as HTMLSelectElement).value) });
  for (const [v, text] of options) {
    el.append(h('option', { value: v, selected: v === value }, `${label}: ${text}`));
  }
  return el;
}

const LOCAL = '__local__';
const REMOTE = '__remote__';

function icon(name: string): HTMLElement {
  return h('span', { className: `icon icon-${name}`, 'aria-hidden': 'true' });
}

/** The name with the searched text highlighted. */
function highlighted(name: string): Child[] {
  const range = matchRange(name, branchQuery);
  return range ? [name.slice(0, range[0]), h('mark', {}, name.slice(range[0], range[1])), name.slice(range[1])] : [name];
}

/** Clicking the branch shown in the log goes back to all branches, like IntelliJ's tree. */
function pickBranch(ref: string): void {
  setFilter({ branch: filters?.branch === ref ? 'all' : ref });
}

function branchRows(nodes: BranchNode[], depth: number, local: boolean): HTMLElement[] {
  const searching = branchQuery.trim() !== '';
  return nodes.flatMap((node) => {
    const indent = `${8 + depth * 14}px`;
    if (node.ref === undefined) {
      const open = searching || !collapsed.has(node.key);
      const toggle = (): void => {
        if (!collapsed.delete(node.key)) {
          collapsed.add(node.key);
        }
        persist();
        render();
      };
      const row = h('div', { className: 'branch-row folder', style: `padding-left:${indent}`, title: node.key, onClick: toggle }, icon(open ? 'chevron-down' : 'chevron-right'), icon('symbol-folder'), h('span', { className: 'branch-name' }, ...highlighted(node.name)));
      return [row, ...(open ? branchRows(node.children, depth + 1, local) : [])];
    }
    const isCurrent = local && node.ref === current;
    const row = h(
      'div',
      { className: `branch-row branch${node.ref === filters?.branch ? ' selected' : ''}${isCurrent ? ' current' : ''}`, style: `padding-left:${indent}`, title: isCurrent ? t('{0} (current branch)', node.ref) : node.ref, onClick: () => pickBranch(node.ref!) },
      h('span', { className: 'chevron-space' }),
      icon('git-branch'),
      h('span', { className: 'branch-name' }, ...highlighted(node.name)),
    );
    return [row];
  });
}

function branchSection(id: string, title: string, nodes: BranchNode[], local: boolean): HTMLElement[] {
  if (nodes.length === 0) {
    return [];
  }
  const searching = branchQuery.trim() !== '';
  const open = searching || !collapsed.has(id);
  const toggle = (): void => {
    if (!collapsed.delete(id)) {
      collapsed.add(id);
    }
    persist();
    render();
  };
  return [h('div', { className: 'branch-row section', onClick: toggle }, icon(open ? 'chevron-down' : 'chevron-right'), h('span', { className: 'branch-name' }, title)), ...(open ? branchRows(nodes, 1, local) : [])];
}

/** A search field with IntelliJ's cross, there while the field has text (its placeholder is hidden). */
function searchBox(field: HTMLInputElement, clear: () => void, ...before: Child[]): HTMLElement {
  const cross = h('button', { className: 'clear', tabindex: -1, title: t('Clear'), onMousedown: (e: MouseEvent) => e.preventDefault(), onClick: clear }, icon('close'));
  return h('div', { className: 'search-box' }, ...before, field, cross);
}

/** IntelliJ's Branches panel: search by name, HEAD, then the local and remote branches in folders. */
function renderBranches(): HTMLElement {
  const clear = (): void => {
    branchQuery = '';
    render();
    document.querySelector<HTMLElement>('.branch-search')?.focus();
  };
  const search = h('input', {
    type: 'text',
    className: 'branch-search',
    placeholder: t('Search branches'),
    value: branchQuery,
    spellcheck: 'false',
    onInput: (e: Event) => {
      branchQuery = (e.target as HTMLInputElement).value;
      render();
    },
    onKeydown: (e: KeyboardEvent) => {
      if (e.key === 'Escape' && branchQuery) {
        e.preventDefault();
        clear();
      } else if (e.key === 'Enter') {
        const first = firstBranch([...filterBranchTree(buildBranchTree(branches), branchQuery), ...filterBranchTree(buildBranchTree(remoteBranches), branchQuery)]);
        if (first) {
          setFilter({ branch: first });
        }
      }
    },
  });
  const searching = branchQuery.trim() !== '';
  const local = filterBranchTree(buildBranchTree(branches), branchQuery);
  const remote = filterBranchTree(buildBranchTree(remoteBranches), branchQuery);
  const rows: HTMLElement[] = [
    ...(searching ? [] : [h('div', { className: `branch-row head${filters?.branch === 'HEAD' ? ' selected' : ''}`, title: current ? t('The commits of the checked-out branch') : t('No branch is checked out: this commit and the ones before it'), onClick: () => pickBranch('HEAD') }, h('span', { className: 'chevron-space' }), icon('git-commit'), h('span', { className: 'branch-name' }, current ? t('HEAD (Current Branch)') : t('HEAD (No Branch)')))]),
    ...branchSection(LOCAL, t('Local'), local, true),
    ...branchSection(REMOTE, t('Remote'), remote, false),
  ];
  if (searching && local.length === 0 && remote.length === 0) {
    rows.push(h('div', { className: 'empty' }, t('No branches match')));
  } else if (branches.length === 0 && remoteBranches.length === 0) {
    rows.push(h('div', { className: 'empty' }, t('No branches')));
  }
  const resizer = h('div', {
    className: 'resizer',
    onMousedown: (down: MouseEvent) => {
      down.preventDefault();
      const split = document.querySelector<HTMLElement>('.split')!;
      const start = { x: down.clientX, width: branchesWidth };
      const move = (e: MouseEvent): void => {
        branchesWidth = Math.max(140, Math.min(500, start.width + e.clientX - start.x));
        split.style.setProperty('--branches-width', `${branchesWidth}px`);
      };
      const up = (): void => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
        persist();
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up);
    },
  });
  return h('div', { className: 'branches' }, h('div', { className: 'branch-search-box' }, searchBox(search, clear, icon('search'))), h('div', { className: 'branch-tree' }, ...rows), resizer);
}

function renderToolbar(): HTMLElement {
  const f = filters!;
  const clear = (): void => {
    clearTimeout(textTimer);
    text.value = '';
    text.focus();
    pendingText = '';
    setFilter({ text: '' });
  };
  const text = h('input', {
    type: 'search',
    placeholder: t('Text or hash'),
    value: pendingText ?? f.text,
    onInput: () => {
      clearTimeout(textTimer);
      const { value } = text;
      pendingText = value;
      textTimer = setTimeout(() => setFilter({ text: value }), 300);
    },
    onKeydown: (e: KeyboardEvent) => {
      if (e.key === 'Escape' && text.value) {
        e.preventDefault();
        clear();
      }
    },
  });
  return h(
    'div',
    { className: 'toolbar' },
    h(
      'button',
      {
        className: `tool${branchesOpen ? ' on' : ''}`,
        title: branchesOpen ? t('Hide Branches') : t('Show Branches'),
        onClick: () => {
          branchesOpen = !branchesOpen;
          persist();
          render();
        },
      },
      icon('git-branch'),
    ),
    searchBox(text, clear),
    dropdown(t('User'), f.author, [['all', t('All')], ...authors.map((a): [string, string] => [a, a])], (v) => setFilter({ author: v })),
    dropdown(t('Date'), f.since, [['all', t('All')], ['1', t('Last 24 hours')], ['7', t('Last 7 days')], ['30', t('Last 30 days')]], (v) => setFilter({ since: v })),
    f.branch !== 'all' && f.branch !== 'HEAD' && h('span', { className: 'path-filter', title: t('Showing the commits of this branch') }, `${t('Branch')}: ${f.branch}`, h('button', { className: 'tool', title: t('Clear'), onClick: () => setFilter({ branch: 'all' }) }, h('span', { className: 'icon icon-close' }))),
    f.path && h('span', { className: 'path-filter', title: t('Showing history of this path') }, `Path: ${f.path}`, h('button', { className: 'tool', title: t('Clear'), onClick: () => setFilter({ path: '' }) }, h('span', { className: 'icon icon-close' }))),
    h('button', { className: 'tool', title: t('Refresh'), onClick: () => vscode.postMessage({ type: 'refresh' }) }, h('span', { className: 'icon icon-refresh' })),
  );
}

function renderTable(): HTMLElement {
  const width = Math.max(1, ...graph.map((r) => r.width));
  const table = h('div', { className: 'log', tabindex: 0, onKeydown: onKey });
  commits.forEach((commit, index) => {
    const refs = commit.refs.map((r) => h('span', { className: `ref ref-${r.kind}` }, r.name));
    table.append(
      h(
        'div',
        {
          className: `commit${isSelected(commit.hash) ? ' selected' : ''}`,
          'data-hash': commit.hash,
          'data-vscode-context': commitContext(commit),
          onClick: (e: MouseEvent) => onCommitClick(e, commit.hash),
          onMousedown: (e: MouseEvent) => e.button === 2 && !isSelected(commit.hash) && select(commit.hash),
        },
        h('span', { className: 'subject-cell' }, graph[index] ? graphCell(graph[index], width) : '', ...refs, h('span', { className: 'subject', title: commit.subject }, commit.subject)),
        h('span', { className: 'author' }, commit.author),
        h('span', { className: 'date' }, commit.date),
      ),
    );
  });
  if (commits.length === 0) {
    table.append(h('div', { className: 'empty' }, t('No commits match the filters')));
  }
  if (hasMore) {
    table.append(h('button', { className: 'more secondary', onClick: () => vscode.postMessage({ type: 'loadMore' }) }, t('Load more commits')));
  }
  return table;
}

function renderMessageEditor({ hashes, message, pushed }: NonNullable<typeof editing>): HTMLElement {
  const cancel = (): void => {
    editing = undefined;
    render();
    document.querySelector<HTMLElement>('.log')?.focus();
  };
  const save = (): void => {
    if (editing?.message.trim()) {
      vscode.postMessage({ type: 'saveMessage', hashes, message: editing.message.trim() });
    }
  };
  const button = h('button', { onClick: save, disabled: message.trim() === '' }, hashes.length > 1 ? t('Squash') : t('Save'));
  return h(
    'div',
    { className: 'details message-editor' },
    h('div', { className: 'title' }, hashes.length > 1 ? t('Squash {0} commits', String(hashes.length)) : t('Message of {0}', hashes[0].slice(0, 8))),
    h(
      'textarea',
      {
        spellcheck: 'false',
        onInput: (e: Event) => {
          editing!.message = (e.target as HTMLTextAreaElement).value;
          button.disabled = editing!.message.trim() === '';
        },
        onKeydown: (e: KeyboardEvent) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            cancel();
          } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            save();
          }
        },
      },
      message,
    ),
    pushed && h('div', { className: 'warning' }, t('It is already pushed: the branch will then need a force push.')),
    h('div', { className: 'editor-buttons' }, button, h('button', { className: 'secondary', onClick: cancel }, t('Cancel'))),
  );
}

function renderDetails(): HTMLElement {
  if (editing) {
    return renderMessageEditor(editing);
  }
  if (alsoSelected.size > 0) {
    return h('div', { className: 'details empty' }, t('{0} commits selected', String(alsoSelected.size + 1)));
  }
  if (!selected) {
    return h('div', { className: 'details empty' }, t('Select a commit to view its changes'));
  }
  if (!details || details.hash !== selected) {
    return h('div', { className: 'details empty' }, t('Loading…'));
  }
  const d = details;
  return h(
    'div',
    { className: 'details' },
    h(
      'div',
      { className: 'files', role: 'listbox', tabindex: 0, onKeydown: (e: KeyboardEvent) => onFileKey(e, d) },
      ...d.files.map((file) =>
        h(
          'div',
          {
            className: `file${file.path === selectedFile ? ' selected' : ''}`,
            role: 'option',
            'aria-selected': String(file.path === selectedFile),
            title: file.oldPath ? `${file.oldPath} → ${file.path}` : file.path,
            onClick: (e: MouseEvent) => e.detail < 2 && selectFile(d, file),
            onDblclick: () => openFile(d, file),
          },
          ...fileIcons(d.icons?.[file.path.split('/').pop()!]),
          h('span', { className: `name status-${file.status}` }, file.path.split('/').pop()!),
          h('span', { className: 'dir' }, file.path.includes('/') ? file.path.slice(0, file.path.lastIndexOf('/')) : ''),
        ),
      ),
    ),
    h('div', { className: 'message' }, d.message),
    h('div', { className: 'meta' }, `${d.hash.slice(0, 8)} ${d.author} <${d.email}> on ${d.date}`),
  );
}

/** As in the Commit tool window: a diff already on screen changes to the file, and the keyboard stays in the list. */
function selectFile(commit: CommitDetails, file: ChangedFile): void {
  selectedFile = file.path;
  document.querySelectorAll<HTMLElement>('.files .file').forEach((row, i) => {
    const on = commit.files[i] === file;
    row.classList.toggle('selected', on);
    row.setAttribute('aria-selected', String(on));
  });
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => vscode.postMessage({ type: 'openDiff', hash: commit.hash, file, preview: true }), 120);
}

/** Double click, Enter. */
function openFile(commit: CommitDetails, file: ChangedFile): void {
  clearTimeout(previewTimer);
  vscode.postMessage({ type: 'openDiff', hash: commit.hash, file, preview: false });
}

function onFileKey(e: KeyboardEvent, commit: CommitDetails): void {
  const { files } = commit;
  const at = files.findIndex((f) => f.path === selectedFile);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const next = files[Math.max(0, Math.min(files.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (next) {
      selectFile(commit, next);
      document.querySelector('.files .file.selected')?.scrollIntoView({ block: 'nearest' });
    }
  } else if (e.key === 'Enter' && files[at]) {
    e.preventDefault();
    openFile(commit, files[at]);
  }
}

function onKey(e: KeyboardEvent): void {
  if ((e.key === 'F2' || (e.key === 'F6' && e.shiftKey)) && selected && alsoSelected.size === 0) {
    e.preventDefault();
    vscode.postMessage({ type: 'startEditMessage', hash: selected });
    return;
  }
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') {
    return;
  }
  e.preventDefault();
  const from = e.shiftKey && alsoSelected.size > 0 ? rangeEnd : selected;
  const index = commits.findIndex((c) => c.hash === from);
  const next = commits[Math.max(0, Math.min(commits.length - 1, index + (e.key === 'ArrowDown' ? 1 : -1)))];
  if (next) {
    if (e.shiftKey && selected) {
      selectRange(next.hash);
    } else {
      select(next.hash);
    }
    document.querySelector(`[data-hash="${next.hash}"]`)?.scrollIntoView({ block: 'nearest' });
  }
}

function render(): void {
  const app = document.getElementById('app')!;
  if (unavailable) {
    app.replaceChildren(h('div', { className: 'empty' }, unavailable));
    return;
  }
  if (!filters) {
    return;
  }
  const scroll = document.querySelector('.log')?.scrollTop ?? 0;
  const focused = ['log', 'files'].find((list) => document.activeElement?.classList.contains(list));
  const detailsScroll = document.querySelector('.details')?.scrollTop ?? 0;
  const searchFocused = document.activeElement?.getAttribute('type') === 'search';
  const branchSearchFocused = document.activeElement?.classList.contains('branch-search');
  const editor = document.querySelector<HTMLTextAreaElement>('.message-editor textarea');
  const caret = editor && document.activeElement === editor ? [editor.selectionStart, editor.selectionEnd] : undefined;
  const treeScroll = document.querySelector('.branch-tree')?.scrollTop ?? 0;
  const split = h('div', { className: `split${branchesOpen ? ' with-branches' : ''}`, style: `--branches-width:${branchesWidth}px` }, ...(branchesOpen ? [renderBranches()] : []), renderTable(), renderDetails());
  app.replaceChildren(renderToolbar(), split);
  const tree = document.querySelector<HTMLElement>('.branch-tree');
  if (tree) {
    tree.scrollTop = treeScroll;
  }
  if (branchSearchFocused) {
    const box = document.querySelector<HTMLInputElement>('.branch-search')!;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  }
  const newEditor = document.querySelector<HTMLTextAreaElement>('.message-editor textarea');
  if (caret && newEditor) {
    newEditor.focus();
    newEditor.setSelectionRange(caret[0], caret[1]);
  }
  const log = document.querySelector<HTMLElement>('.log')!;
  log.scrollTop = scroll;
  document.querySelector('.details')!.scrollTop = selectedFile ? detailsScroll : 0;
  if (focused) {
    // The details of another commit have no list of files until they are there.
    (document.querySelector<HTMLElement>(`.${focused}`) ?? log).focus({ preventScroll: true });
  } else if (searchFocused) {
    const search = document.querySelector<HTMLInputElement>('input[type=search]')!;
    search.focus();
    search.setSelectionRange(search.value.length, search.value.length);
  }
}

window.addEventListener('message', (event: MessageEvent<ToGitLog>) => {
  const data = event.data;
  if (data.type === 'console') {
    consoleTab.receive(data.actions, data.open);
  } else if (data.type === 'log') {
    unavailable = undefined;
    ({ commits, graph, branches, remoteBranches, current, authors, filters, hasMore } = data);
    if (filters.text === pendingText) {
      pendingText = undefined;
    }
    if (selected && !commits.some((c) => c.hash === selected)) {
      selected = undefined;
      details = undefined;
    }
    const known = new Set(commits.map((c) => c.hash));
    alsoSelected = selected ? new Set([...alsoSelected].filter((c) => known.has(c))) : new Set();
    render();
  } else if (data.type === 'editMessage') {
    editing = { hashes: data.hashes, message: data.message, pushed: data.pushed };
    render();
    document.querySelector<HTMLTextAreaElement>('.message-editor textarea')?.focus();
  } else if (data.type === 'messageSaved') {
    editing = undefined;
    render();
    document.querySelector<HTMLElement>('.log')?.focus();
  } else if (data.type === 'details') {
    details = data.details;
    render();
  } else if (data.type === 'unavailable') {
    unavailable = data.reason;
    render();
  }
});

vscode.postMessage({ type: 'ready' });
