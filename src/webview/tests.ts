/** Tests tool window (runs in the webview): IntelliJ's test runner, with the tests on the left and what they said on the right. */
import { setLanguage, t, type Language } from '../i18n/i18n';
import { duration, foldFrames, SortBy, stackFrames, testTree, TreeNode } from '../testing/testsLogic';
import type { FrameTarget, FromTestsWebview, TestDetail, TestRunModel, TestState, ToTestsWebview } from '../testing/testsProtocol';
import { h } from './results/dom';

setLanguage((document.body.dataset.lang as Language | undefined) ?? 'en');

interface Options {
  passed: boolean;
  skipped: boolean;
  sort: SortBy;
  wrap: boolean;
}

declare function acquireVsCodeApi(): { postMessage(message: FromTestsWebview): void; getState(): Options | undefined; setState(state: Options): void };
const vscode = acquireVsCodeApi();
const post = (message: FromTestsWebview): void => vscode.postMessage(message);

/** Row above all the tests: its output is the one of the command. */
const ROOT = '';
/** Lines of the output shown, the last ones: a build with its dependencies writes tens of thousands. */
const MAX_LINES = 5000;

let run: TestRunModel = { id: 0, name: '', running: false, stopped: false, notRun: false, tests: [], autoTest: false, history: [] };
let options: Options = { passed: true, skipped: true, sort: 'none', wrap: false, ...vscode.getState() };
let selected = ROOT;
let detail: TestDetail | undefined;
let output = '';
/** The console follows its end, until it is scrolled up. */
let following = true;
/** Blocks opened or closed by hand; the others are open when they have a failure. */
const toggled = new Map<string, boolean>();
/** Link of the stack trace reached with the arrows. */
let currentLink = -1;

const bar = h('div', { className: 'toolbar' });
const list = h('div', { className: 'list', tabindex: '0', role: 'tree', 'aria-label': t('Tests') });
const summary = h('div', { className: 'summary' });
const progress = h('div', { className: 'progress' }, h('div', {}));
const text = h('pre', { className: 'text', tabindex: '0' });
const side = h('div', { className: 'side' });
document.getElementById('app')!.append(bar, h('div', { className: 'main' }, list, h('div', { className: 'result' }, summary, progress, h('div', { className: 'console' }, text, side))));

interface Row {
  node: TreeNode;
  depth: number;
  open: boolean;
}

let tree: TreeNode[] = [];
let rows: Row[] = [];

const finished = (state: TestState): boolean => state !== 'running';
const count = (state: TestState): number => run.tests.filter((test) => test.state === state).length;

function visibleRows(): Row[] {
  tree = testTree(run.tests, options);
  if (run.tests.length === 0) {
    return [];
  }
  const state: TestState = run.running ? 'running' : run.notRun || count('failed') > 0 ? 'failed' : count('passed') > 0 ? 'passed' : 'skipped';
  const root: TreeNode = { id: ROOT, label: t('Test Results'), state, ms: run.tests.reduce((sum, test) => sum + (test.ms ?? 0), 0), test: false, children: tree };
  const result: Row[] = [];
  const add = (node: TreeNode, depth: number): void => {
    const open = !node.test && (toggled.get(node.id) ?? (node.id === ROOT || node.state === 'failed' || node.state === 'running'));
    result.push({ node, depth, open });
    if (open) {
      node.children.forEach((child) => add(child, depth + 1));
    }
  };
  add(root, 0);
  return result;
}

const STATE_NAME: Record<TestState, string> = { running: t('Running…'), passed: t('Passed'), failed: t('Failed'), skipped: t('Ignored') };
const stateIcon = (state: TestState): HTMLElement => h('span', { className: `state ${state}`, 'aria-label': STATE_NAME[state] });

function setOptions(change: Partial<Options>): void {
  options = { ...options, ...change };
  vscode.setState(options);
  render();
}

