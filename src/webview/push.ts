/** Push Commits window (runs in the webview): IntelliJ's dialog, the commits on the left, their files on the right. */
import { setLanguage, t, type Language } from '../i18n/i18n';
import type { FromPushPage, PushCommit, PushDetails, PushFile, PushState, ToPushPage } from '../vcs/pushProtocol';
import type { PageMessage } from '../window/pageMessage';
import { h } from './results/dom';

setLanguage((document.body.dataset.lang as Language | undefined) ?? 'en');

declare function acquireVsCodeApi(): { postMessage(message: FromPushPage | PageMessage): void };
const vscode = acquireVsCodeApi();
const icons = document.body.dataset.icons ?? '';

let state: PushState | undefined;
let details: PushDetails | undefined;
/** The row selected: the branch (all its outgoing commits), or a commit. */
let selected: string | undefined;

const app = document.getElementById('app')!;
const list = h('div', { className: 'commits', role: 'listbox', tabindex: '0' });
const side = h('div', { className: 'details' });
const notes = h('div', { className: 'notes' });
const buttons = h('div', { className: 'buttons' });
app.append(notes, h('div', { className: 'split' }, list, side), buttons);

const count = (n: number, one: string, several: string): string => (n === 1 ? t(one) : t(several, n));

function select(hash: string | undefined): void {
  if (hash !== selected) {
    selected = hash;
    details = undefined;
    vscode.postMessage({ type: 'select', hash });
    renderDetails();
  }
  for (const row of list.querySelectorAll<HTMLElement>('.row')) {
    const on = row.dataset.hash === (hash ?? '');
    row.classList.toggle('selected', on);
    row.setAttribute('aria-selected', String(on));
    if (on) {
      row.scrollIntoView({ block: 'nearest' });
    }
  }
}

function commitRow(commit: PushCommit, known: string): HTMLElement {
  return h(
    'div',
    { className: `row commit${commit.known ? ' known' : ''}`, role: 'option', 'data-hash': commit.hash, title: `${commit.hash.slice(0, 8)} · ${commit.author} · ${commit.relativeDate}`, onClick: () => select(commit.hash) },
    h('span', { className: 'icon icon-git-commit' }),
    h('span', { className: 'subject' }, commit.subject),
    commit.known && h('span', { className: 'tag' }, known),
    h('span', { className: 'dim date' }, commit.relativeDate),
  );
}

function remoteChoice(remote: string, remotes: string[]): HTMLElement {
  const onChange = ({ target }: Event): void => {
    // What is shown is about the former remote: nothing is pushed until the new state comes.
    buttons.querySelectorAll<HTMLButtonElement>('.push, .force').forEach((button) => (button.disabled = true));
    vscode.postMessage({ type: 'remote', remote: (target as HTMLSelectElement).value });
  };
  return h('select', { title: t('Push to remote'), 'aria-label': t('Push to remote'), onChange }, ...remotes.map((name) => h('option', { value: name, selected: name === remote }, name)));
}

function renderState(s: PushState): void {
  const target = h('span', { className: 'target' }, s.choices ? remoteChoice(s.remote, s.choices.map((c) => c.remote)) : s.remote, ` : ${s.branch}`);
  const mine = s.outgoing.filter((c) => !c.known).length;
  list.replaceChildren(
    h('div', { className: 'row branch', role: 'option', 'data-hash': '', onClick: () => select(undefined) }, h('span', { className: 'icon icon-git-branch' }), h('b', {}, s.branch), ' → ', target, s.isNew && h('span', { className: 'tag new' }, t('New'))),
    ...s.outgoing.map((c) => commitRow(c, t('on {0}', s.remote))),
    ...(s.more ? [h('div', { className: 'section' }, t('Only the first {0} are listed', s.outgoing.length))] : []),
    ...(s.outgoing.length === 0 ? [h('div', { className: 'section' }, t('Nothing to push'))] : []),
    ...(s.incoming.length ? [h('div', { className: 'section' }, t('Only on {0}', `${s.remote}/${s.branch}`)), ...s.incoming.map((c) => commitRow(c, t('same change in yours')))] : []),
  );
  const lost = s.incoming.filter((c) => !c.known).length;
  const remoteBranch = `${s.remote}/${s.branch}`;
  const note = (text: string, warning = false): HTMLElement => h('div', { className: `note${warning ? ' warning' : ''}` }, text);
  notes.replaceChildren(
    ...(s.outgoing.length > mine ? [note(t('New commits: {0} of {1}. The others are already on {2}, in another branch.', mine, s.outgoing.length, s.remote))] : []),
    ...(s.incoming.length > 0
      ? [
          note(
            `${t('{0} has commits that your branch does not ({1}): Push will be refused, Force Push removes them.', remoteBranch, s.incoming.length)} ${lost === 0 ? t('Your branch has the same changes: nothing is lost.') : t('Changes that your branch does not have: {0} of them.', lost)}`,
            true,
          ),
        ]
      : []),
    ...(s.follows ? [note(t('The arrows beside the branch name compare it with {0}, the branch it follows.', s.follows))] : []),
  );
  const nothing = s.outgoing.length === 0;
  buttons.replaceChildren(
    h('span', { className: 'dim summary' }, nothing ? t('Nothing to push') : count(s.outgoing.length, '1 commit to push', '{0} commits to push')),
    h('button', { className: 'secondary', onClick: () => vscode.postMessage({ type: 'close' }) }, t('Cancel')),
    h('button', { className: 'secondary force', disabled: nothing && s.incoming.length === 0, title: t('git push --force-with-lease: refused if the remote branch has changed since the last fetch'), onClick: () => vscode.postMessage({ type: 'force' }) }, t('Force Push (with lease)')),
    h('button', { className: 'push', disabled: nothing && !s.isNew, onClick: () => vscode.postMessage({ type: 'push' }) }, t('Push')),
  );
}

