/** Commits on the left, the files and message of the selected one on the right: Push Commits and Compare Branches. */
import { t } from '../i18n/i18n';
import type { FromCommitPane, PaneCommit, PaneDetails, PaneFile, PaneSide } from '../vcs/commitPaneProtocol';
import { h } from './results/dom';

const icons = document.body.dataset.icons ?? '';

export const count = (n: number, one: string, several: string): string => (n === 1 ? t(one) : t(several, n));

/** How many commits a list has, and shows when that is less. */
export const listed = (shown: number, all: number): string => (shown < all ? t('{0} of {1} commits', shown, all) : count(all, '1 commit', '{0} commits'));

export class CommitPane {
  /** Its rows, of class `row`, are the commits (`data-hash`), and one for all of them (an empty `data-hash`). */
  readonly list = h('div', { className: 'commits', role: 'listbox', tabindex: '0' });
  private readonly files = h('div', { className: 'files', role: 'listbox', tabindex: '0' });
  private readonly side = h('div', { className: 'details' });
  readonly element = h('div', { className: 'split' }, this.list, this.side);
  private commits: readonly PaneCommit[] = [];
  private details: PaneDetails | undefined;
  private selected: string | undefined;
  /** The list that the user asked more commits of. */
  private asked: PaneSide | undefined;
  /** The list the user was in. */
  private last = this.list;

  constructor(
    private readonly post: (message: FromCommitPane) => void,
    /** What the row for all the commits shows. */
    private readonly all: string,
  ) {
    this.list.addEventListener('focus', () => (this.last = this.list));
    this.files.addEventListener('focus', () => {
      this.last = this.files;
      if (!this.files.querySelector('.selected')) {
        this.selectFile(0);
      }
    });
  }

  /** Back to the list the user was in: a page that VS Code focuses again has nothing focused. */
  focus(): void {
    if (document.activeElement === document.body) {
      (this.last.isConnected ? this.last : this.list).focus();
    }
  }

  /** The rows of the list have changed. */
  update(commits: readonly PaneCommit[]): void {
    this.commits = commits;
    this.mark();
    // The button was replaced: the next one takes the keyboard, and the list stays where it is.
    if (document.activeElement === document.body) {
      this.list.querySelector<HTMLElement>(`.more[data-side="${this.asked}"]`)?.focus({ preventScroll: true });
    }
    this.asked = undefined;
  }

  /** The end of a list that has more commits. */
  moreButton(side: PaneSide): HTMLElement {
    // Not disabled while it loads: it would lose the keyboard, and Enter would go to the page.
    const onClick = (): void => {
      if (button.getAttribute('aria-disabled') !== 'true') {
        button.setAttribute('aria-disabled', 'true');
        this.asked = side;
        this.post({ type: 'more', side });
      }
    };
    const button = h('button', { className: 'more', 'data-side': String(side), onClick }, t('Load more commits'));
    return button;
  }

  /** Selects a commit, or all of them, and asks for its files even if it was selected already. */
  load(hash: string | undefined): void {
    this.selected = this.commits.find((c) => c.hash === hash)?.hash;
    this.details = undefined;
    this.post({ type: 'select', hash: this.selected });
    this.renderDetails();
    this.mark();
    this.list.querySelector('.row.selected')?.scrollIntoView({ block: 'nearest' });
  }

  select(hash: string | undefined): void {
    if (hash !== this.selected) {
      this.load(hash);
    }
  }

  get selection(): string | undefined {
    return this.selected;
  }

  /** Those of a commit left meanwhile are dropped. */
  receive(details: PaneDetails): void {
    if (details.hash === this.selected) {
      this.details = details;
      this.renderDetails();
    }
  }

  /** The keys of the two lists. False for a key that is not theirs. */
  key(key: string): boolean {
    const inFiles = document.activeElement === this.files;
    const rows = [...(inFiles ? this.files : this.list).querySelectorAll<HTMLElement>(inFiles ? '.file' : '.row')];
    const at = rows.findIndex((r) => r.classList.contains('selected'));
    const go = (to: number) => () => {
      if (rows[to]) {
        if (inFiles) {
          this.selectFile(to);
        } else {
          this.select(rows[to].dataset.hash || undefined);
        }
      }
    };
    const actions: Record<string, (() => void) | false> = {
      ArrowDown: go(Math.min(rows.length - 1, at + 1)),
      ArrowUp: go(Math.max(0, at - 1)),
      Home: go(0),
      End: go(rows.length - 1),
      ArrowRight: !inFiles && (() => this.files.focus()),
      ArrowLeft: inFiles && (() => this.list.focus()),
      Enter: inFiles && (() => rows[at]?.click()),
    };
    const action = actions[key];
    if (action) {
      action();
    }
    return Boolean(action);
  }

  private mark(): void {
    for (const row of this.list.querySelectorAll<HTMLElement>('.row')) {
      markRow(row, row.dataset.hash === (this.selected ?? ''));
    }
  }

  private selectFile(index: number): void {
    this.files.querySelectorAll<HTMLElement>('.file').forEach((row, i) => markRow(row, i === index));
    this.files.querySelector('.selected')?.scrollIntoView({ block: 'nearest' });
  }

  private fileRow(file: PaneFile, index: number): HTMLElement {
    const slash = file.path.lastIndexOf('/');
    const onClick = (): void => {
      this.selectFile(index);
      this.post({ type: 'openDiff', hash: this.selected, file: { status: file.status, path: file.path, oldPath: file.oldPath } });
    };
    return h(
      'div',
      { className: 'file', role: 'option', title: file.oldPath ? `${file.oldPath} → ${file.path}` : file.path, onClick },
      h('img', { className: 'file-icon dark', src: `${icons}/${file.icon.dark}`, alt: '' }),
      h('img', { className: 'file-icon light', src: `${icons}/${file.icon.light}`, alt: '' }),
      h('span', { className: `name status-${file.status}` }, file.path.slice(slash + 1)),
      h('span', { className: 'dim dir' }, slash < 0 ? '' : file.path.slice(0, slash)),
    );
  }

  private renderDetails(): void {
    const { details } = this;
    const commit = this.commits.find((c) => c.hash === this.selected);
    if (!details) {
      this.side.replaceChildren(h('div', { className: 'section' }, t('Loading…')));
      return;
    }
    const changed = count(details.files.length, '1 changed file', '{0} changed files');
    this.files.replaceChildren(...details.files.map((file, index) => this.fileRow(file, index)));
    this.side.replaceChildren(
      h('div', { className: 'section' }, commit ? changed : `${this.all} · ${changed}`),
      this.files,
      ...(commit ? [h('div', { className: 'message' }, details.message ?? commit.subject), h('div', { className: 'dim meta' }, `${commit.hash.slice(0, 8)} · ${commit.author} · ${commit.date}`)] : []),
    );
  }
}

function markRow(row: HTMLElement, on: boolean): void {
  row.classList.toggle('selected', on);
  row.setAttribute('aria-selected', String(on));
}