function tool(icon: string | HTMLElement, title: string, onClick: (event: MouseEvent) => void, { disabled = false, on }: { disabled?: boolean; on?: boolean } = {}): HTMLElement {
  return h('button', { className: `tool${on ? ' on' : ''}`, title, disabled, onClick, 'aria-pressed': on === undefined ? undefined : String(on) }, typeof icon === 'string' ? h('span', { className: `icon icon-${icon}` }) : icon);
}

const separator = (): HTMLElement => h('span', { className: 'separator' });

/** A menu under a button; `current`: the line with a check mark. */
function menu(button: HTMLElement, items: { label: (Node | string)[]; current: boolean; run: () => void }[]): void {
  closeMenu();
  const { left, bottom } = button.getBoundingClientRect();
  const popup = h('div', { className: 'menu', role: 'menu', style: `left:${left}px;top:${bottom + 2}px` });
  for (const item of items) {
    const line = h('div', { className: 'item', role: 'menuitem', onClick: () => (closeMenu(), item.run()) }, h('span', { className: `check${item.current ? ' icon icon-check' : ''}` }));
    line.append(...item.label);
    popup.append(line);
  }
  document.body.append(popup);
}
const closeMenu = (): void => document.querySelector('.menu')?.remove();

const SORTS: [SortBy, string][] = [
  ['none', t('In the Order of the Files')],
  ['name', t('Alphabetically')],
  ['duration', t('By Duration')],
];

/** Opens or closes every block, as far as the tests. */
function setAll(open: boolean): void {
  const set = (node: TreeNode): void => {
    if (!node.test) {
      toggled.set(node.id, open);
      node.children.forEach(set);
    }
  };
  tree.forEach(set);
  toggled.set(ROOT, true);
  render();
}

/** The failure after or before the selected row, in the order shown. */
function nextFailure(step: 1 | -1): void {
  const all: string[] = [];
  const add = (node: TreeNode): void => (node.test ? void all.push(node.id) : node.children.forEach(add));
  tree.forEach(add);
  const failed = new Set(run.tests.filter((test) => test.state === 'failed').map((test) => test.id));
  const at = all.indexOf(selected);
  const id = (step > 0 ? all.slice(at + 1) : all.slice(0, Math.max(0, at)).reverse()).find((test) => failed.has(test));
  if (id !== undefined) {
    run.tests.find((test) => test.id === id)!.parents.forEach((parent) => toggled.set(parent.id, true));
    toggled.set(ROOT, true);
    select(id, true);
  }
}

function renderBar(): void {
  const none = run.tests.length === 0;
  const failed = count('failed');
  bar.replaceChildren(
    h('span', { className: 'name', title: run.name }, run.name),
    tool('debug-rerun', t('Rerun'), () => post({ type: 'rerun' }), { disabled: run.running || run.id === 0 }),
    tool(h('span', { className: 'icon icon-debug-rerun failed-only' }), t('Rerun Failed Tests'), () => post({ type: 'rerunFailed' }), { disabled: run.running || failed === 0 }),
    tool('refresh', t('Toggle Auto-Test: runs again each time a file is saved'), () => post({ type: 'autoTest', on: !run.autoTest }), { disabled: run.id === 0, on: run.autoTest }),
    tool('debug-stop', t('Stop'), () => post({ type: 'stop' }), { disabled: !run.running }),
    separator(),
    tool('check', t('Show Passed'), () => setOptions({ passed: !options.passed }), { on: options.passed }),
    tool(h('span', { className: 'state skipped' }), t('Show Ignored'), () => setOptions({ skipped: !options.skipped }), { on: options.skipped }),
    separator(),
    tool('list-flat', t('Sort By'), (event) => menu(event.currentTarget as HTMLElement, SORTS.map(([sort, label]) => ({ label: [label], current: options.sort === sort, run: () => setOptions({ sort }) }))), { disabled: none }),
    tool('expand-all', t('Expand All'), () => setAll(true), { disabled: none }),
    tool('collapse-all', t('Collapse All'), () => setAll(false), { disabled: none }),
    tool('arrow-up', t('Previous Failed Test'), () => nextFailure(-1), { disabled: failed === 0 }),
    tool('arrow-down', t('Next Failed Test'), () => nextFailure(1), { disabled: failed === 0 }),
    tool(
      'history',
      t('Test History'),
      (event) => menu(event.currentTarget as HTMLElement, run.history.map(({ id, name, state, time }) => ({ label: [stateIcon(state), h('span', { className: 'label' }, name), h('span', { className: 'time' }, time)], current: id === run.id, run: () => post({ type: 'show', id }) }))),
      { disabled: run.history.length === 0 },
    ),
  );
}

