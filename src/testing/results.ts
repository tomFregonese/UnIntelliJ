/**
 * Reads what a test run reported, test by test: Surefire's XML files and the JSON report that Jest
 * and Vitest share. Pure: no `vscode` import.
 */
import { parseXml, XmlElement } from '../xml';

export interface TestResult {
  /** Names from the outermost describe down to the test; the method name alone in Java, nothing for the class itself (`@BeforeAll`). */
  path: string[];
  outcome: 'passed' | 'failed' | 'skipped';
  ms?: number;
  message?: string;
  /** The whole stack trace, with the frames of the runner that `message` leaves out. */
  stack?: string;
  /** 0-based line of the failure in the test file. */
  line?: number;
  /** What the test compared, when the message says it. */
  expected?: string;
  actual?: string;
  output?: string;
}

/** JUnit's `expected: <1> but was: <2>`, AssertJ's `expected: 1\n but was: 2`. */
function comparison(message: string): Pick<TestResult, 'expected' | 'actual'> {
  const match = /expected: ?<([\s\S]*?)> but was: ?<([\s\S]*?)>\s*$/i.exec(message) ?? /expected: ?(.*)\n\s*but was: ?(.*)/i.exec(message);
  return match ? { expected: match[1], actual: match[2] } : {};
}

function testCases(xml: string): XmlElement[] {
  const cases: XmlElement[] = [];
  const collect = (element: XmlElement): void => (element.name === 'testcase' ? void cases.push(element) : element.children.forEach(collect));
  collect(parseXml(xml));
  return cases;
}

/** Results of a `TEST-<class>.xml` report. */
export function surefireResults(xml: string): TestResult[] {
  return testCases(xml).map(caseResult);
}

