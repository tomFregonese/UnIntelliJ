import { ChildProcess, spawn, SpawnOptions } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { parsePom } from '../maven/pomLogic';
import { findWrapper } from '../maven/wrapper';
import { CLASSPATH_FILE, classpathArguments, classpathMavenArgs, DEBUG_PORT, javaArguments, javaExecutable, reactorRoot, readClasspath, shellLine } from './javaLaunchLogic';
import { mavenCommand } from './shellLogic';

export interface JavaApp {
  name: string;
  folder: vscode.WorkspaceFolder | undefined;
  /** Maven module of the main class (directory holding its pom.xml). */
  module: string;
  mainClass: string;
  vmArgs: string[];
  programArgs: string[];
  cwd: string;
  /** Added to VS Code's environment. */
  env: Record<string, string>;
  /** Opens the JDWP debug port: there is no debugger to attach without the extension. */
  debug: boolean;
}

/**
 * Runs a Java main class without the Java extensions: Maven compiles the module (with the modules
 * it depends on) and writes its runtime classpath, then `java` runs it in a terminal of the Run
 * panel. Stop (or Ctrl+C) ends Maven or the application with its child processes.
 */
export function startJavaApp(app: JavaApp): Thenable<vscode.TaskExecution> {
  const task = new vscode.Task(
    { type: 'unintellij-java', mainClass: app.mainClass, module: app.module },
    app.folder ?? vscode.TaskScope.Workspace,
    app.name,
    'java',
    new vscode.CustomExecution(async () => new JavaAppTerminal(app)),
  );
  task.presentationOptions = { reveal: vscode.TaskRevealKind.Always, panel: vscode.TaskPanelKind.Dedicated, clear: true };
  return vscode.tasks.executeTask(task);
}

/** Directory holding the nearest pom.xml at or above `file`, inside `stop`. */
export function mavenModuleOf(file: string, stop?: string): string | undefined {
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'pom.xml'))) {
      return dir;
    }
    if (dir === stop || path.dirname(dir) === dir) {
      return undefined;
    }
  }
}

/** The topmost aggregator including `module`, not above `top`; `selector` is '' when it is the module itself. */
export function mavenReactor(module: string, top = path.parse(module).root): { root: string; selector: string; modules: boolean } {
  const candidates: string[] = [];
  for (let dir = module; ; dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'pom.xml'))) {
      candidates.push(dir);
    }
    if (dir === top || path.dirname(dir) === dir || !dir.startsWith(top)) {
      break;
    }
  }
  const modulesOf = (dir: string): string[] | undefined => {
    try {
      return parsePom(readFileSync(path.join(dir, 'pom.xml'), 'utf8')).modules;
    } catch {
      return undefined;
    }
  };
  const reactor = reactorRoot(module, candidates, modulesOf);
  return { ...reactor, modules: (modulesOf(reactor.root)?.length ?? 0) > 0 };
}

/** Where and how Maven runs: the topmost aggregator including the module, through its wrapper. */
function mavenPlan(app: JavaApp): { cwd: string; line: string } {
  const { root, selector } = mavenReactor(app.module, app.folder?.uri.fsPath);
  const wrapper = findWrapper(root, app.folder?.uri.fsPath);
  const pom = path.relative(wrapper.cwd, path.join(root, 'pom.xml')).split(path.sep).join('/');
  const shell = process.platform === 'win32' ? 'cmd' : 'posix';
  const command = mavenCommand({ mvnw: existsSync(path.join(wrapper.cwd, 'mvnw')), mvnwCmd: existsSync(path.join(wrapper.cwd, 'mvnw.cmd')) }, shell, process.platform);
  return { cwd: wrapper.cwd, line: shellLine(command, classpathMavenArgs(selector, pom === 'pom.xml' ? undefined : pom)) };
}

const GREY = '\x1b[90m';
const RED = '\x1b[31m';
const RESET = '\x1b[0m';

class JavaAppTerminal implements vscode.Pseudoterminal {
  private readonly writeEmitter = new vscode.EventEmitter<string>();
  private readonly closeEmitter = new vscode.EventEmitter<number>();
  readonly onDidWrite = this.writeEmitter.event;
  readonly onDidClose = this.closeEmitter.event;
  private child: ChildProcess | undefined;
  private stopped = false;

  constructor(private readonly app: JavaApp) {}

