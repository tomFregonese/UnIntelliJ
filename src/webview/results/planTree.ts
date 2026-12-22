/** Explain Plan: the operations as a tree whose rows can be folded, with their figures in columns. */
import type { PlanRow, ResultTab } from '../../database/resultsProtocol';
import { h } from './dom';

/** Folded rows by tab. */
const folded = new Map<string, Set<number>>();

const hasChildren = (tree: readonly PlanRow[], i: number): boolean => (tree[i + 1]?.depth ?? 0) > tree[i].depth;

/** Rows under a folded one are left out. */
export function visibleRows(tree: readonly PlanRow[], closed: ReadonlySet<number>): number[] {
  const shown: number[] = [];
  let hiddenBelow = Infinity;
  tree.forEach((row, i) => {
    if (row.depth > hiddenBelow) {
      return;
    }
    hiddenBelow = closed.has(i) ? row.depth : Infinity;
    shown.push(i);
  });
  return shown;
}

export function planTree(tab: ResultTab, tree: readonly PlanRow[], render: () => void): HTMLElement {
  let closed = folded.get(tab.id);
  if (!closed) {
    folded.set(tab.id, (closed = new Set()));
  }
  const toggle = (i: number): void => {
    if (!closed.delete(i)) {
      closed.add(i);
    }
    render();
  };
  const row = (i: number): HTMLElement => {
    const parent = hasChildren(tree, i);
    const [operation, ...values] = tab.rows[i];
    return h(
      'tr',
      { title: tree[i].details },
      h(
        'td',
        { className: 'operation', style: `padding-left:${8 + tree[i].depth * 16}px`, onDblclick: () => parent && toggle(i) },
        h('span', { className: `fold${parent ? ` icon icon-chevron-${closed.has(i) ? 'right' : 'down'}` : ''}`, onClick: () => parent && toggle(i) }),
        operation,
      ),
      ...values.map((v, c) => h('td', { className: c > 0 ? 'figure' : 'params', title: c === 0 && v ? `${v}\n${tree[i].details}` : undefined }, v ?? '')),
    );
  };
  return h(
    'div',
    { className: 'grid-wrap' },
    h('table', { className: 'grid plan' }, h('thead', {}, h('tr', {}, ...tab.columns.map((c, i) => h('th', { className: i > 1 ? 'figure' : '' }, c)))), h('tbody', {}, ...visibleRows(tree, closed).map(row))),
  );
}
