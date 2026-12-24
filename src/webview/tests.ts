/** Tests tool window (runs in the webview): tests by module and class on the left, error of the selected one on the right. */
import { setLanguage, t, type Language } from '../i18n/i18n';
import { duration, testTree, TreeNode } from '../testing/testsLogic';
import type { FromTestsWebview, TestDetail, TestRunModel, TestState, ToTestsWebview } from '../testing/testsProtocol';
import { h } from './results/dom';

setLanguage((document.body.dataset.lang as Language | undefined) ?? 'en');

declare function acquireVsCodeApi(): { postMessage(message: FromTestsWebview): void };
const vscode = acquireVsCodeApi();
const post = (message: FromTestsWebview): void => vscode.postMessage(message);

let run: TestRunModel = { running: false, tests: [] };
let selected: string | undefined;
let detail: TestDetail | undefined;
let onlyFailures = false;
/** Blocks opened or closed by hand; the others are open when they have a failure. */
const toggled = new Map<string, boolean>();

const toolbar = h('div', { className: 'toolbar' });
const list = h('div', { className: 'list', tabindex: '0', role: 'tree', 'aria-label': t('Tests') });
const pane = h('div', { className: 'detail', tabindex: '0' });
document.getElementById('app')!.append(toolbar, h('div', { className: 'main' }, list, pane));

interface Row {
  node: TreeNode;
  depth: number;
  open: boolean;
}

let rows: Row[] = [];

function visibleRows(): Row[] {
  const result: Row[] = [];
  const add = (node: TreeNode, depth: number): void => {
    const open = !node.test && (toggled.get(node.id) ?? (node.state === 'failed' || node.state === 'running'));
    result.push({ node, depth, open });
    if (open) {
      node.children.forEach((child) => add(child, depth + 1));
    }
  };
  testTree(run.tests, onlyFailures).forEach((node) => add(node, 0));
  return result;
}

const STATE_ICON: Record<TestState, string> = { running: '', passed: '✓', failed: '✕', skipped: '–' };
const STATE_NAME: Record<TestState, string> = { running: 'Running…', passed: 'Passed', failed: 'Failed', skipped: 'Skipped' };

const tool = (icon: string, title: string, message: FromTestsWebview, disabled: boolean): HTMLElement =>
  h('button', { className: 'tool', title, disabled, onClick: () => post(message) }, h('span', { className: `icon icon-${icon}` }));

function renderToolbar(): void {
  const count = (state: TestState) => run.tests.filter((test) => test.state === state).length;
  const failed = count('failed');
  const filter = h(
    'button',
    {
      className: onlyFailures ? 'tool on' : 'tool',
      title: t('Show only failures'),
      'aria-pressed': String(onlyFailures),
      onClick: () => {
        onlyFailures = !onlyFailures;
        render();
      },
    },
    h('span', { className: 'icon icon-filter' }),
  );
  const parts = [
    failed > 0 && h('span', { className: 'failed' }, t('{0} failed', failed)),
    count('passed') > 0 && h('span', { className: 'passed' }, t('{0} passed', count('passed'))),
    count('skipped') > 0 && h('span', {}, t('{0} skipped', count('skipped'))),
    run.running && h('span', {}, t('Running…')),
  ];
  const none = run.tests.length === 0;
  toolbar.replaceChildren(
    tool('debug-rerun', t('Rerun'), { type: 'rerun' }, run.running || none),
    tool('debug-restart', t('Rerun Failed Tests'), { type: 'rerunFailed' }, run.running || failed === 0),
    tool('debug-stop', t('Stop'), { type: 'stop' }, !run.running),
    filter,
    h('span', { className: 'summary' }, ...parts),
  );
}

function rowElement({ node, depth, open }: Row): HTMLElement {
  const element = h(
    'div',
    { className: `row ${node.state}${node.id === selected ? ' selected' : ''}`, role: 'treeitem', 'aria-level': String(depth + 1), 'aria-selected': String(node.id === selected), title: t(STATE_NAME[node.state]) },
    h('span', { className: `chevron${node.test ? '' : ` icon icon-chevron-${open ? 'down' : 'right'}`}` }),
    h('span', { className: 'state' }, STATE_ICON[node.state]),
    h('span', { className: 'name' }, node.label),
    node.ms !== undefined && h('span', { className: 'time' }, duration(node.ms)),
  );
  if (!node.test) {
    element.setAttribute('aria-expanded', String(open));
  }
  element.dataset.id = node.id;
  element.style.paddingLeft = `${4 + depth * 16}px`;
  return element;
}

function renderDetail(): void {
  const test = run.tests.find((x) => x.id === selected);
  if (!test || !detail || detail.id !== selected) {
    pane.replaceChildren(h('div', { className: 'empty' }, run.tests.length === 0 ? t('Run All Tests, in the menu of a folder of the Project view, shows its results here.') : t('Select a test to see its error or its output.')));
    return;
  }
  const { expected, actual, message, links, output } = detail;
  const text = h('pre', { className: 'message' });
  let end = 0;
  links.forEach((link, index) => {
    text.append((message ?? '').slice(end, link.start), h('a', { href: '#', 'data-index': String(index) }, (message ?? '').slice(link.start, link.end)));
    end = link.end;
  });
  text.append((message ?? '').slice(end));
  pane.replaceChildren(
    ...(expected !== undefined && actual !== undefined
      ? [h('div', { className: 'comparison' }, h('span', {}, t('Expected')), h('pre', { className: 'expected' }, expected), h('span', {}, t('Actual')), h('pre', { className: 'actual' }, actual))]
      : []),
    ...(message ? [text] : []),
    ...(output ? [h('div', { className: 'heading' }, t('Output')), h('pre', {}, output)] : []),
    ...(message || output ? [] : [h('div', { className: 'empty' }, t(STATE_NAME[test.state]))]),
  );
}

function render(): void {
  rows = visibleRows();
  renderToolbar();
  const top = list.scrollTop;
  list.replaceChildren(...rows.map(rowElement));
  list.scrollTop = top;
  renderDetail();
}

function select(id: string, reveal = false): void {
  selected = id;
  if (run.tests.some((test) => test.id === id)) {
    post({ type: 'select', id });
  }
  render();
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

pane.addEventListener('click', (event) => {
  const index = (event.target as HTMLElement).dataset.index;
  if (index !== undefined && detail) {
    event.preventDefault();
    post({ type: 'link', id: detail.id, index: Number(index) });
  }
});

window.addEventListener('message', (event: MessageEvent<ToTestsWebview>) => {
  const message = event.data;
  if (message.type === 'detail') {
    if (message.detail.id === selected) {
      detail = message.detail;
      renderDetail();
    }
    return;
  }
  const ended = run.running && !message.run.running;
  if (!run.running && message.run.running) {
    toggled.clear();
    selected = undefined;
    detail = undefined;
  }
  run = message.run;
  if (run.selected && (ended || selected === undefined)) {
    select(run.selected, true);
  } else if (ended && selected) {
    select(selected);
  } else {
    render();
  }
});

render();
post({ type: 'ready' });
