/** Stack traces and lines of failed tests. Pure: no `vscode` import. */
import type { TestRow, TestState } from './testsProtocol';

export interface Frame {
  /** Place of the file and line in the text. */
  start: number;
  end: number;
  /** Path of the file, or its end for a Java frame (`com/acme/OrderTest.java`). */
  file: string;
  java: boolean;
  /** 0-based. */
  line: number;
}

/** The files and lines named by a stack trace: `at com.acme.OrderTest.adds(OrderTest.java:12)`, `at src/cart.ts:3:7`. */
export function stackFrames(text: string): Frame[] {
  const frames: Frame[] = [];
  for (const match of text.matchAll(/\bat (?:[\w.@-]*\/)*([\w$.]+)\.[^\s.()]+\((([\w$]+\.(?:java|kt)):(\d+))\)/g)) {
    const [whole, className, place, file, line] = match;
    const start = match.index + whole.length - 1 - place.length;
    const folder = className.split('.').slice(0, -1).join('/');
    frames.push({ start, end: start + place.length, file: folder ? `${folder}/${file}` : file, java: true, line: Number(line) - 1 });
  }
  for (const match of text.matchAll(/(?:file:\/\/)?((?:\/?[A-Za-z]:)?[^\s():]+\.[cm]?[jt]sx?):(\d+)(?::\d+)?/g)) {
    frames.push({ start: match.index, end: match.index + match[0].length, file: match[1].replace(/^\/(?=[A-Za-z]:)/, ''), java: false, line: Number(match[2]) - 1 });
  }
  // Maven's compilation errors, `/p/A.java:[7,12]`, `/C:/p/A.java:[7,12]` on Windows.
  for (const match of text.matchAll(/((?:\/?[A-Za-z]:)?[\\/][^\n:]+\.(?:java|kt)):\[(\d+),\d+\]/g)) {
    frames.push({ start: match.index, end: match.index + match[0].length, file: match[1].replace(/^\/(?=[A-Za-z]:)/, ''), java: false, line: Number(match[2]) - 1 });
  }
  return frames.sort((a, b) => a.start - b.start);
}

export interface LineChange {
  start: { line: number; character: number };
  end: { line: number; character: number };
  text: string;
}

/** Where a marked line is after an edit; undefined when the edit changed the line itself. */
export function lineAfter(line: number, { start, end, text }: LineChange): number | undefined {
  const added = text.split('\n').length - 1;
  // Whole lines inserted or removed just above.
  const above = end.line < line || (end.line === line && end.character === 0 && start.character === 0 && (text.endsWith('\n') || (text === '' && start.line < line)));
  if (above) {
    return line + added - (end.line - start.line);
  }
  return start.line > line ? line : undefined;
}

export interface TreeNode {
  id: string;
  label: string;
  /** Of its tests: running, else failed, passed, or skipped when all are. */
  state: TestState;
  ms?: number;
  test: boolean;
  children: TreeNode[];
}

export type SortBy = 'none' | 'name' | 'duration';

export interface TreeOptions {
  passed: boolean;
  skipped: boolean;
  sort: SortBy;
}

/** The tests in their blocks; with a single module, its level is left out by the sender. */
export function testTree(tests: readonly TestRow[], { passed, skipped, sort }: TreeOptions = { passed: true, skipped: true, sort: 'none' }): TreeNode[] {
  const roots: TreeNode[] = [];
  const blocks = new Map<string, TreeNode>();
  for (const test of tests) {
    if ((test.state === 'passed' && !passed) || (test.state === 'skipped' && !skipped)) {
      continue;
    }
    let siblings = roots;
    for (const parent of test.parents) {
      let block = blocks.get(parent.id);
      if (!block) {
        block = { ...parent, state: 'skipped', test: false, children: [] };
        blocks.set(parent.id, block);
        siblings.push(block);
      }
      siblings = block.children;
    }
    siblings.push({ id: test.id, label: test.label, state: test.state, ms: test.ms, test: true, children: [] });
  }
  const order: TestState[] = ['running', 'failed', 'passed', 'skipped'];
  const arrange = (nodes: TreeNode[]): void => {
    nodes.forEach((node) => {
      if (node.test) {
        return;
      }
      arrange(node.children);
      node.state = order.find((state) => node.children.some((child) => child.state === state)) ?? 'skipped';
      const times = node.children.map((child) => child.ms).filter((ms) => ms !== undefined);
      node.ms = times.length > 0 ? times.reduce((a, b) => a + b, 0) : undefined;
    });
    if (sort === 'name') {
      nodes.sort((a, b) => a.label.localeCompare(b.label));
    } else if (sort === 'duration') {
      nodes.sort((a, b) => (b.ms ?? 0) - (a.ms ?? 0));
    }
  };
  arrange(roots);
  return roots;
}

/** `12 ms`, `10 sec 813 ms`, `2 min 5 sec`, as IntelliJ writes them. */
export function duration(ms: number): string {
  const total = Math.round(ms);
  if (total < 1000) {
    return `${total} ms`;
  }
  const seconds = Math.floor(total / 1000);
  const parts = seconds < 60 ? [`${seconds} sec`, total % 1000 > 0 && `${total % 1000} ms`] : [`${Math.floor(seconds / 60)} min`, seconds % 60 > 0 && `${seconds % 60} sec`];
  return parts.filter(Boolean).join(' ');
}

/** Frames of the JDK, of the test runner and of the frameworks that call the code: not where a test failed. */
const LIBRARY_FRAME = /^\s*at (?:[\w.@-]*\/)*(?:java|javax|jakarta|jdk|sun|com\.sun|junit|org\.(?:junit|opentest4j|hamcrest|assertj|mockito|testng|apache\.maven|springframework))\.|^\s*at .*(?:node_modules|node:internal|\(<anonymous>\)|\(native\))/;

/** The lines of an output, the frames of libraries that follow one another in one block. */
export function foldFrames(lines: readonly string[]): { library: boolean; lines: string[] }[] {
  const blocks: { library: boolean; lines: string[] }[] = [];
  for (const line of lines) {
    const library = LIBRARY_FRAME.test(line);
    const last = blocks.at(-1);
    if (last?.library === library) {
      last.lines.push(line);
    } else {
      blocks.push({ library, lines: [line] });
    }
  }
  return blocks;
}