  open(): void {
    void this.run().then(
      (code) => this.closeEmitter.fire(code),
      (error: unknown) => {
        this.print(`${RED}${error instanceof Error ? error.message : String(error)}${RESET}\n`);
        this.closeEmitter.fire(1);
      },
    );
  }

  close(): void {
    this.stop();
  }

  handleInput(data: string): void {
    if (data === '\x03') {
      this.print('^C\n');
      this.stop();
      return;
    }
    if (this.child?.stdin?.writable) {
      this.print(data.replace(/\r/g, '\n'));
      this.child.stdin.write(data.replace(/\r/g, os.EOL));
    }
  }

  private async run(): Promise<number> {
    const { app } = this;
    this.print(`${GREY}${t('UnIntelliJ: Debugger for Java is not installed, {0} runs through Maven (compile, classpath) then java.', app.mainClass)}${RESET}\n`);
    const classpathFile = path.join(app.module, CLASSPATH_FILE);
    rmSync(classpathFile, { force: true });
    const maven = mavenPlan(app);
    this.print(`${GREY}${maven.cwd}> ${maven.line}${RESET}\n`);
    const built = await this.exec(maven.line, [], { cwd: maven.cwd, shell: true });
    if (this.stopped) {
      return built ?? 1;
    }
    if (built !== 0) {
      this.print(`${RED}${t('Maven failed (exit code {0}): {1} not started.', built ?? '?', app.mainClass)}${RESET}\n`);
      return built ?? 1;
    }
    if (!existsSync(classpathFile)) {
      this.print(`${RED}${t('Maven did not write the classpath of {0} ({1}).', app.module, CLASSPATH_FILE)}${RESET}\n`);
      return 1;
    }
    const entries = [path.join(app.module, 'target', 'classes'), ...readClasspath(readFileSync(classpathFile, 'utf8'), path.delimiter)];
    const argFile = path.join(app.module, 'target', 'unintellij.args');
    const classpath = classpathArguments(entries, path.delimiter, argFile);
    if (classpath.argFile) {
      mkdirSync(path.dirname(argFile), { recursive: true });
      writeFileSync(argFile, classpath.argFile);
    }
    const env = { ...process.env, ...app.env };
    const java = javaExecutable(env, process.platform);
    const args = javaArguments({ classpath: classpath.args, mainClass: app.mainClass, vmArgs: app.vmArgs, programArgs: app.programArgs, debugPort: app.debug ? DEBUG_PORT : undefined });
    if (app.debug) {
      this.print(`${GREY}${t('Debug port {0} open: attach a debugger to localhost:{0} (Eclipse: Remote Java Application).', DEBUG_PORT)}${RESET}\n`);
    }
    this.print(`${GREY}${app.cwd}> ${java} … ${app.mainClass}${RESET}\n`);
    const code = await this.exec(java, args, { cwd: app.cwd, env });
    this.print(`\n${GREY}${t('Process finished with exit code {0}', code ?? '?')}${RESET}\n`);
    return code ?? 1;
  }

  /** Runs a process with its output in the terminal; undefined when it could not start. */
  private exec(command: string, args: string[], options: SpawnOptions): Promise<number | undefined> {
    return new Promise((resolve) => {
      // Own process group on macOS / Linux, so Stop ends its children too.
      const child = spawn(command, args, { ...options, detached: process.platform !== 'win32', windowsHide: true });
      this.child = child;
      const out = new TextDecoder();
      const err = new TextDecoder();
      child.stdout?.on('data', (chunk: Buffer) => this.print(out.decode(chunk, { stream: true })));
      child.stderr?.on('data', (chunk: Buffer) => this.print(err.decode(chunk, { stream: true })));
      child.on('error', (error) => {
        this.print(`${RED}${t('Cannot start {0}: {1}', command, error.message)}${RESET}\n`);
        resolve(undefined);
      });
      child.on('close', (code, signal) => {
        this.child = undefined;
        resolve(code ?? (signal ? 130 : undefined));
      });
    });
  }

  private stop(): void {
    this.stopped = true;
    const pid = this.child?.pid;
    if (pid === undefined) {
      return;
    }
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { windowsHide: true });
    } else {
      try {
        process.kill(-pid, 'SIGTERM');
      } catch {
        this.child?.kill();
      }
    }
  }

  private print(text: string): void {
    this.writeEmitter.fire(text.replace(/\r?\n/g, '\r\n'));
  }
}
