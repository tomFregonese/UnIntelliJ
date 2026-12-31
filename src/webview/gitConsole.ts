/** Console tab of the Git tool window: the commands of the Git actions and their output, live. Runs in the webview. */
import type { ConsoleAction, FromGitLog } from '../vcs/gitLogProtocol';
import { MAX_LINES, type OutputLine } from '../vcs/gitOutputLogic';
import { t } from '../i18n/i18n';

/** How long the output of an action that went well stays, when nobody is reading it. */
export const HIDE_AFTER_MS = 4000;

interface Shown {
  section: HTMLElement;
  head: HTMLElement;
  lines: HTMLElement;
  /** The number of the first line still there. */
  first: number;
  state: ConsoleAction['state'];
}

const el = (tag: string, className: string, text = ''): HTMLElement => Object.assign(document.createElement(tag), { className, textContent: text });

/** The tab is only there while it is of use: it goes away by itself after an action, unless it is being read. */
export class ConsoleTab {
  private readonly tabs = document.getElementById('tabs')!;
  private readonly page = document.getElementById('console')!;
  private readonly log = document.getElementById('app')!;
  private readonly actions = new Map<number, Shown>();
  private open = false;
  private reading = false;
  private hideTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly post: (message: FromGitLog) => void) {
    for (const event of ['mousedown', 'wheel', 'keydown']) {
      this.page.addEventListener(event, () => (this.reading = true), { passive: true });
    }
  }

  receive(actions: readonly ConsoleAction[], open: boolean): void {
    if (open) {
      clearTimeout(this.hideTimer);
      this.actions.clear();
      this.page.replaceChildren();
      this.reading = false;
      this.open = true;
      this.select('console');
    } else if (!this.open) {
      return;
    }
    const atEnd = open || this.page.scrollHeight - this.page.scrollTop - this.page.clientHeight < 30;
    let finished = false;
    for (const action of actions) {
      finished = this.show(action) || finished;
    }
    if (actions.length === 0) {
      this.page.replaceChildren(el('div', 'empty', t('Git did nothing yet in this window.')));
    } else {
      this.page.querySelector('.empty')?.remove();
    }
    if (atEnd) {
      this.page.scrollTop = this.page.scrollHeight;
    }
    if (this.running) {
      clearTimeout(this.hideTimer);
    } else if (finished) {
      clearTimeout(this.hideTimer);
      this.hideTimer = setTimeout(() => !this.reading && this.hide(), HIDE_AFTER_MS);
    }
  }

  private get running(): boolean {
    return [...this.actions.values()].some((a) => a.state === 'running');
  }

  /** True when the action has just gone well, under the user's eyes. */
  private show(action: ConsoleAction): boolean {
    let shown = this.actions.get(action.id);
    const before = shown?.state;
    if (!shown) {
      shown = { section: el('section', 'action'), head: el('div', 'action-head'), lines: el('div', 'lines'), first: action.from, state: action.state };
      shown.section.append(shown.head, shown.lines);
      this.actions.set(action.id, shown);
      this.page.append(shown.section);
    }
    shown.state = action.state;
    this.showHead(shown.head, action);
    this.showLines(shown, action.from, action.lines);
    return before === 'running' && action.state === 'done' && !action.silent;
  }

  private showHead(head: HTMLElement, { id, title, state, time, duration, canCancel }: ConsoleAction): void {
    const label = { running: t('Running…'), done: '', failed: t('Failed'), cancelled: t('Cancelled'), conflicts: t('Stopped on conflicts'), undone: t('Nothing was changed') }[state];
    const icon = { running: 'refresh', done: 'check', failed: 'close', cancelled: 'debug-stop', conflicts: undefined, undone: undefined }[state];
    const key = [title, state, canCancel].join('\n');
    if (head.dataset.key === key) {
      return;
    }
    head.dataset.key = key;
    head.className = `action-head ${state}`;
    head.replaceChildren(icon ? el('span', `icon icon-${icon}`) : el('span', 'icon-warning', '!'), el('span', 'action-title', title), el('span', 'action-info', [label, time, duration].filter(Boolean).join(' · ')));
    if (canCancel) {
      const cancel = el('button', 'action-cancel', t('Cancel'));
      cancel.addEventListener('click', () => this.post({ type: 'cancelAction', id }));
      head.append(cancel);
    }
  }

  private showLines(shown: Shown, from: number, lines: readonly OutputLine[]): void {
    const { children } = shown.lines;
    while (children.length > 0 && shown.first + children.length > from) {
      shown.lines.lastElementChild!.remove();
    }
    if (children.length === 0) {
      shown.first = from;
    }
    shown.lines.append(...lines.map(({ kind, text }) => el('div', `line ${kind}`, text)));
    while (children.length > MAX_LINES) {
      shown.lines.firstElementChild!.remove();
      shown.first++;
    }
  }

  private select(tab: 'log' | 'console'): void {
    const button = (name: 'log' | 'console', label: string): HTMLElement => {
      const created = el('button', `page-tab${name === tab ? ' active' : ''}`, label);
      created.addEventListener('click', () => (name === 'console' || this.running ? this.select(name) : this.hide()));
      return created;
    };
    this.tabs.replaceChildren(button('log', t('Log')), button('console', t('Console')));
    this.tabs.hidden = false;
    this.page.hidden = tab !== 'console';
    this.log.classList.toggle('behind', tab === 'console');
  }

  /** Back to the log alone. */
  private hide(): void {
    clearTimeout(this.hideTimer);
    this.open = false;
    this.tabs.hidden = true;
    this.page.hidden = true;
    this.log.classList.remove('behind');
    this.post({ type: 'consoleClosed' });
  }
}
