/**
 * Commit tool window UI (webview). IntelliJ behavior: check the files to commit, active changelist
 * nothing checked until the user checks it, Amend, Commit / Commit and Push.
 */
import type { AmendTarget, CommitViewState, FileItem, FromCommitView, PartItem, RowContext, ToCommitView } from '../vcs/commitProtocol';
import { setLanguage, t, type Language } from '../i18n/i18n';

setLanguage((document.body.dataset.lang as Language | undefined) ?? 'en');

interface Persisted {
  message: string;
  amend: boolean;
  /** The older commit picked in the Amend list; absent: the last commit. */
  amendTarget?: string;
  checked: string[];
  collapsed: string[];
  /** Files whose changed parts are listed under them. */
  expanded?: string[];
  /** Files committed in part: the keys of the checked parts. */
  partial?: Record<string, string[]>;
}

declare function acquireVsCodeApi(): { postMessage(message: FromCommitView): void; getState(): Persisted | undefined; setState(state: Persisted): void };
const vscode = acquireVsCodeApi();

const saved = vscode.getState();
let state: CommitViewState | undefined;
let message = saved?.message ?? '';
let amend = saved?.amend ?? false;
let amendTarget = saved?.amendTarget;
let amendTargets: AmendTarget[] = [];
let busy = false;
const checked = new Set(saved?.checked ?? []);
/** Paths already seen, so that the default check state only applies to new changes. */
const collapsed = new Set(saved?.collapsed ?? []);
const expanded = new Set(saved?.expanded ?? []);
/** Checked files of which only some parts are checked, with the keys of these. */
const partial = new Map(Object.entries(saved?.partial ?? {}).map(([path, keys]) => [path, new Set(keys)]));
/** The changed parts of the expanded files, as last received. */
const parts = new Map<string, PartItem[]>();
let selection = new Set<string>();
/** Where a Shift selection starts. */
let anchor: string | undefined;
/** The row the keyboard is on: Shift+arrows extend from the anchor to it (IntelliJ's lead). */
let lead: string | undefined;
/** After a keyboard move, the lead row is scrolled into view. */
let revealLead = false;

const UNVERSIONED = '__unversioned__';
const CONFLICTS = '__conflicts__';
const STATUS_TITLES: Record<string, string> = { M: t('Modified'), A: t('Added'), D: t('Deleted'), R: t('Renamed'), U: t('Unversioned'), C: t('Merge conflict') };

function persist(): void {
  vscode.setState({ message, amend, amendTarget, checked: [...checked], collapsed: [...collapsed], expanded: [...expanded], partial: chosenParts() });
}

function chosenParts(): Record<string, string[]> {
  return Object.fromEntries([...partial].map(([path, keys]) => [path, [...keys]]));
}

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

interface Group {
  id: string;
  name: string;
  active: boolean;
  files: FileItem[];
}

/** IntelliJ's flat list order: by file name, case-insensitive and natural (file2 before file10), then by folder. */
const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
const byName = (a: FileItem, b: FileItem): number => collator.compare(a.name, b.name) || collator.compare(a.dir, b.dir);

function groups(): Group[] {
  if (!state) {
    return [];
  }
  const lists: Group[] = state.lists.filter((l) => l.files.length > 0 || state!.changelistsEnabled).map((l) => ({ ...l, files: [...l.files].sort(byName) }));
  if (state.unversioned.length > 0) {
    lists.push({ id: UNVERSIONED, name: t('Unversioned Files'), active: false, files: [...state.unversioned].sort(byName) });
  }
  return lists;
}

/** Visible file paths in display order (for keyboard and shift-selection). */
function visibleFiles(): FileItem[] {
  return [...(collapsed.has(CONFLICTS) ? [] : (state?.conflicts ?? [])), ...groups().flatMap((g) => (collapsed.has(g.id) ? [] : g.files))];
}

function applyNewState(next: CommitViewState): void {
  state = next;
  const all = new Set<string>(state.conflicts.map((f) => f.path));
  for (const group of groups()) {
    for (const file of group.files) {
      all.add(file.path);
    }
  }
  for (const path of [...checked]) {
    if (!all.has(path)) {
      checked.delete(path);
    }
  }
  for (const path of [...expanded, ...partial.keys()]) {
    if (!all.has(path)) {
      expanded.delete(path);
      partial.delete(path);
      parts.delete(path);
    }
  }
  selection = new Set([...selection].filter((p) => all.has(p)));
  persist();
  requestParts([...new Set([...expanded, ...partial.keys()])]);
}

function requestParts(paths: string[]): void {
  if (paths.length > 0) {
    vscode.postMessage({ type: 'parts', paths });
  }
}

