import * as vscode from 'vscode';
import { language, t } from '../i18n/i18n';
import { GitAction, GitCancelled } from './gitAction';
import type { ConsoleAction } from './gitLogProtocol';
import { type ActionState, formatDuration, progressOf } from './gitOutputLogic';

/** Actions kept for the console. */
const HISTORY = 50;
const REFRESH_MS = 100;
const RESULT_MS = 8000;
const FAILURE_MS = 20_000;
const MAX_STATUS = 60;

export interface ActionOptions<T> {
  /** In the background: only listed in the console. */
  silent?: boolean;
  /** What the status bar says once done, instead of the title. */
  done?: string;
  /** Whether the result tells that Git gave up and put everything back. */
  undone?: (result: T) => boolean;
}

/** The errors whose output the console has. */
const reported = new WeakSet<object>();
export const isInConsole = (error: unknown): boolean => typeof error === 'object' && error !== null && reported.has(error);

/**
 * What Git does for the user, live: the step in the status bar, with Show Details and Cancel, and the commands with
 * their output for the Console tab of the Git tool window. VS Code's progress notifications say neither.
 */
export class GitConsole implements vscode.Disposable {
  private actions: GitAction[] = [];
  private readonly message: vscode.StatusBarItem;
  private readonly details: vscode.StatusBarItem;
  private readonly cancel: vscode.StatusBarItem;
  private readonly changed = new vscode.EventEmitter<void>();
  /** Something new to show, at most every 100 ms while a command writes. */
  readonly onDidChange = this.changed.event;
  private refresh: NodeJS.Timeout | undefined;
  private clear: NodeJS.Timeout | undefined;
  private readonly disposables: vscode.Disposable[] = [this.changed];

  constructor(
    /** Whether a failed command only stopped on conflicts. */
    private readonly stoppedOnConflicts: () => Promise<boolean>,
  ) {
    const item = (id: string, name: string, priority: number, command?: string): vscode.StatusBarItem => {
      // The last ones on the left: their width changes all the time.
      const created = vscode.window.createStatusBarItem(`unintellij.gitAction.${id}`, vscode.StatusBarAlignment.Left, priority);
      created.name = name;
      created.command = command;
      this.disposables.push(created);
      return created;
    };
    this.message = item('message', t('Git Action'), -1000, 'unintellij.git.showConsole');
    this.details = item('details', t('Git Action: Show Details'), -1001, 'unintellij.git.showConsole');
    this.details.text = t('Show Details');
    this.details.tooltip = t('Show what Git does in the Console tab');
    this.cancel = item('cancel', t('Git Action: Cancel'), -1002, 'unintellij.git.cancelAction');
    this.cancel.text = `$(close) ${t('Cancel')}`;
    this.disposables.push(vscode.commands.registerCommand('unintellij.git.cancelAction', () => this.shown?.cancel()));
  }

  /** The action of the status bar: the last one still running. */
  private get shown(): GitAction | undefined {
    return this.actions.filter((a) => a.state === 'running' && !a.silent).at(-1);
  }

  /** Runs something the user asked of Git. Its failure is thrown again, for the caller to report. */
  async action<T>(title: string, run: () => Thenable<T>, { silent = false, done, undone }: ActionOptions<T> = {}): Promise<T> {
    const action = new GitAction(title, silent, () => this.schedule());
    // Fetches in the background would soon push everything else out: only the last one is kept.
    this.actions = [...this.actions.filter((a) => !silent || !a.silent || a.state === 'running'), action].slice(-HISTORY);
    this.update();
    try {
      const result = await action.within(run);
      this.end(action, undone?.(result) ? 'undone' : 'done', done);
      return result;
    } catch (error) {
      if (error instanceof GitCancelled) {
        action.note(t('Cancelled'));
        this.end(action, 'cancelled');
      } else if (await this.stoppedOnConflicts().catch(() => false)) {
        this.end(action, 'conflicts');
      } else {
        if (typeof error === 'object' && error !== null) {
          reported.add(error);
          if (!(error as { inConsole?: boolean }).inConsole) {
            action.note(error instanceof Error ? error.message : String(error), 'error');
          }
        }
        this.end(action, 'failed');
      }
      throw error;
    }
  }

  private end(action: GitAction, state: ActionState, done?: string): void {
    action.state = state;
    action.endedAt = Date.now();
    this.update();
    if (action.silent || this.shown) {
      return;
    }
    const time = formatDuration(action.endedAt - action.startedAt, language());
    const { title } = action;
    this.message.text = {
      done: done ? `${done} (${time})` : `$(check) ${t('{0}: done in {1}', title, time)}`,
      failed: `$(error) ${t('{0}: failed', title)}`,
      cancelled: `$(circle-slash) ${t('{0}: cancelled', title)}`,
      conflicts: `$(warning) ${t('{0}: stopped on conflicts', title)}`,
      undone: `$(warning) ${t('{0}: nothing was changed', title)}`,
      running: '',
    }[state];
    this.message.show();
    this.details.show();
    this.cancel.hide();
    clearTimeout(this.clear);
    this.clear = setTimeout(() => this.hide(), state === 'done' || state === 'cancelled' ? RESULT_MS : FAILURE_MS);
  }

  private schedule(): void {
    this.refresh ??= setTimeout(() => this.update(), REFRESH_MS);
  }

  private update(): void {
    clearTimeout(this.refresh);
    this.refresh = undefined;
    this.changed.fire();
    const { shown } = this;
    if (!shown) {
      return;
    }
    clearTimeout(this.clear);
    const step = stepOf(shown);
    this.message.text = `$(sync~spin) ${shown.title}${step ? `: ${step}` : '…'}`;
    this.message.show();
    this.details.show();
    if (shown.canCancel) {
      this.cancel.show();
    } else {
      this.cancel.hide();
    }
  }

  private hide(): void {
    this.message.hide();
    this.details.hide();
    this.cancel.hide();
  }

  /** The text of the status bar, for the tests. */
  get status(): string {
    return this.message.text;
  }

  /** For the Console tab: what changed since the last call, or everything. */
  take(all = false): ConsoleAction[] {
    return this.actions.map((action) => ({
      id: action.id,
      title: action.title,
      silent: action.silent,
      state: action.state,
      time: new Date(action.startedAt).toLocaleTimeString(language()),
      duration: action.endedAt === undefined ? undefined : formatDuration(action.endedAt - action.startedAt, language()),
      canCancel: action.canCancel,
      ...action.output.take(all),
    }));
  }

  cancelAction(id: number): void {
    this.actions.find((a) => a.id === id)?.cancel();
  }

  dispose(): void {
    clearTimeout(this.refresh);
    clearTimeout(this.clear);
    this.disposables.forEach((d) => d.dispose());
  }
}

/** The percentage of the step under way, else the last line written: that of a hook, for a commit. */
function stepOf(action: GitAction): string | undefined {
  const last = action.output.last;
  if (last?.kind !== 'output') {
    return undefined;
  }
  const progress = progressOf(last.text);
  if (progress) {
    return `${t(progress.step)} ${progress.percent} %`;
  }
  const text = last.text.trim().replace(/\$\(/g, '( ');
  return text.length > MAX_STATUS ? `${text.slice(0, MAX_STATUS)}…` : text;
}
