import { describe, expect, it } from 'vitest';
import { explainPrefix, h2Plan, postgresPlan } from '../../src/database/explainLogic';
import { changesData } from '../../src/database/sqlLogic';

const node = (type: string, more: Record<string, unknown> = {}) => ({ 'Node Type': type, 'Parallel Aware': false, 'Startup Cost': 1, 'Total Cost': 9.5, 'Plan Rows': 49, 'Plan Width': 9, ...more });
const answer = (plan: unknown, more = {}) => [{ Plan: plan, ...more }];

describe('explainPrefix', () => {
  it('follows the server', () => {
    expect(explainPrefix('postgresql', 'plan')).toBe('EXPLAIN (FORMAT JSON) ');
    expect(explainPrefix(undefined, 'analyse')).toBe('EXPLAIN (ANALYZE, FORMAT JSON) ');
    expect(explainPrefix('h2', 'plan')).toBe('EXPLAIN ');
    expect(explainPrefix('h2', 'analyse')).toBe('EXPLAIN ANALYZE ');
  });
});

describe('postgresPlan', () => {
  const join = node('Hash Join', {
    'Join Type': 'Left',
    'Hash Cond': '(o.customer_id = c.id)',
    Plans: [node('Seq Scan', { 'Parallel Aware': true, 'Relation Name': 'orders', Alias: 'o', Filter: "(state = 'open'::text)" }), node('Hash', { Plans: [node('Index Scan', { 'Relation Name': 'customer', Alias: 'customer', 'Index Name': 'customer_pkey' })] })],
  });

  it('lays the operations out as a tree', () => {
    const plan = postgresPlan(answer(join), 'plan');
    expect(plan.columns).toEqual(['Operation', 'Params', 'Rows', 'Total Cost']);
    expect(plan.rows).toEqual([
      ['Hash Left Join', 'Hash Cond: (o.customer_id = c.id)', 49, 9.5],
      ['Parallel Seq Scan', "orders o; Filter: (state = 'open'::text)", 49, 9.5],
      ['Hash', '', 49, 9.5],
      ['Index Scan', 'customer; index customer_pkey', 49, 9.5],
    ]);
    expect(plan.tree.map((r) => r.depth)).toEqual([0, 1, 1, 2]);
    expect(plan.tree[0].details).toBe('Plan Width: 9\nHash Cond: (o.customer_id = c.id)');
    expect(plan.notes).toEqual([]);
  });

  it('adds what was measured', () => {
    const plan = postgresPlan(answer(node('Sort', { 'Sort Key': ['a DESC', 'b'], 'Actual Rows': 5, 'Actual Loops': 2, 'Actual Total Time': 3.4 }), { 'Planning Time': 0.4, 'Execution Time': 4.1 }), 'analyse');
    expect(plan.columns.slice(4)).toEqual(['Actual Rows', 'Loops', 'Actual Time (ms)']);
    expect(plan.rows).toEqual([['Sort', 'Sort Key: a DESC, b', 49, 9.5, 5, 2, 3.4]]);
    expect(plan.notes).toEqual(['Planning: 0.4 ms, execution: 4.1 ms']);
  });

  it('shows a statement that never ran', () => {
    expect(postgresPlan(answer(node('Index Scan', { 'Actual Rows': 0, 'Actual Loops': 0, 'Actual Total Time': 0 })), 'analyse').rows[0].slice(4)).toEqual([0, 0, 0]);
  });
});

describe('h2Plan', () => {
  it('has one row per line', () => {
    expect(h2Plan('SELECT\n    1')).toMatchObject({ rows: [['SELECT'], ['    1']], tree: [] });
  });
});

describe('changesData', () => {
  it('sees changes inside a WITH', () => {
    expect(changesData('WITH gone AS (DELETE FROM a WHERE x = 1 RETURNING *) SELECT * FROM gone')).toBe(true);
    expect(changesData('delete from a')).toBe(true);
    expect(changesData("WITH a AS (SELECT 'delete') SELECT * FROM a")).toBe(false);
    expect(changesData('SELECT * FROM a FOR UPDATE')).toBe(false);
  });
});
