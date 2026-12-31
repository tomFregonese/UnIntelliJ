/** What Git commands write, for the console of the Git tool window. Pure: no `vscode` import. */

/** `conflicts`: stopped for the user to resolve them. `undone`: Git could not do it, and all is as before. */
export type ActionState = 'running' | 'done' | 'failed' | 'cancelled' | 'conflicts' | 'undone';

export type LineKind = 'command' | 'output' | 'info' | 'error';

export interface OutputLine {
  kind: LineKind;
  text: string;
}

/** The lines from `from` on (counted from the start of the action) take the place of the ones there were. */
export interface LineChanges {
  from: number;
  lines: OutputLine[];
}

/** Lines kept for an action: a hook that runs a build can write a lot. */
export const MAX_LINES = 5000;

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[A-Za-z]/g;
/** `https://user:token@host`: the credentials some remotes have in their address. */
const CREDENTIALS = /(\w+:\/\/)[^\s/@]+@/g;

const clean = (text: string): string => text.replace(ANSI, '').replace(CREDENTIALS, '$1').trimEnd();

/** Output as a terminal would leave it: a progress line only has its last state. */
export function settled(output: string): string {
  return output
    .split('\n')
    .map((line) => clean(line.split('\r').filter((part) => part.trim()).at(-1) ?? ''))
    .join('\n')
    .trim();
}

interface Stream {
  /** The line being written, if any. */
  line: OutputLine | undefined;
  text: string;
  /** A carriage return came: what follows overwrites the line. */
  returned: boolean;
}

/** The lines of an action, as its commands write them. */
export class OutputLines {
  private lines: OutputLine[] = [];
  /** How many of the oldest lines are gone. */
  private gone = 0;
  private changedFrom: number | undefined;
  private readonly streams = new Map<string, Stream>();

  add(kind: LineKind, text: string): OutputLine {
    const line = { kind, text: clean(text) };
    this.lines.push(line);
    this.changed(this.gone + this.lines.length - 1);
    if (this.lines.length > MAX_LINES) {
      const extra = this.lines.length - MAX_LINES;
      this.lines.splice(0, extra);
      this.gone += extra;
    }
    return line;
  }

  /** Text of a stream, cut anywhere. */
  write(name: 'stdout' | 'stderr', chunk: string): void {
    const stream = this.streams.get(name) ?? { line: undefined, text: '', returned: false };
    this.streams.set(name, stream);
    for (const part of chunk.match(/[\r\n]|[^\r\n]+/g) ?? []) {
      if (part === '\n') {
        if (!stream.line) {
          this.add('output', '');
        }
        Object.assign(stream, { line: undefined, text: '', returned: false });
      } else if (part === '\r') {
        stream.returned = true;
      } else {
        stream.text = stream.returned ? part : stream.text + part;
        stream.returned = false;
        if (stream.line) {
          stream.line.text = clean(stream.text);
          this.changed(this.gone + this.lines.lastIndexOf(stream.line));
        } else {
          stream.line = this.add('output', stream.text);
        }
      }
    }
  }

  /** The next command starts on a new line, whatever the last one left. */
  endStreams(): void {
    this.streams.clear();
  }

  get last(): OutputLine | undefined {
    for (let i = this.lines.length - 1; i >= 0; i--) {
      if (this.lines[i].text !== '') {
        return this.lines[i];
      }
    }
    return undefined;
  }

  private changed(index: number): void {
    this.changedFrom = Math.min(this.changedFrom ?? index, index);
  }

  /** What changed since the last call; everything with `all`. */
  take(all = false): LineChanges {
    const end = this.gone + this.lines.length;
    const from = all ? this.gone : Math.max(this.gone, this.changedFrom ?? end);
    this.changedFrom = undefined;
    return { from, lines: this.lines.slice(from - this.gone).map((line) => ({ ...line })) };
  }
}

export interface Progress {
  step: string;
  percent: number;
}

/** `Writing objects:  64% (16/25)`, `remote: Compressing objects: …`, `Rebasing (2/7)`. */
export function progressOf(line: string): Progress | undefined {
  const counted = /^(?:remote: )?([A-Z][A-Za-z ]+):\s+(\d+)% /.exec(line);
  if (counted) {
    return { step: counted[1], percent: Number(counted[2]) };
  }
  const rebasing = /^Rebasing \((\d+)\/(\d+)\)/.exec(line);
  return rebasing ? { step: 'Rebasing', percent: Math.round((100 * Number(rebasing[1])) / Number(rebasing[2])) } : undefined;
}

/** Where the subcommand is, after the options of git itself. */
function subcommandIndex(args: readonly string[]): number {
  let i = 0;
  while (args[i]?.startsWith('-')) {
    i += args[i] === '-c' || args[i] === '-C' ? 2 : 1;
  }
  return i;
}

export function subcommand(args: readonly string[]): string {
  return args[subcommandIndex(args)] ?? '';
}

const CHANGING = new Set(['add', 'branch', 'checkout', 'cherry-pick', 'commit', 'fetch', 'merge', 'pull', 'push', 'rebase', 'reset', 'revert', 'rm', 'stash', 'tag', 'update-ref']);

/** Whether a command does something, rather than read what an action needs to know. */
export function changesSomething(args: readonly string[]): boolean {
  const at = subcommandIndex(args);
  const [command, first = ''] = args.slice(at);
  if (command === 'stash') {
    return first !== 'list' && first !== 'create';
  }
  return CHANGING.has(command) && !(command === 'branch' && first === '-r');
}

/** Stopped at any time, these leave the branch and the files as they were. */
export function canStop(args: readonly string[]): boolean {
  return ['push', 'fetch', 'commit'].includes(subcommand(args));
}

/** Git only tells its progress to a terminal, unless asked. */
export function withProgress(args: readonly string[]): string[] {
  const at = subcommandIndex(args);
  return ['push', 'fetch', 'pull', 'checkout', 'merge'].includes(args[at]) ? [...args.slice(0, at + 1), '--progress', ...args.slice(at + 1)] : [...args];
}

const MAX_COMMAND = 400;

export function commandLine(args: readonly string[]): string {
  const line = ['git', ...args.map((arg) => (/^[\w@%+=:,./{}~^-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '\\"')}"`))].join(' ');
  return line.length > MAX_COMMAND ? `${line.slice(0, MAX_COMMAND)}…` : line;
}

/** Git could not sign in by itself: VS Code's Git extension can, with its own accounts and questions. */
export function needsSignIn(output: string): boolean {
  return /could not read (?:username|password)|terminal prompts disabled|authentication failed|invalid username or|permission denied \(|host key verification failed|requested URL returned error: 40[13]/i.test(output);
}

/** `0.5 s`, `12 s`, `1 min 05 s`. */
export function formatDuration(ms: number, language: string): string {
  if (ms < 9950) {
    return `${(ms / 1000).toLocaleString(language, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} s`;
  }
  const seconds = Math.round(ms / 1000);
  return seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${String(seconds % 60).padStart(2, '0')} s`;
}
