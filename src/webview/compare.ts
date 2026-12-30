/** Compare Branches tab (runs in the webview), after IntelliJ's: the commits that only one of two branches has, and their whole difference. */
import { setLanguage, t, type Language } from '../i18n/i18n';
import type { PaneCommit } from '../vcs/commitPaneProtocol';
import type { CompareState, FromComparePage, ToComparePage } from '../vcs/compareProtocol';
import { CommitPane } from './commitPane';
import { h } from './results/dom';

setLanguage((document.body.dataset.lang as Language | undefined) ?? 'en');

declare function acquireVsCodeApi(): { postMessage(message: FromComparePage): void };
const vscode = acquireVsCodeApi();

let state: CompareState | undefined;

const pane = new CommitPane((message) => vscode.postMessage(message), t('Total difference'));
const total = h('div', { className: 'row total', role: 'option', 'data-hash': '', onClick: () => pane.select(undefined) });
const sides = ([0, 1] as const).map((side) => ({ side, title: h('div', { className: 'section' }), rows: h('div', { className: 'rows' }) }));
pane.list.append(total, ...sides.map(({ title, rows }) => h('div', { className: 'side', role: 'group' }, title, rows)));
document.getElementById('app')!.append(pane.element);

function commitRow(commit: PaneCommit): HTMLElement {
  return h(
    'div',
    { className: 'row commit', role: 'option', 'data-hash': commit.hash, title: commit.subject, onClick: () => pane.select(commit.hash) },
    h('span', { className: 'icon icon-git-commit' }),
    h('span', { className: 'subject' }, commit.subject),
    h('span', { className: 'dim author' }, commit.author),
    h('span', { className: 'dim date' }, commit.date),
    h('span', { className: 'dim hash' }, commit.hash.slice(0, 8)),
  );
}

function moreButton(side: 0 | 1): HTMLElement {
  const button = h('button', { className: 'more', onClick: () => {
    button.disabled = true;
    vscode.postMessage({ type: 'more', side });
  } }, t('Load more commits'));
  return button;
}

function render(s: CompareState): void {
  const [branch, current] = s.sides.map((side) => side.branch);
  total.replaceChildren(h('span', { className: 'icon icon-git-branch' }), h('span', { className: 'subject' }, h('b', {}, t('Total difference')), ` ${current} → ${branch}`));
  for (const { side, title, rows } of sides) {
    const { commits, total: all } = s.sides[side];
    const listed = commits.length < all ? t('{0} of {1} commits', commits.length, all) : all === 1 ? t('1 commit') : t('{0} commits', all);
    title.textContent = `${t('In \'{0}\' but not in \'{1}\'', s.sides[side].branch, s.sides[1 - side].branch)} · ${listed}`;
    rows.replaceChildren(...commits.map(commitRow), ...(commits.length < all ? [moreButton(side)] : []));
  }
  pane.update(s.sides.flatMap(({ commits }) => commits));
}

window.addEventListener('message', ({ data }: MessageEvent<ToComparePage>) => {
  if (data.type === 'details') {
    pane.receive(data);
    return;
  }
  if (data.type === 'state') {
    state = data;
    render(state);
    pane.load(pane.selection);
  } else if (state) {
    state.sides[data.side].commits.push(...data.commits);
    render(state);
  }
  pane.focus();
});

document.addEventListener('keydown', (event) => {
  if (!event.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey && pane.key(event.key)) {
    event.preventDefault();
    event.stopPropagation();
  }
});

window.addEventListener('focus', () => pane.focus());
vscode.postMessage({ type: 'ready' });
