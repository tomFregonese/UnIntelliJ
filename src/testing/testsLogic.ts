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

/** The tests in their blocks; with a single module, its level is left out by the sender. */
export function testTree(tests: readonly TestRow[], onlyFailures = false): TreeNode[] {
  const roots: TreeNode[] = [];
  const blocks = new Map<string, TreeNode>();
  for (const test of tests) {
    if (onlyFailures && test.state !== 'failed' && test.state !== 'running') {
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
  const sum = (node: TreeNode): void => {
    if (node.test) {
      return;
    }
    node.children.forEach(sum);
    node.state = order.find((state) => node.children.some((child) => child.state === state)) ?? 'skipped';
    const times = node.children.map((child) => child.ms).filter((ms) => ms !== undefined);
    node.ms = times.length > 0 ? times.reduce((a, b) => a + b, 0) : undefined;
  };
  roots.forEach(sum);
  return roots;
}

/** `12 ms`, `3.4 s`, `2 min 5 s`. */
export function duration(ms: number): string {
  if (ms < 1000) {
    return `${Math.round(ms)} ms`;
  }
  const seconds = ms / 1000;
  return seconds < 60 ? `${seconds.toFixed(1)} s` : `${Math.floor(seconds / 60)} min ${Math.floor(seconds % 60)} s`;
}