function fileRow(file: PushFile): HTMLElement {
  const slash = file.path.lastIndexOf('/');
  return h(
    'div',
    { className: 'file', title: file.oldPath ? `${file.oldPath} → ${file.path}` : file.path, onClick: () => vscode.postMessage({ type: 'openDiff', hash: selected, file: { status: file.status, path: file.path, oldPath: file.oldPath } }) },
    h('img', { className: 'file-icon dark', src: `${icons}/${file.icon.dark}`, alt: '' }),
    h('img', { className: 'file-icon light', src: `${icons}/${file.icon.light}`, alt: '' }),
    h('span', { className: `name status-${file.status}` }, file.path.slice(slash + 1)),
    h('span', { className: 'dim dir' }, slash < 0 ? '' : file.path.slice(0, slash)),
  );
}

function renderDetails(): void {
  const commit = [...(state?.outgoing ?? []), ...(state?.incoming ?? [])].find((c) => c.hash === selected);
  if (!details) {
    side.replaceChildren(h('div', { className: 'section' }, t('Loading…')));
    return;
  }
  side.replaceChildren(
    h('div', { className: 'section' }, commit ? count(details.files.length, '1 changed file', '{0} changed files') : `${t('All commits')} · ${count(details.files.length, '1 changed file', '{0} changed files')}`),
    h('div', { className: 'files' }, ...details.files.map(fileRow)),
    ...(commit ? [h('div', { className: 'message' }, details.message ?? commit.subject), h('div', { className: 'dim meta' }, `${commit.hash.slice(0, 8)} · ${commit.author} · ${commit.relativeDate}`)] : []),
  );
}

window.addEventListener('message', ({ data }: MessageEvent<ToPushPage>) => {
  if (data.type === 'state') {
    state = data;
    renderState(data);
    selected = [...data.outgoing, ...data.incoming].find((c) => c.hash === data.selected)?.hash;
    details = undefined;
    vscode.postMessage({ type: 'select', hash: selected });
    renderDetails();
    select(selected);
    list.focus();
  } else if (data.hash === selected) {
    details = data;
    renderDetails();
  }
});

document.addEventListener('keydown', (event) => {
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) {
    return;
  }
  if (document.activeElement instanceof HTMLSelectElement && event.key !== 'Escape') {
    return; // its own keys
  }
  const rows = [...list.querySelectorAll<HTMLElement>('.row')];
  const at = rows.findIndex((r) => r.classList.contains('selected'));
  const go = (to: number) => () => rows[to] && select(rows[to].dataset.hash || undefined);
  const inList = !(document.activeElement instanceof HTMLButtonElement);
  const actions: Record<string, (() => void) | false> = {
    ArrowDown: go(Math.min(rows.length - 1, at + 1)),
    ArrowUp: go(Math.max(0, at - 1)),
    Home: go(0),
    End: go(rows.length - 1),
    // The dialog's default button, as in IntelliJ; a focused button takes Enter itself.
    Enter: inList && (() => buttons.querySelector<HTMLButtonElement>('.push')?.click()),
    Escape: () => vscode.postMessage({ type: 'close' }),
  };
  const action = actions[event.key];
  if (action) {
    event.preventDefault();
    event.stopPropagation();
    action();
  }
});

window.addEventListener('focus', () => document.activeElement === document.body && list.focus());
// Only once it is drawn: the size it opens with is the one kept.
let resizes = 0;
new ResizeObserver(() => resizes++ > 0 && vscode.postMessage({ type: 'size', width: window.innerWidth, height: window.innerHeight })).observe(document.documentElement);
vscode.postMessage({ type: 'ready' });
