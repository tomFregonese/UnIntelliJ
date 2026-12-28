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
  /** Number of the run: another one starts from a clean window. */
  id: number;
  name: string;
  running: boolean;
  /** The run was stopped before its end. */
  stopped: boolean;
  /** The command failed before the tests, `skipped`, or before some of them. */
  notRun: boolean;
  tests: TestRow[];
  /** Test shown at the end of the run: the first failure. */
  selected?: string;
  /** Runs again each time a file is saved. */
  autoTest: boolean;
  /** The last runs, this one included, the latest first. */
  history: { id: number; name: string; state: TestState; time: string }[];
}

/** What a test said, or the tests of a block. */
export interface TestDetail {
  id: string;
  expected?: string;
  actual?: string;
  /** Its output, then its error and stack trace. */
  text: string;
}

/** A file and line of a stack trace, looked for when it is clicked. */
export interface FrameTarget {
  file: string;
  java: boolean;
  line: number;
}

export type ToTestsWebview =
  | { type: 'run'; run: TestRunModel }
  | { type: 'detail'; detail: TestDetail }
  /** Output of the command of the run `id`: what comes after, or all of it. */
  | { type: 'output'; id: number; text: string; all: boolean };

export type FromTestsWebview =
  | { type: 'ready' }
  /** `tests`: those of the row, itself or the tests of a block. */
  | { type: 'select'; id: string; tests: string[] }
  /** Double click: the line that failed, else the test. */
  | { type: 'open'; id: string }
  | { type: 'link'; target: FrameTarget; test?: string }
  | { type: 'rerun' }
  | { type: 'rerunFailed' }
  | { type: 'stop' }
  | { type: 'autoTest'; on: boolean }
  | { type: 'show'; id: number };
