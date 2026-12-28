/**
 * Finds what can be run from the gutter: package.json scripts, Java tests and main classes,
 * TypeScript/JavaScript describe/it blocks. Text based (fast, no language server needed).
 * Pure: no `vscode` import. Lines are 0-based.
 */
import { visit } from 'jsonc-parser';
import { namePattern } from './results';

export interface Runnable {
  id: string;
  label: string;
  line: number;
  /** Names from the outermost describe down to this block. */
  path: string[];
  children: Runnable[];
}

/** Line of each script in package.json `"scripts"`. */
export function packageScripts(text: string): { name: string; line: number }[] {
  const scripts: { name: string; line: number }[] = [];
  const path: string[] = [];
  let depth = 0;
  visit(text, {
    onObjectBegin: () => {
      depth++;
    },
    onObjectEnd: () => {
      depth--;
      path.length = Math.min(path.length, depth);
    },
    onObjectProperty: (property, _offset, _length, startLine) => {
      path.length = depth - 1;
      path.push(property);
      if (depth === 2 && path[0] === 'scripts') {
        scripts.push({ name: property, line: startLine });
      }
    },
  });
  return scripts;
}

const TEST_ANNOTATION = /@(Test|ParameterizedTest|RepeatedTest|TestFactory|TestTemplate)\b/;

export interface JavaRunnables {
  /** Fully qualified name of the top-level class. */
  className: string;
  classLine: number;
  /** `display`: its `@DisplayName`, that a build may write in its reports. */
  tests: { name: string; line: number; display?: string }[];
  /** Some tests may be in `@Nested` classes, listed with the others. */
  nested: boolean;
  /** Line of `main` or of the `@SpringBootApplication` class, if any. */
  mainLine?: number;
}

/** Strips comments and string contents, keeping line breaks, so that regexes see only code. */
function codeOnly(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\\n])*"/g, (match) => (match.startsWith('"') ? '""' : match.replace(/[^\n]/g, ' ')));
}

export function javaRunnables(text: string): JavaRunnables | undefined {
  const lines = codeOnly(text).split('\n');
  const pkg = /^\s*package\s+([\w.]+)\s*;/m.exec(text)?.[1];
  const classIndex = lines.findIndex((l) => /\b(class|record|enum|interface)\s+\w+/.test(l) && !/^\s*import\b/.test(l));
  if (classIndex < 0) {
    return undefined;
  }
  const simpleName = /\b(?:class|record|enum|interface)\s+(\w+)/.exec(lines[classIndex])![1];
  const result: JavaRunnables = { className: pkg ? `${pkg}.${simpleName}` : simpleName, classLine: classIndex, tests: [], nested: lines.some((l) => /@Nested\b/.test(l)) };
  const source = text.split('\n');
  let pendingTest = false;
  let display: string | undefined;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (TEST_ANNOTATION.test(line)) {
      pendingTest = true;
    }
    if (/@DisplayName\b/.test(line)) {
      display = /@DisplayName\s*\(\s*"((?:\\.|[^"\\])*)"/.exec(source[i])?.[1].replace(/\\(.)/g, '$1');
    }
    if (/@SpringBootApplication\b/.test(line) && result.mainLine === undefined) {
      result.mainLine = classIndex;
    }
    const method = /^\s*(?:(?:public|protected|private|static|final|synchronized|abstract|default)\s+)*(?:<[^>]+>\s+)?[\w.<>[\],?\s]+?\s+(\w+)\s*\(/.exec(line);
    if (method && !/\b(new|return|if|for|while|switch|catch)\b/.test(line.slice(0, method.index + method[0].length - method[1].length - 1))) {
      if (pendingTest) {
        result.tests.push({ name: method[1], line: i, ...(display !== undefined && { display }) });
      }
      if (method[1] === 'main' && /\bstatic\b/.test(line) && /\bvoid\b/.test(line) && result.mainLine === undefined) {
        result.mainLine = i;
      }
      pendingTest = false;
      display = undefined;
    }
  }
  return result;
}

