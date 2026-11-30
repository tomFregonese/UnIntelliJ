/**
 * UnIntelliJ's own Java launcher, used when the Java debugger extension is missing: Maven compiles
 * the module (and the modules it needs) and writes its classpath, then `java` runs the main class,
 * like Eclipse does. Pure: no `vscode` import.
 */
import * as path from 'node:path';

/** Classpath file written by Maven in each module's `target` (relative to the module). */
export const CLASSPATH_FILE = 'target/unintellij.classpath';
/** Debug port opened when debugging without the debugger extension (JDWP, attach later). */
export const DEBUG_PORT = 5005;

/**
 * `-pl` value selecting `module` in the reactor of `root` (path relative to root, `/` separated),
 * `''` when module is root itself, undefined when the root's `<modules>` do not lead to it.
 */
export function reactorSelector(root: string, module: string, modulesOf: (dir: string) => readonly string[] | undefined): string | undefined {
  const target = path.resolve(module);
  const seen = new Set<string>();
  const queue = [path.resolve(root)];
  while (queue.length > 0) {
    const dir = queue.shift()!;
    if (dir === target) {
      return path.relative(path.resolve(root), dir).split(path.sep).join('/');
    }
    if (seen.has(dir)) {
      continue;
    }
    seen.add(dir);
    for (const child of modulesOf(dir) ?? []) {
      // <module> may name a pom file instead of a directory.
      const resolved = path.resolve(dir, child);
      queue.push(/\.xml$/i.test(resolved) ? path.dirname(resolved) : resolved);
    }
  }
  return undefined;
}

/**
 * Topmost directory among `candidates` (ancestors of `module` holding a pom.xml, any order) whose
 * reactor includes `module`, with its `-pl` selector. Building there compiles the sibling modules
 * the module depends on, which Maven then puts on the classpath as their `target/classes`.
 */
export function reactorRoot(module: string, candidates: readonly string[], modulesOf: (dir: string) => readonly string[] | undefined): { root: string; selector: string } {
  const byDepth = [...candidates].sort((a, b) => path.resolve(a).length - path.resolve(b).length);
  for (const root of byDepth) {
    const selector = reactorSelector(root, module, modulesOf);
    if (selector !== undefined) {
      return { root, selector };
    }
  }
  return { root: module, selector: '' };
}

/** Maven arguments compiling the module and writing its runtime classpath to {@link CLASSPATH_FILE}. */
export function classpathMavenArgs(selector: string, pomFile?: string): string[] {
  return [
    '-B',
    '-ntp',
    ...(pomFile ? ['-f', pomFile] : []),
    ...(selector ? ['-pl', selector, '-am'] : []),
    'compile',
    'dependency:build-classpath',
    // Relative to each module of the reactor: every module writes its own file.
    `-Dmdep.outputFile=${CLASSPATH_FILE}`,
    '-Dmdep.includeScope=runtime',
  ];
}

/**
 * Splits Eclipse program or VM arguments: whitespace separates, double quotes group (and are
 * removed), a backslash before a double quote keeps it.
 */
export function splitArguments(text: string | undefined): string[] {
  const args: string[] = [];
  let current = '';
  let quoted = false;
  let pending = false;
  const source = text ?? '';
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (c === '\\' && source[i + 1] === '"') {
      current += '"';
      pending = true;
      i++;
    } else if (c === '"') {
      quoted = !quoted;
      pending = true;
    } else if (/\s/.test(c) && !quoted) {
      if (pending) {
        args.push(current);
      }
      current = '';
      pending = false;
    } else {
      current += c;
      pending = true;
    }
  }
  if (pending) {
    args.push(current);
  }
  return args;
}

/** Content of a `java @file` argument file holding the classpath (backslashes escape in quotes there). */
export function classpathArgFile(entries: readonly string[], delimiter: string): string {
  const classpath = entries.join(delimiter).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return `-cp\n"${classpath}"\n`;
}

/** Classpath entries of the file written by Maven (one line, platform delimiter). */
export function readClasspath(content: string, delimiter: string): string[] {
  return content
    .trim()
    .split(delimiter)
    .map((e) => e.trim())
    .filter(Boolean);
}

/** Longest classpath passed on the command line (Windows stops at 32,767 characters in all). */
export const MAX_INLINE_CLASSPATH = 24000;

/**
 * `-cp <classpath>`, or `@argFile` when too long for the command line (the caller writes
 * {@link classpathArgFile} there; argument files need Java 9+).
 */
export function classpathArguments(entries: readonly string[], delimiter: string, argFile: string): { args: string[]; argFile?: string } {
  const classpath = entries.join(delimiter);
  return classpath.length <= MAX_INLINE_CLASSPATH ? { args: ['-cp', classpath] } : { args: [`@${argFile}`], argFile: classpathArgFile(entries, delimiter) };
}

export interface JavaCommand {
  /** From {@link classpathArguments}. */
  classpath: readonly string[];
  mainClass: string;
  vmArgs: readonly string[];
  programArgs: readonly string[];
  /** Opens the JDWP port {@link DEBUG_PORT} without waiting for a debugger. */
  debugPort?: number;
}

/**
 * Arguments of `java`: UTF-8 console output first (the terminal decodes UTF-8; the user's own
 * VM arguments come after and win), the classpath, the main class and its arguments.
 */
export function javaArguments(command: JavaCommand): string[] {
  return [
    '-Dstdout.encoding=UTF-8',
    '-Dstderr.encoding=UTF-8',
    '-Dsun.stdout.encoding=UTF-8',
    '-Dsun.stderr.encoding=UTF-8',
    ...(command.debugPort ? [`-agentlib:jdwp=transport=dt_socket,server=y,suspend=n,address=${command.debugPort}`] : []),
    ...command.vmArgs,
    ...command.classpath,
    command.mainClass,
    ...command.programArgs,
  ];
}

/** `java` of JAVA_HOME (launch environment first), else the one on the PATH. */
export function javaExecutable(env: Readonly<Record<string, string | undefined>>, platform: NodeJS.Platform): string {
  const home = env.JAVA_HOME?.trim();
  const exe = platform === 'win32' ? 'java.exe' : 'java';
  return home ? (platform === 'win32' ? path.win32 : path.posix).join(home, 'bin', exe) : exe;
}

/** A Maven command line for cmd.exe or sh: arguments with spaces or shell characters quoted. */
export function shellLine(command: string, args: readonly string[]): string {
  return [command, ...args.map((a) => (/^[\w\-:/=.,@+\\]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`))].join(' ');
}