/** New parts of a file: the checked ones stay checked, those that are gone are forgotten. */
function applyParts(path: string, items: PartItem[]): void {
  parts.set(path, items);
  const keys = partial.get(path);
  if (keys) {
    setParts(path, new Set(items.map((p) => p.key).filter((key) => keys.has(key))));
  }
}

/** Checks exactly these parts of a file: all of them is the whole file, none unchecks it. */
function setParts(path: string, keys: Set<string>): void {
  partial.delete(path);
  if (keys.size === 0) {
    checked.delete(path);
  } else {
    checked.add(path);
    if (keys.size < (parts.get(path)?.length ?? 0)) {
      partial.set(path, keys);
    }
  }
  persist();
}

function togglePart(path: string, key: string): void {
  const all = (parts.get(path) ?? []).map((p) => p.key);
  const keys = new Set(partial.get(path) ?? (checked.has(path) ? all : []));
  if (!keys.delete(key)) {
    keys.add(key);
  }
  setParts(path, keys);
  render();
}

function setExpanded(path: string, value: boolean): void {
  if (value) {
    expanded.add(path);
    requestParts([path]);
  } else {
    expanded.delete(path);
  }
  persist();
  render();
}

function contextFor(section: RowContext['webviewSection'], path: string): string {
  const paths = selection.has(path) ? [...selection] : [path];
  const ctx: RowContext = { webviewSection: section, paths, preventDefaultContextMenuItems: true };
  return JSON.stringify(ctx);
}

function select(path: string, event: MouseEvent | KeyboardEvent): void {
  const files = visibleFiles().map((f) => f.path);
  if (event.shiftKey && anchor && files.includes(anchor)) {
    const [from, to] = [files.indexOf(anchor), files.indexOf(path)].sort((a, b) => a - b);
    selection = new Set(files.slice(from, to + 1));
    lead = path;
  } else if (event.ctrlKey || event.metaKey) {
    if (selection.has(path)) {
      selection.delete(path);
    } else {
      selection.add(path);
    }
    anchor = path;
    lead = path;
  } else {
    selection = new Set([path]);
    anchor = path;
    lead = path;
  }
  render();
}

function toggle(paths: readonly string[], value?: boolean): void {
  const target = value ?? !paths.every((p) => checked.has(p));
  for (const p of paths) {
    partial.delete(p);
    if (target) {
      checked.add(p);
    } else {
      checked.delete(p);
    }
  }
  persist();
  render();
}

function icon(name: string): HTMLElement {
  return h('span', { className: `icon icon-${name}`, 'aria-hidden': 'true' });
}

/** The changed parts of an expanded file, each with its check box. */
function renderParts(file: FileItem): HTMLElement[] {
  const items = parts.get(file.path);
  if (!expanded.has(file.path) || !items) {
    return [];
  }
  if (items.length === 0) {
    return [h('div', { className: 'row part none' }, t('No parts to choose from: this file is committed whole.'))];
  }
  const keys = partial.get(file.path);
  return items.map((part) =>
    h(
      'div',
      { className: 'row part', title: part.text, onClick: () => vscode.postMessage({ type: 'preview', path: file.path, line: part.line }) },
      h('input', { type: 'checkbox', checked: keys ? keys.has(part.key) : checked.has(file.path), tabindex: -1, onClick: (e: Event) => (e.stopPropagation(), togglePart(file.path, part.key)) }),
      h('span', { className: 'line' }, String(part.line)),
      part.added > 0 && h('span', { className: 'added' }, `+${part.added}`),
      part.removed > 0 && h('span', { className: 'removed' }, `−${part.removed}`),
      h('span', { className: 'text' }, part.text),
    ),
  );
}