function renderSummary(): void {
  const total = run.tests.length;
  const [failed, passed, skipped] = [count('failed'), count('passed'), count('skipped')];
  const done = failed + passed + skipped;
  const parts = [
    failed > 0 && (failed === 1 ? t('{0} test failed', failed) : t('{0} tests failed', failed)),
    passed > 0 && (failed > 0 ? t('{0} passed', passed) : passed === 1 ? t('{0} test passed', passed) : t('{0} tests passed', passed)),
    run.notRun ? (failed + passed > 0 ? t('The build failed') : t('The tests did not run')) : skipped > 0 && t('{0} ignored', skipped),
  ].filter((part) => part !== false);
  const time = run.tests.reduce((sum, test) => sum + (test.ms ?? 0), 0);
  const totals = run.running && total > done ? t('{0} of {1} tests', done, total) : [total === 1 ? t('{0} test total', total) : t('{0} tests total', total), duration(time)].join(', ');
  summary.replaceChildren(
    ...(run.id === 0
      ? []
      : [stateIcon(run.running ? 'running' : run.notRun || failed > 0 ? 'failed' : passed > 0 ? 'passed' : 'skipped'), h('span', { className: 'counts' }, [run.stopped && t('Stopped'), ...parts].filter(Boolean).join(', ')), h('span', { className: 'total' }, totals)]),
  );
  progress.className = `progress ${run.notRun || failed > 0 ? 'failed' : run.stopped ? 'stopped' : 'passed'}`;
  (progress.firstElementChild as HTMLElement).style.width = total === 0 ? '0' : `${(100 * (run.running ? done : total)) / total}%`;
}

function rowElement({ node, depth, open }: Row): HTMLElement {
  const element = h(
    'div',
    { className: `row${node.id === selected ? ' selected' : ''}`, role: 'treeitem', 'aria-level': String(depth + 1), 'aria-selected': String(node.id === selected), 'data-id': node.id, title: node.label },
    h('span', { className: `chevron${node.test ? '' : ` icon icon-chevron-${open ? 'down' : 'right'}`}` }),
    stateIcon(node.state),
    h('span', { className: 'name' }, node.label),
    node.ms !== undefined && finished(node.state) && h('span', { className: 'time' }, duration(node.ms)),
  );
  if (!node.test) {
    element.setAttribute('aria-expanded', String(open));
  }
  element.style.paddingLeft = `${4 + depth * 16}px`;
  return element;
}

/** Lines of the console: the frames of libraries folded, the others with a link. */
function consoleNodes(content: string): Node[] {
  return foldFrames(content.split('\n')).flatMap(({ library, lines }) => {
    if (library) {
      const label = h('button', { className: 'fold', title: t('Click to expand') }, lines.length === 1 ? t('<{0} internal line>', 1) : t('<{0} internal lines>', lines.length));
      const block = h('div', { className: 'folded' }, label);
      label.addEventListener('click', () => block.replaceWith(linked(lines.join('\n'))));
      return [block];
    }
    const first = run.notRun ? lines.findIndex((line) => line.startsWith('[ERROR]')) : -1;
    if (first < 0) {
      return [linked(lines.join('\n'))];
    }
    const error = linked(lines.slice(first).join('\n'));
    error.classList.add('error');
    return [...(first > 0 ? [linked(lines.slice(0, first).join('\n'))] : []), error];
  });
}

