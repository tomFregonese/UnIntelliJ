import { AsyncLocalStorage } from 'node:async_hooks';
import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import type { GitResult } from './gitCli';
import { type ActionState, canStop, commandLine, OutputLines, settled, withProgress } from './gitOutputLogic';

/** The user stopped the action: nothing to report. */
export class GitCancelled extends Error {
  constructor() {
    super('Cancelled');
  }
}

export interface GitCommand {
  gitPath: string;
  cwd: string;
  args: readonly string[];
  env?: Record<string, string>;
  input?: string;
}

const current = new AsyncLocalStorage<GitAction>();

/** The action whose code is running, while it is under way. */
export function currentAction(): GitAction | undefined {
  const action = current.getStore();
  return action?.state === 'running' ? action : undefined;
}

let lastId = 0;

/** Something the user asked of Git (a push, a checkout…): the commands it takes, and what they write as they write it. */
export class GitAction {
  readonly id = ++lastId;
  readonly startedAt = Date.now();
  readonly output = new OutputLines();
  state: ActionState = 'running';
  endedAt: number | undefined;
  private child: ChildProcess | undefined;
  private stoppable = false;
  private stopped = false;

  constructor(
    readonly title: string,
    /** In the background: not shown while it runs. */
    readonly silent: boolean,
    private readonly onOutput: () => void,
  ) {}

  /** Runs code whose Git commands are part of the action. */
  within<T>(run: () => Thenable<T>): Promise<T> {
    return current.run(this, async () => run());
  }

  get canCancel(): boolean {
    return this.state === 'running' && this.stoppable && !this.stopped;
  }

  cancel(): void {
    if (this.canCancel && this.child) {
      this.stopped = true;
      stop(this.child);
      this.onOutput();
    }
  }

  note(text: string, kind: 'info' | 'error' = 'info'): void {
    this.output.add(kind, text);
    this.onOutput();
  }

  /** No time limit: a hook or a big checkout takes the time it takes, and the user sees it. */
  run({ gitPath, cwd, args: asked, env, input }: GitCommand): Promise<GitResult> {
    const args = withProgress(asked);
    this.output.add('command', commandLine(asked));
    this.onOutput();
    return new Promise((resolve, reject) => {
      const child = spawn(gitPath, args, {
        cwd,
        // A group of its own, to stop the hooks and the programs that Git runs with it.
        detached: process.platform !== 'win32',
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
        // UTF-8 like VS Code's Git extension: hooks inherit it.
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_PAGER: 'cat', LANGUAGE: 'en', LC_ALL: 'en_US.UTF-8', LANG: 'en_US.UTF-8', ...env },
      });
      this.child = child;
      this.stoppable = canStop(asked);
      const texts = { stdout: '', stderr: '' };
      for (const name of ['stdout', 'stderr'] as const) {
        const decoder = new StringDecoder('utf8');
        child[name].on('data', (data: Buffer) => {
          const text = decoder.write(data);
          texts[name] += text;
          this.output.write(name, text);
          this.onOutput();
        });
      }
      const finish = (code: number | null, failure?: Error): void => {
        if (this.child !== child) {
          return;
        }
        this.child = undefined;
        this.stoppable = false;
        this.output.endStreams();
        const stderr = settled(texts.stderr);
        if (this.stopped && code !== 0) {
          reject(new GitCancelled());
        } else if (code === 0) {
          resolve({ stdout: texts.stdout, stderr });
        } else {
          const stdout = settled(texts.stdout);
          const message = stderr || stdout || failure?.message || `git ${asked.join(' ')}: exit code ${code}`;
          reject(Object.assign(new Error(message), { stderr, stdout, gitArgs: [...asked], exitCode: code, inConsole: stderr !== '' || stdout !== '' }));
        }
      };
      child.on('error', (error) => finish(null, error));
      child.on('close', (code) => finish(code));
      // Something left behind by a hook may keep the output open.
      child.on('exit', (code) => this.stopped && finish(code));
      child.stdin.on('error', () => undefined); // git may exit without reading it all: its own error is the one to report
      child.stdin.end(input);
    });
  }
}

function stop(child: ChildProcess): void {
  if (child.pid === undefined) {
    return;
  }
  if (process.platform === 'win32') {
    execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => undefined);
    return;
  }
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    // Just ended.
  }
}