const JS_BLOCK = /^\s*(describe|fdescribe|xdescribe|it|fit|xit|test)(?:\.(?:only|skip|each\([^)]*\)))?\s*\(\s*(['"`])((?:\\.|(?!\2).)*)\2/;

/** describe / it / test blocks, nested by indentation-independent brace counting. */
export function jsTests(text: string): Runnable[] {
  const roots: Runnable[] = [];
  const stack: { node: Runnable; depth: number }[] = [];
  let depth = 0;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const match = JS_BLOCK.exec(line);
    if (match) {
      while (stack.length > 0 && stack[stack.length - 1].depth >= depth) {
        stack.pop();
      }
      const parent = stack[stack.length - 1]?.node;
      const name = match[3];
      const node: Runnable = { id: `${parent ? `${parent.id} ` : ''}${name}`, label: name, line: i, path: [...(parent?.path ?? []), name], children: [] };
      (parent ? parent.children : roots).push(node);
      if (match[1].endsWith('describe')) {
        stack.push({ node, depth });
      }
    }
    for (const char of line.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '')) {
      if (char === '{') {
        depth++;
      } else if (char === '}') {
        depth--;
      }
    }
  }
  return roots;
}

/** JS test runner used by the project, from package.json dependencies. */
export type JsRunner = 'vitest' | 'jest' | 'karma' | undefined;

export function detectJsRunner(packageJson: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> }): JsRunner {
  const deps = { ...packageJson.dependencies, ...packageJson.devDependencies };
  if ('vitest' in deps) {
    return 'vitest';
  }
  if ('jest' in deps || 'jest-preset-angular' in deps) {
    return 'jest';
  }
  if ('karma' in deps || '@angular-devkit/build-angular' in deps) {
    return 'karma';
  }
  return undefined;
}

/** `-t` filter for blocks given by their names from the outermost describe. Jest and older Vitest join them with a space, Vitest 5 with " > ". */
function namesFilter(blocks: readonly (readonly string[])[]): string {
  const names = blocks.map((names) => names.map(namePattern).join('( >)? '));
  return `^${names.length === 1 ? names[0] : `(${names.join('|')})`}`;
}

/**
 * Shell command that runs JS test files, filtered to some tests or describes when `blocks` is given
 * (their names, from the outermost describe). `reportFile`: also writes a JSON report there.
 */
export function jsTestCommand(runner: JsRunner, relativeFiles: readonly string[], blocks: readonly (readonly string[])[] = [], reportFile?: string): string | undefined {
  const quote = (s: string) => `"${s.replace(/(["\\$`])/g, '\\$1')}"`;
  const files = relativeFiles.map(quote).join(' ');
  const filter = blocks.length > 0 ? ` -t ${quote(namesFilter(blocks))}` : '';
  switch (runner) {
    case 'vitest':
      return `npx vitest run ${files}${filter}${reportFile ? ` --reporter=default --reporter=json --outputFile.json=${quote(reportFile)}` : ''}`;
    case 'jest':
      return `npx jest ${files}${filter}${reportFile ? ` --json --outputFile=${quote(reportFile)}` : ''}`;
    case 'karma':
      // Karma cannot filter by name from the command line: whole spec files run.
      return `npx ng test --watch=false ${relativeFiles.map((file) => `--include ${quote(file.replace(/\/$/, ''))}`).join(' ')}`;
    default:
      return undefined;
  }
}

/** Which modules of a multi-module project a test run is for: those of `selectors`, or all of them. */
export interface TestReactor {
  /** Paths from the aggregator, `''` for itself; undefined for every module. */
  selectors?: readonly string[];
}

export interface TestClass {
  className: string;
  nested: boolean;
  methods?: readonly string[];
}

/** Length of a class filter that still fits in a Windows command line (8191 characters) with the rest of it. */
const MAX_FILTER = 6000;