function linked(content: string): HTMLElement {
  const block = h('div', {});
  let end = 0;
  for (const { start, end: after, file, java, line } of stackFrames(content)) {
    if (start >= end) {
      const link = h('a', { href: '#' }, content.slice(start, after));
      link.dataset.target = JSON.stringify({ file, java, line });
      block.append(content.slice(end, start), link);
      end = after;
    }
  }
  block.append(content.slice(end) || (end === 0 ? '\n' : ''));
  return block;
}

const lastLines = (content: string): string => content.split('\n').slice(-MAX_LINES).join('\n');

function renderText(): void {
  currentLink = -1;
  const top = text.scrollTop;
  if (selected === ROOT) {
    text.replaceChildren(...(output ? consoleNodes(lastLines(output.replace(/\n$/, ''))) : [h('div', { className: 'empty' }, run.id === 0 ? t('Run All Tests, in the menu of a folder of the Project view, shows its results here.') : run.running ? t('Running…') : t('No output'))]));
    text.scrollTop = following ? text.scrollHeight : top;
    if (run.notRun && following) {
      // The first error: Maven writes its advice after them.
      const error = text.querySelector<HTMLElement>('.error');
      text.scrollTop += error ? error.getBoundingClientRect().top - text.getBoundingClientRect().top : 0;
    }
    return;
  }
  if (detail?.id !== selected) {
    return; // on its way
  }
  const { expected, actual, text: said } = detail;
  const state = rows.find((row) => row.node.id === selected)?.node.state ?? 'passed';
  text.replaceChildren(
    ...(expected !== undefined && actual !== undefined ? [h('div', { className: 'comparison' }, h('span', {}, t('Expected')), h('span', { className: 'expected' }, expected), h('span', {}, t('Actual')), h('span', { className: 'actual' }, actual))] : []),
    ...(said ? consoleNodes(said) : [h('div', { className: 'empty' }, finished(state) ? t('No output') : t('Running…'))]),
  );
  text.scrollTop = 0;
}

/** Up and down the stack trace: opens the file of each frame in turn. */
function nextFrame(step: 1 | -1): void {
  const links = [...text.querySelectorAll('a')];
  const next = links[currentLink + step] as HTMLAnchorElement | undefined;
  if (next) {
    currentLink += step;
    next.scrollIntoView({ block: 'nearest' });
    openLink(next);
  }
}

function openLink(link: HTMLElement): void {
  text.querySelector('a.current')?.classList.remove('current');
  link.classList.add('current');
  post({ type: 'link', target: JSON.parse(link.dataset.target!) as FrameTarget, test: selected === ROOT ? undefined : selected });
}

function renderSide(): void {
  text.classList.toggle('wrap', options.wrap);
  side.replaceChildren(
    tool('arrow-up', t('Up the Stack Trace'), () => nextFrame(-1)),
    tool('arrow-down', t('Down the Stack Trace'), () => nextFrame(1)),
    tool('menu', t('Soft-Wrap'), () => setOptions({ wrap: !options.wrap }), { on: options.wrap }),
    tool('desktop-download', t('Scroll to the End'), () => {
      following = true;
      text.scrollTop = text.scrollHeight;
    }),
    tool('trash', t('Clear All'), () => {
      if (selected === ROOT) {
        output = '';
      }
      text.replaceChildren();
    }),
  );
}

function render(): void {
  rows = visibleRows();
  renderBar();
  renderSummary();
  renderSide();
  const top = list.scrollTop;
  list.replaceChildren(...rows.map(rowElement));
  list.scrollTop = top;
}

