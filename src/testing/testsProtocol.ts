/** Messages between the Tests tool window and its webview. Pure: no `vscode` import. */

export type TestState = 'running' | 'passed' | 'failed' | 'skipped';

/** One test, with the blocks it is in. */
export interface TestRow {
  id: string;
  label: string;
  /** From the outermost: module or project, class or file, `describe`… */
  parents: { id: string; label: string }[];
  state: TestState;
  ms?: number;
}

export interface TestRunModel {
  running: boolean;
  tests: TestRow[];
  /** Test shown at the end of the run: the first failure. */
  selected?: string;
}

/** What a test said. */
export interface TestDetail {
  id: string;
  expected?: string;
  actual?: string;
  /** Error and stack trace. */
  message?: string;
  /** Places of `message` that lead to a file of the project. */
  links: { start: number; end: number }[];
  output?: string;
}

export type ToTestsWebview = { type: 'run'; run: TestRunModel } | { type: 'detail'; detail: TestDetail };

export type FromTestsWebview =
  | { type: 'ready' }
  | { type: 'select'; id: string }
  /** Double click: the line that failed, else the test. */
  | { type: 'open'; id: string }
  | { type: 'link'; id: string; index: number }
  | { type: 'rerun' }
  | { type: 'rerunFailed' }
  | { type: 'stop' };