function renderFile(file: FileItem, section: RowContext['webviewSection']): HTMLElement {
  const conflict = file.status === 'C';
  const some = partial.get(file.path);
  const chevron = file.status === 'M' ? icon(expanded.has(file.path) ? 'chevron-down' : 'chevron-right') : undefined;
  if (chevron) {
    chevron.title = t('Choose the parts to commit');
    chevron.addEventListener('click', (e) => (e.stopPropagation(), setExpanded(file.path, !expanded.has(file.path))));
    chevron.addEventListener('dblclick', (e) => e.stopPropagation());
  }
  const box = conflict ? undefined : h('input', { type: 'checkbox', checked: checked.has(file.path) && !some, tabindex: -1, onClick: (e: Event) => (e.stopPropagation(), toggle(selection.has(file.path) ? [...selection] : [file.path], (e.target as HTMLInputElement).checked)) });
  if (box) {
    box.indeterminate = some !== undefined;
  }
  return h(
    'div',
    {
      className: `row file${selection.has(file.path) ? ' selected' : ''}`,
      title: `${STATUS_TITLES[file.status]}: ${file.dir ? `${file.dir}/` : ''}${file.name}`,
      'data-path': file.path,
      'data-vscode-context': contextFor(section, file.path),
      onMousedown: (e: MouseEvent) => {
        if (e.button === 2 && !selection.has(file.path)) {
          select(file.path, e);
        }
      },
      onClick: (e: MouseEvent) => {
        select(file.path, e);
        if (!e.shiftKey && !e.ctrlKey && !e.metaKey && e.detail === 1) {
          preview(file.path);
        }
      },
      // A conflicted file opens in the merge editor: the diff of a half-merged file means nothing.
      onDblclick: () => (clearTimeout(previewTimer), vscode.postMessage(conflict ? { type: 'resolve', path: file.path } : { type: 'diff', path: file.path })),
    },
    chevron ?? h('span', { className: 'no-chevron' }),
    box ?? h('span', { className: 'no-box' }),
    file.icon && h('img', { className: 'file-icon dark', src: file.icon.dark, alt: '' }),
    file.icon && h('img', { className: 'file-icon light', src: file.icon.light, alt: '' }),
    h('span', { className: `name status-${file.status}` }, file.name),
    some && h('span', { className: 'some' }, t('{0} of {1} parts', some.size, parts.get(file.path)?.length ?? '…')),
    file.dir && h('span', { className: 'dir' }, file.dir),
  );
}

function renderGroup(group: Group): HTMLElement[] {
  const paths = group.files.map((f) => f.path);
  const allChecked = paths.length > 0 && paths.every((p) => checked.has(p));
  const someChecked = paths.some((p) => checked.has(p));
  const whole = allChecked && !paths.some((p) => partial.has(p));
  const box = h('input', { type: 'checkbox', checked: whole, tabindex: -1, onClick: (e: Event) => (e.stopPropagation(), toggle(paths, (e.target as HTMLInputElement).checked)) });
  box.indeterminate = someChecked && !whole;
  box.disabled = paths.length === 0;
  const isCollapsed = collapsed.has(group.id);
  const section: RowContext['webviewSection'] = group.id === UNVERSIONED ? 'unversioned' : 'changelist';
  const toggleCollapsed = (): void => {
    if (isCollapsed) {
      collapsed.delete(group.id);
    } else {
      collapsed.add(group.id);
    }
    persist();
    render();
  };
  const groupSelected = paths.length > 0 && paths.every((p) => selection.has(p));
  const chevron = icon(isCollapsed ? 'chevron-right' : 'chevron-down');
  chevron.addEventListener('click', (e) => (e.stopPropagation(), toggleCollapsed()));
  const header = h(
    'div',
    {
      className: `row group${group.active && state!.changelistsEnabled ? ' active' : ''}${groupSelected ? ' selected' : ''}`,
      // Right-click › Rollback reverts all the group's changes.
      'data-vscode-context': JSON.stringify({ webviewSection: section, paths, changelistId: group.id === UNVERSIONED ? undefined : group.id, preventDefaultContextMenuItems: true } satisfies RowContext),
      // IntelliJ: clicking a changelist selects all its changes (Rollback then reverts them all);
      // the arrow or a double-click expands / collapses it.
      onClick: (e: MouseEvent) => {
        if (e.detail > 1) {
          return;
        }
        selection = e.ctrlKey || e.metaKey ? new Set([...selection, ...paths]) : new Set(paths);
        anchor = paths[0];
        lead = paths[0];
        render();
        (document.querySelector('.changes') as HTMLElement | null)?.focus({ preventScroll: true });
      },
      onDblclick: toggleCollapsed,
    },
    chevron,
    box,
    h('span', { className: 'group-name' }, group.name),
    group.active && state!.changelistsEnabled && h('span', { className: 'active-label' }, t('(active)')),
    h('span', { className: 'count' }, group.files.length === 1 ? t('1 file') : t('{0} files', group.files.length)),
  );
  return [header, ...(isCollapsed ? [] : group.files.flatMap((f) => [renderFile(f, section === 'unversioned' ? 'unversioned' : 'file'), ...renderParts(f)]))];
}