/** Asks what the tests of a row said. */
function ask(): void {
  if (selected !== ROOT) {
    const tests = run.tests.filter((test) => test.id === selected || test.parents.some((parent) => parent.id === selected));
    post({ type: 'select', id: selected, tests: tests.map((test) => test.id) });
  }
}

function select(id: string, reveal = false): void {
  selected = id;
  following = true;
  ask();
  render();
  renderText();
  if (reveal) {
    list.querySelector('.row.selected')?.scrollIntoView({ block: 'nearest' });
  }
}

function toggle(row: Row, open = !row.open): void {
  toggled.set(row.node.id, open);
  render();
}

const rowAt = (target: EventTarget | null): Row | undefined => {
  const id = (target as HTMLElement).closest<HTMLElement>('.row')?.dataset.id;
  return rows.find((row) => row.node.id === id);
};

list.addEventListener('click', (event) => {
  const row = rowAt(event.target);
  if (!row) {
    return;
  }
  if ((event.target as HTMLElement).classList.contains('chevron') && !row.node.test) {
    toggle(row);
    return;
  }
  // Not `dblclick`: the first click redraws the rows, so the two clicks are not on the same element.
  if (event.detail === 2) {
    if (row.node.test) {
      post({ type: 'open', id: row.node.id });
    } else {
      toggle(row);
    }
    return;
  }
  select(row.node.id);
});

list.addEventListener('keydown', (event) => {
  const index = rows.findIndex((row) => row.node.id === selected);
  const row = rows[index] as Row | undefined;
  const parent = () => rows.slice(0, index).reverse().find((r) => r.depth < row!.depth);
  switch (event.key) {
    case 'ArrowDown':
    case 'ArrowUp': {
      const next = rows[index < 0 ? 0 : index + (event.key === 'ArrowDown' ? 1 : -1)] as Row | undefined;
      if (next) {
        select(next.node.id, true);
      }
      break;
    }
    case 'ArrowRight':
      if (row && !row.node.test) {
        toggle(row, true);
      }
      break;
    case 'ArrowLeft':
      if (row?.open) {
        toggle(row, false);
      } else if (row && parent()) {
        select(parent()!.node.id, true);
      }
      break;
    case 'Enter':
    case 'F4':
      if (row?.node.test) {
        post({ type: 'open', id: row.node.id });
      } else if (row) {
        toggle(row);
      }
      break;
    default:
      return;
  }
  event.preventDefault();
});

text.addEventListener('click', (event) => {
  const link = (event.target as HTMLElement).closest<HTMLElement>('a');
  if (link) {
    event.preventDefault();
    currentLink = [...text.querySelectorAll('a')].indexOf(link as HTMLAnchorElement);
    openLink(link);
  }
});
text.addEventListener('scroll', () => (following = text.scrollTop + text.clientHeight >= text.scrollHeight - 4));
document.addEventListener('mousedown', (event) => !(event.target as HTMLElement).closest('.menu') && closeMenu());
document.addEventListener('keydown', (event) => event.key === 'Escape' && closeMenu());
window.addEventListener('blur', closeMenu);

window.addEventListener('message', (event: MessageEvent<ToTestsWebview>) => {
  const message = event.data;
  if (message.type === 'detail') {
    if (message.detail.id === selected) {
      detail = message.detail;
      renderText();
    }
    return;
  }
  if (message.type === 'output') {
    if (message.id === run.id) {
      output = message.all ? message.text : output + message.text;
      if (selected === ROOT) {
        renderText();
      }
    }
    return;
  }
  const before = run;
  run = message.run;
  if (run.id !== before.id) {
    toggled.clear();
    detail = undefined;
    output = '';
    select(run.selected ?? ROOT, true);
  } else if (before.running && !run.running) {
    // At the end, the first failure, unless another test was chosen meanwhile.
    select(selected === ROOT && run.selected !== undefined ? run.selected : selected, true);
  } else {
    render();
    if (run.running) {
      ask(); // the selected test may have its result now
    }
  }
});

render();
renderText();
post({ type: 'ready' });