/**
 * Maven arguments of a test run. `packages` (`com/acme/**`) stand for the classes of a folder: hundreds of
 * names would not fit in a Windows command line. In a multi-module project, Maven also builds the modules the
 * tested ones depend on (`-am`), and a package would run their tests too: the classes are named when they fit.
 */
export function mavenRunArgs(classes: readonly TestClass[], packages: readonly string[] | undefined, reactor: TestReactor | undefined): string[] {
  if (!reactor) {
    return mavenTestArgs(packages ?? classes);
  }
  const simple = classes.map((c) => ({ ...c, className: c.className.split('.').pop()! }));
  const fits = (tests: readonly TestClass[]) => testFilter(tests).length <= MAX_FILTER;
  const named = !packages || fits(classes) ? classes : fits(simple) ? simple : packages;
  const [, ...args] = mavenTestArgs(reactor.selectors ? named : (packages ?? classes));
  return [
    '-B',
    ...(reactor.selectors ? ['-pl', reactor.selectors.map((s) => s || '.').join(','), '-am'] : []),
    ...args,
    // A failed test must not leave out the modules that come after.
    '-Dmaven.test.failure.ignore=true',
  ];
}

/** Maven arguments running packages (`com/acme/**`), or test classes, or some methods of them. */
export function mavenTestArgs(tests: readonly (string | TestClass)[]): string[] {
  return ['-B', 'test', `-Dtest=${testFilter(tests)}`, '-Dsurefire.failIfNoSpecifiedTests=false'];
}

function testFilter(tests: readonly (string | TestClass)[]): string {
  return tests
    .flatMap((test) => {
      if (typeof test === 'string') {
        return [test];
      }
      const { className, nested, methods } = test;
      // Surefire leaves nested classes out unless they are named.
      return (nested ? [className, `${className}$*`] : [className]).map((name) => `${name}${methods?.length ? `#${methods.join('+')}` : ''}`);
    })
    .join(',');
}

/** Maven argument that makes the JVM of the tests wait for a debugger on a local port. */
export const mavenDebugArg = (port: number): string => `-Dmaven.surefire.debug=-agentlib:jdwp=transport=dt_socket,server=y,suspend=y,address=127.0.0.1:${port}`;

const slashes = (file: string): string => file.replace(/\\/g, '/').replace(/\/$/, '');

/**
 * Surefire pattern of the tests of `file` that are under `folder`: its package and those below, or
 * all of them when the folder holds the whole source root. Undefined when `folder` is not above the
 * file, or when the file is not where its package says.
 */
export function packagePattern(folder: string, file: string, className: string): string | undefined {
  const [dir, source] = [slashes(folder), slashes(file)];
  const inRoot = `/${className.replace(/\./g, '/')}.java`;
  if (!source.startsWith(`${dir}/`) || !source.endsWith(inRoot)) {
    return undefined;
  }
  const root = source.slice(0, -inRoot.length);
  return dir.startsWith(`${root}/`) ? `${dir.slice(root.length + 1)}/**` : '**';
}

/** A folder or test file as a filter for the JS runners in `project`: '' for everything, undefined when it is elsewhere. */
export function relativeTarget(project: string, target: string): string | undefined {
  const [root, file] = [slashes(project), slashes(target)];
  if (root === file || root.startsWith(`${file}/`)) {
    return '';
  }
  if (!file.startsWith(`${root}/`)) {
    return undefined;
  }
  // The slash keeps `src/app2` out of `src/app`.
  return /\.[cm]?[jt]sx?$/.test(file) ? file.slice(root.length + 1) : `${file.slice(root.length + 1)}/`;
}

/**
 * The item a context run picks: the last one starting at or above the caret (items are in file
 * order, a test after its class or `describe`), else the first one.
 */
export function itemAtLine(lines: readonly number[], caret: number): number | undefined {
  if (lines.length === 0) {
    return undefined;
  }
  let best: number | undefined;
  lines.forEach((line, i) => {
    if (line <= caret && (best === undefined || line >= lines[best])) {
      best = i;
    }
  });
  return best ?? 0;
}