/** Name of a test in a report: a parameterized test has one case per call, `adds(int)[1]` or `adds{int}[1]`; a `@DisplayName` stays whole. */
function caseName({ name = '', classname = '' }: Record<string, string | undefined>): string | undefined {
  // JUnit 4 names the class, JUnit 5 nothing.
  if (name === '' || name === classname || name === 'initializationError') {
    return undefined;
  }
  return /^([\p{L}_$][\p{L}\p{N}_$]*)(?:[({[].*)?$/su.exec(name)?.[1] ?? name;
}

/** Every test of a report by class, whoever wrote it: the calls of a parameterized test as one, a sentence (a Cucumber scenario) whole. */
export function surefireClasses(xml: string): Map<string, TestResult[]> {
  const classes = new Map<string, TestResult[]>();
  for (const element of testCases(xml)) {
    const { classname = '' } = element.attributes;
    const result = caseResult(element);
    classes.set(classname, [...(classes.get(classname) ?? []), { ...result, path: [result.path[0] ?? classname.split('.').pop()!] }]);
  }
  for (const [className, results] of classes) {
    classes.set(className, [...new Set(results.map((result) => result.path[0]))].map((label) => ofCalls(results.filter((result) => result.path[0] === label))!));
  }
  return classes;
}

function caseResult(element: XmlElement): TestResult {
  const name = caseName(element.attributes);
  const child = (...names: string[]) => element.children.find((c) => names.includes(c.name));
  const problem = child('failure', 'error');
  const seconds = Number(element.attributes.time?.replace(/,/g, ''));
  const result: TestResult = { path: name === undefined ? [] : [name], outcome: problem ? 'failed' : child('skipped') ? 'skipped' : 'passed', ms: Number.isFinite(seconds) ? seconds * 1000 : undefined };
  const output = child('system-out')?.text;
  if (output) {
    result.output = output;
  }
  if (problem) {
    Object.assign(result, javaFailure(element.attributes.classname ?? '', problem.text, problem.attributes.message ?? problem.attributes.type));
  }
  return result;
}

/** What the stack trace of a failed Java test says; `message` alone when there is none. */
function javaFailure(className: string, stack: string, message = ''): Partial<TestResult> {
  const simpleName = className.split('.').pop()!.split('$')[0];
  const frame = new RegExp(`\\(${simpleName}\\.\\w+:(\\d+)\\)`).exec(stack);
  return { message: ownFrames(stack).trim() || message, stack: stack.trim() || message, line: frame ? Number(frame[1]) - 1 : undefined, ...comparison(message) };
}

/**
 * What Maven's output says of the test classes that ran, for a build that writes no XML report: their failures only.
 * Surefire 3 writes `com.acme.ATest.adds -- Time elapsed: 0.1 s <<< FAILURE!`, Surefire 2 `adds(com.acme.ATest)  Time
 * elapsed: 0.1 s  <<< FAILURE!`, then the stack trace up to an empty line.
 */
export function surefireOutput(output: string): Map<string, TestResult[]> {
  const classes = new Map<string, TestResult[]>();
  const lines = output.split('\n');
  lines.forEach((line, i) => {
    const ran = /Tests run: \d+, .*Time elapsed: .*?(?:--? ?)in ([\w.$]+)\s*$/.exec(line);
    if (ran) {
      classes.set(ran[1], classes.get(ran[1]) ?? []);
      return;
    }
    const failed = /^(?:\[\w+\]\s+)?(?:([\w$]+)[^\s]*\(([\w.$]+)\)|([\w.$]+)\.([\w$]+)\S*)\s+(?:--\s+)?Time elapsed: ([\d.,]+) s(?:ec)?\s+<<< (?:FAILURE|ERROR)!/.exec(line);
    if (failed) {
      const [, name = failed[4], className = failed[3]] = failed;
      const end = lines.findIndex((l, n) => n > i && l.trim() === '');
      const stack = lines.slice(i + 1, end < 0 ? undefined : end).join('\n');
      const result: TestResult = { path: [name], outcome: 'failed', ms: Number(failed[5].replace(/,/g, '')) * 1000, ...javaFailure(className, stack, stack.split('\n')[0]) };
      classes.set(className, [...(classes.get(className) ?? []), result]);
    }
  });
  return classes;
}

interface JsReport {
  testResults?: {
    name?: string;
    message?: string;
    assertionResults?: { ancestorTitles?: string[]; title?: string; status?: string; duration?: number | null; failureMessages?: string[] | null }[];
  }[];
}

/** Without the frames of the runner itself, which IntelliJ folds. */
const ownFrames = (stack: string): string =>
  stack
    .split('\n')
    .filter((line) => !/^\s+at .*(node_modules|node:internal|\(<anonymous>\)|java\.base\/|org\.junit\.|org\.opentest4j\.)/.test(line))
    .join('\n');

// eslint-disable-next-line no-control-regex
export const withoutColors = (text: string): string => text.replace(/\u001b\[[\d;]*m/g, '');

const slashes = (file: string): string => file.replace(/\\/g, '/').toLowerCase();

/**
 * Results of one test file in a Jest or Vitest JSON report. `error`: the file could not even be
 * loaded (syntax, import).
 */
export function jsResults(json: string, file: string): { tests: TestResult[]; error?: string } {
  const report = (JSON.parse(json) as JsReport).testResults?.find((r) => slashes(r.name ?? '') === slashes(file));
  const tests = (report?.assertionResults ?? []).map((test): TestResult => {
    const failed = test.status === 'failed';
    const stack = failed ? withoutColors((test.failureMessages ?? []).join('\n')) : undefined;
    const message = stack === undefined ? undefined : ownFrames(stack);
    const base = slashes(file).split('/').pop()!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const frame = message === undefined ? undefined : new RegExp(`${base}:(\\d+):\\d+`, 'i').exec(message);
    return {
      path: [...(test.ancestorTitles ?? []).filter((title) => title !== ''), test.title ?? ''],
      outcome: failed ? 'failed' : test.status === 'passed' ? 'passed' : 'skipped',
      ms: test.duration ?? undefined,
      message,
      stack,
      line: frame ? Number(frame[1]) - 1 : undefined,
    };
  });
  return tests.length === 0 && report?.message ? { tests, error: withoutColors(report.message) } : { tests };
}

/** Regex source matching the names a runner gives to a block written `name`: `adds %i` runs as `adds 1`. */
export function namePattern(name: string): string {
  return name
    .split(/%[sdifjoOcp#$%]|\$\{[^}]*\}|\$[\w.]+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
}

/** The result of the test written at `path`: of all its calls when it is parameterized, a failure first. */
export function resultOf(path: readonly string[], results: readonly TestResult[]): TestResult | undefined {
  const patterns = path.map((name) => new RegExp(`^${namePattern(name)}$`, 's'));
  const calls = results.filter((r) => r.path.length === path.length && patterns.every((p, i) => p.test(r.path[i])));
  return ofCalls(calls);
}

/** One result for the calls of a test. */
function ofCalls(calls: readonly TestResult[]): TestResult | undefined {
  const chosen = calls.find((r) => r.outcome === 'failed') ?? calls.find((r) => r.outcome === 'passed') ?? calls[0];
  if (!chosen || calls.length === 1) {
    return chosen;
  }
  return { ...chosen, ms: calls.reduce((sum, r) => sum + (r.ms ?? 0), 0), output: calls.map((r) => r.output ?? '').join('') || undefined };
}