/** IntelliJ's "Merge Conflicts" node: the files to resolve, with its Resolve link. */
function renderConflicts(files: FileItem[]): HTMLElement[] {
  const isCollapsed = collapsed.has(CONFLICTS);
  const toggleCollapsed = (): void => {
    if (isCollapsed) {
      collapsed.delete(CONFLICTS);
    } else {
      collapsed.add(CONFLICTS);
    }
    persist();
    render();
  };
  const chevron = icon(isCollapsed ? 'chevron-right' : 'chevron-down');
  chevron.addEventListener('click', (e) => (e.stopPropagation(), toggleCollapsed()));
  const header = h(
    'div',
    { className: 'row group conflicts', onDblclick: toggleCollapsed },
    chevron,
    h('span', { className: 'group-name' }, t('Merge Conflicts')),
    h('a', { className: 'link', role: 'button', tabindex: -1, onClick: (e: Event) => (e.stopPropagation(), vscode.postMessage({ type: 'resolve' })) }, t('Resolve')),
    h('span', { className: 'count' }, files.length === 1 ? t('1 file') : t('{0} files', files.length)),
  );
  return [header, ...(isCollapsed ? [] : files.map((f) => renderFile(f, 'file')))];
}

function commit(push: boolean): void {
  if (busy) {
    return;
  }
  const paths = groups()
    .flatMap((g) => g.files)
    .map((f) => f.path)
    .filter((p) => checked.has(p));
  vscode.postMessage({ type: 'commit', paths, ...(partial.size > 0 && { parts: chosenParts() }), message, amend, ...(amend && amendTarget ? { amendTarget } : {}), push });
}

/** Picks the commit to amend; its message replaces the one of the previous pick unless it was edited. */
function pickAmendTarget(hash: string): void {
  const previous = amendTargets.find((c) => c.hash === amendTarget) ?? amendTargets[0];
  const next = amendTargets.find((c) => c.hash === hash);
  if (!next) {
    return;
  }
  if (message.trim() === '' || message === previous?.message) {
    message = next.message;
  }
  amendTarget = next === amendTargets[0] ? undefined : next.hash;
  persist();
  render();
}

function amendTargetLabel(c: AmendTarget, last: boolean): string {
  return [`${c.short}  ${c.subject}`, c.date, c.pushed && t('pushed'), last && t('(last commit)')].filter(Boolean).join(' · ');
}

function render(): void {
  const app = document.getElementById('app')!;
  if (!state) {
    return;
  }
  if (!state.available) {
    app.replaceChildren(h('div', { className: 'empty' }, state.reason ?? t('Version control is not available.')));
    return;
  }
  const selected = [...selection];
  const toolbar = h(
    'div',
    { className: 'toolbar' },
    h('button', { className: 'tool', title: t('Refresh'), onClick: () => vscode.postMessage({ type: 'refresh' }) }, icon('refresh')),
    h('button', { className: 'tool', title: t('Rollback…'), disabled: selected.length === 0, onClick: () => vscode.postMessage({ type: 'rollback', paths: selected }) }, icon('discard')),
    h('button', { className: 'tool', title: t('Show Diff'), disabled: selected.length !== 1, onClick: () => vscode.postMessage({ type: 'diff', path: selected[0] }) }, icon('diff')),
    state.changelistsEnabled && h('button', { className: 'tool', title: t('New Changelist…'), onClick: () => vscode.postMessage({ type: 'newChangelist' }) }, icon('add')),
    h('span', { className: 'branch', title: `${state.repository} · ${state.branch ?? ''}` }, icon('git-branch'), ` ${state.branch ?? ''}`),
  );

  const list = h('div', { className: 'changes', tabindex: 0, onKeydown: onListKey }, ...(state.conflicts.length > 0 ? renderConflicts(state.conflicts) : []), ...groups().flatMap(renderGroup));
  if (state.conflicts.length === 0 && groups().every((g) => g.files.length === 0)) {
    list.append(h('div', { className: 'empty' }, t('No changes')));
  }

  const textarea = h('textarea', {
    id: 'message',
    placeholder: t('Commit Message'),
    rows: 4,
    onInput: (e: Event) => {
      message = (e.target as HTMLTextAreaElement).value;
      persist();
    },
    onKeydown: (e: KeyboardEvent) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        commit(false);
      }
    },
  });
  textarea.value = message;
  const total = groups()
    .flatMap((g) => g.files)
    .filter((f) => checked.has(f.path)).length;
  const commitArea = h(
    'div',
    { className: 'commit' },
    h(
      'label',
      { className: 'amend' },
      h('input', {
        type: 'checkbox',
        checked: amend,
        onChange: (e: Event) => {
          amend = (e.target as HTMLInputElement).checked;
          persist();
          vscode.postMessage({ type: 'amend', enabled: amend, message });
          render();
        },
      }),
      t(' Amend'),
    ),
    amend &&
      amendTargets.length > 1 &&
      h(
        'select',
        { className: 'amend-target', title: t('Commit to amend'), disabled: busy, onChange: (e: Event) => pickAmendTarget((e.target as HTMLSelectElement).value) },
        ...amendTargets.map((c, i) => h('option', { value: c.hash, selected: c.hash === (amendTarget ?? amendTargets[0].hash) }, amendTargetLabel(c, i === 0))),
      ),
    textarea,
    h(
      'div',
      { className: 'buttons' },
      h('button', { id: 'commit', disabled: busy, title: state.commitShortcut ? t('Commit ({0} / Ctrl+Enter)', state.commitShortcut) : t('Commit (Ctrl+Enter)'), onClick: () => commit(false) }, amend ? t('Amend Commit') : t('Commit')),
      h('button', { className: 'secondary', disabled: busy, onClick: () => commit(true) }, amend ? t('Amend Commit and Push…') : t('Commit and Push…')),
      h('span', { className: 'count' }, total === 1 ? t('1 file selected') : t('{0} files selected', total)),
    ),
  );

  const focusedId = document.activeElement?.id;
  const hadListFocus = document.activeElement?.classList.contains('changes');
  // The list is rebuilt: keep where it was scrolled (a click or a refresh must not jump to the top).
  const scrollTop = document.querySelector('.changes')?.scrollTop ?? 0;
  app.replaceChildren(toolbar, list, commitArea);
  list.scrollTop = scrollTop;
  if (revealLead) {
    revealLead = false;
    // A keyboard move past the visible rows scrolls the list to the row, like IntelliJ.
    [...list.querySelectorAll<HTMLElement>('.row.file')].find((row) => row.dataset.path === lead)?.scrollIntoView({ block: 'nearest' });
  }
  if (focusedId === 'message') {
    const area = document.getElementById('message') as HTMLTextAreaElement;
    area.focus();
    area.setSelectionRange(area.value.length, area.value.length);
  } else if (hadListFocus) {
    list.focus({ preventScroll: true });
  }
}

