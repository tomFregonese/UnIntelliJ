// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import type { ResultTab } from '../../src/database/resultsProtocol';
import { planTree, visibleRows } from '../../src/webview/results/planTree';

const tree = [0, 1, 2, 1].map((depth) => ({ depth, details: `depth ${depth}` }));

describe('visibleRows', () => {
  it('leaves out what is under a folded row', () => {
    expect(visibleRows(tree, new Set())).toEqual([0, 1, 2, 3]);
    expect(visibleRows(tree, new Set([1]))).toEqual([0, 1, 3]);
    expect(visibleRows(tree, new Set([0, 1]))).toEqual([0]);
  });
});

describe('planTree', () => {
  const tab = { id: 'r1', columns: ['Operation', 'Params', 'Rows'], rows: [['Join', '', '4'], ['Hash', '', '2'], ['Scan', 'a', '2'], ['Scan', 'b', null]] } as unknown as ResultTab;
  const render = (): void => document.body.replaceChildren(planTree(tab, tree, render));
  const operations = () => [...document.querySelectorAll('.operation')].map((e) => e.textContent);
  beforeEach(render);

  it('folds and unfolds a row', () => {
    expect(operations()).toEqual(['Join', 'Hash', 'Scan', 'Scan']);
    expect(document.querySelectorAll('.fold.icon')).toHaveLength(2);
    document.querySelectorAll<HTMLElement>('.fold')[1].click();
    expect(operations()).toEqual(['Join', 'Hash', 'Scan']);
    expect(document.querySelector('.icon-chevron-right')).not.toBeNull();
    document.querySelectorAll<HTMLElement>('.fold')[1].click();
    expect(operations()).toHaveLength(4);
  });
});
