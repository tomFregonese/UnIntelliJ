/**
 * Reads what a test run reported, test by test: Surefire's XML files and the JSON report that Jest
 * and Vitest share. Pure: no `vscode` import.
 */
import { parseXml, XmlElement } from '../xml';

export interface TestResult {
  /** Names from the outermost describe down to the test; the method name alone in Java. */
  path: string[];
  outcome: 'passed' | 'failed' | 'skipped';
  ms?: number;
  message?: string;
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

/** Results of a `TEST-<class>.xml` report. */
export function surefireResults(xml: string): TestResult[] {
  const cases: XmlElement[] = [];
  const collect = (element: XmlElement): void => (element.name === 'testcase' ? void cases.push(element) : element.children.forEach(collect));
  collect(parseXml(xml));
  return cases.flatMap((element): TestResult[] => {
    // A parameterized test has one case per call: `adds(int)[1]`, or `adds{int}[1]`.
    const name = /^[\p{L}_$][\p{L}\p{N}_$]*/u.exec(element.attributes.name ?? '')?.[0];
    if (!name) {
      return [];
    }
    const child = (...names: string[]) => element.children.find((c) => names.includes(c.name));
    const problem = child('failure', 'error');
    const seconds = Number(element.attributes.time?.replace(/,/g, ''));
    const result: TestResult = { path: [name], outcome: problem ? 'failed' : child('skipped') ? 'skipped' : 'passed', ms: Number.isFinite(seconds) ? seconds * 1000 : undefined };
    const output = child('system-out')?.text;
    if (output) {
      result.output = output;
    }
    if (problem) {
      const simpleName = (element.attributes.classname ?? '').split('.').pop()!.split('$')[0];
      const frame = new RegExp(`\\(${simpleName.replace(/\$/g, '\\$')}\\.\\w+:(\\d+)\\)`).exec(problem.text);
      result.message = ownFrames(problem.text).trim() || problem.attributes.message || problem.attributes.type;
      result.line = frame ? Number(frame[1]) - 1 : undefined;
      Object.assign(result, comparison(problem.attributes.message ?? ''));
    }
    return [result];
  });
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
const withoutColors = (text: string): string => text.replace(/\u001b\[[\d;]*m/g, '');

const slashes = (file: string): string => file.replace(/\\/g, '/').toLowerCase();

/**
 * Results of one test file in a Jest or Vitest JSON report. `error`: the file could not even be
 * loaded (syntax, import).
 */
export function jsResults(json: string, file: string): { tests: TestResult[]; error?: string } {
  const report = (JSON.parse(json) as JsReport).testResults?.find((r) => slashes(r.name ?? '') === slashes(file));
  const tests = (report?.assertionResults ?? []).map((test): TestResult => {
    const failed = test.status === 'failed';
    const message = failed ? ownFrames(withoutColors((test.failureMessages ?? []).join('\n'))) : undefined;
    const base = slashes(file).split('/').pop()!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const frame = message === undefined ? undefined : new RegExp(`${base}:(\\d+):\\d+`, 'i').exec(message);
    return {
      path: [...(test.ancestorTitles ?? []).filter((title) => title !== ''), test.title ?? ''],
      outcome: failed ? 'failed' : test.status === 'passed' ? 'passed' : 'skipped',
      ms: test.duration ?? undefined,
      message,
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
  const chosen = calls.find((r) => r.outcome === 'failed') ?? calls.find((r) => r.outcome === 'passed') ?? calls[0];
  if (!chosen || calls.length === 1) {
    return chosen;
  }
  return { ...chosen, ms: calls.reduce((sum, r) => sum + (r.ms ?? 0), 0), output: calls.map((r) => r.output ?? '').join('') || undefined };
}