let previewTimer: ReturnType<typeof setTimeout> | undefined;

/** IntelliJ's diff preview: follows the selection, the list keeps the focus (debounced for arrow keys). */
function preview(path: string): void {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => vscode.postMessage({ type: 'preview', path }), 120);
}

function onListKey(e: KeyboardEvent): void {
  const files = visibleFiles();
  if (files.length === 0) {
    return;
  }
  const from = lead ?? anchor;
  const current = from ? files.findIndex((f) => f.path === from) : -1;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const next = files[Math.min(files.length - 1, Math.max(0, current + (e.key === 'ArrowDown' ? 1 : -1)))];
    revealLead = true;
    if (e.shiftKey) {
      select(next.path, e);
    } else {
      selection = new Set([next.path]);
      anchor = next.path;
      lead = next.path;
      render();
      preview(next.path);
    }
  } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && files[current]?.status === 'M') {
    e.preventDefault();
    setExpanded(files[current].path, e.key === 'ArrowRight');
  } else if (e.key === ' ') {
    e.preventDefault();
    toggle([...selection]);
  } else if (e.key === 'Enter' && lead) {
    e.preventDefault();
    vscode.postMessage(files.find((f) => f.path === lead)?.status === 'C' ? { type: 'resolve', path: lead } : { type: 'diff', path: lead });
  } else if (e.key === 'a' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    selection = new Set(files.map((f) => f.path));
    render();
  }
}

window.addEventListener('message', (event: MessageEvent<ToCommitView>) => {
  const data = event.data;
  switch (data.type) {
    case 'state':
      applyNewState(data.state);
      render();
      break;
    case 'setMessage':
      message = data.message;
      persist();
      render();
      break;
    case 'amendTargets':
      amendTargets = data.targets;
      // A pick that is no longer in the branch (reset, rebase…): back to the last commit.
      if (amendTarget && !amendTargets.some((c) => c.hash === amendTarget)) {
        amendTarget = undefined;
      }
      persist();
      render();
      break;
    case 'parts':
      applyParts(data.path, data.parts);
      render();
      break;
    case 'committed':
      // What is left of the files committed in part waits for the user, like any other change.
      for (const path of partial.keys()) {
        checked.delete(path);
      }
      partial.clear();
      message = '';
      amend = false;
      amendTarget = undefined;
      persist();
      render();
      break;
    case 'busy':
      busy = data.busy;
      render();
      break;
    case 'focusMessage':
      document.getElementById('message')?.focus();
      break;
  }
});

vscode.postMessage({ type: 'ready' });
if (amend) {
  // Restored with Amend checked: the list of commits is needed again.
  vscode.postMessage({ type: 'amend', enabled: true, message });
}
