/**
 * IntelliJ's Explain Plan and Explain Analyse: the statement sent, and the server's answer as a
 * tree of operations laid out in rows. Pure: no `vscode` import.
 */
import { t } from '../i18n/i18n';
import type { Driver } from './dataSourceLogic';
import type { PlanRow } from './resultsProtocol';

/** `plan` only asks how the statement would run; `analyse` runs it and measures each step. */
export type ExplainMode = 'plan' | 'analyse';

/** What comes before the statement: its length also shifts the error positions of the server. */
export function explainPrefix(driver: Driver | undefined, mode: ExplainMode): string {
  if (driver === 'h2') {
    return mode === 'analyse' ? 'EXPLAIN ANALYZE ' : 'EXPLAIN ';
  }
  return mode === 'analyse' ? 'EXPLAIN (ANALYZE, FORMAT JSON) ' : 'EXPLAIN (FORMAT JSON) ';
}

export interface Plan {
  columns: string[];
  rows: (string | number | null)[][];
  /** Depth and details of each row. */
  tree: PlanRow[];
  notes: string[];
}

type PlanNode = Record<string, unknown> & { Plans?: PlanNode[] };

/** Properties with a column of their own, or that only repeat the shape of the tree. */
const SHOWN = new Set(['Node Type', 'Plans', 'Plan Rows', 'Startup Cost', 'Total Cost', 'Actual Rows', 'Actual Loops', 'Actual Startup Time', 'Actual Total Time', 'Relation Name', 'Schema', 'Alias', 'Index Name', 'Parent Relationship', 'Join Type']);

const text = (value: unknown): string => (Array.isArray(value) ? value.map(text).join(', ') : typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value));

/** `Hash Join` with its join type when it is not a plain one: `Hash Left Join`, like psql. */
function operation(node: PlanNode): string {
  const type = String(node['Node Type']);
  const join = node['Join Type'];
  const name = join && join !== 'Inner' ? (/ Join$/.test(type) ? type.replace(/ Join$/, ` ${text(join)} Join`) : `${type} ${text(join)} Join`) : type;
  return node['Parallel Aware'] === true ? `Parallel ${name}` : name;
}

/** The table and index read, then the conditions. */
function params(node: PlanNode): string {
  const relation = node['Relation Name'];
  const alias = node.Alias;
  const parts = [
    relation ? `${text(relation)}${alias && alias !== relation ? ` ${text(alias)}` : ''}` : alias ? text(alias) : '',
    node['Index Name'] ? `index ${text(node['Index Name'])}` : '',
    ...Object.entries(node)
      .filter(([name]) => / Cond$|^Filter$| Filter$| Key$/.test(name))
      .map(([name, value]) => `${name}: ${text(value)}`),
  ];
  return parts.filter(Boolean).join('; ');
}

const value = (v: unknown): number | null => (typeof v === 'number' ? v : null);

/** The answer of PostgreSQL to `EXPLAIN (FORMAT JSON)`, already parsed by its driver. */
export function postgresPlan(answer: unknown, mode: ExplainMode): Plan {
  const explained = (answer as (Record<string, unknown> & { Plan: PlanNode })[])[0];
  const analysed = mode === 'analyse';
  const plan: Plan = { columns: [t('Operation'), t('Params'), t('Rows'), t('Total Cost'), ...(analysed ? [t('Actual Rows'), t('Loops'), t('Actual Time (ms)')] : [])], rows: [], tree: [], notes: [] };
  const add = (node: PlanNode, depth: number): void => {
    plan.rows.push([
      operation(node),
      params(node),
      value(node['Plan Rows']),
      value(node['Total Cost']),
      ...(analysed ? [value(node['Actual Rows']), value(node['Actual Loops']), value(node['Actual Total Time'])] : []),
    ]);
    const details = Object.entries(node).filter(([name, v]) => !SHOWN.has(name) && v !== false);
    plan.tree.push({ depth, details: details.map(([name, v]) => `${name}: ${text(v)}`).join('\n') });
    node.Plans?.forEach((child) => add(child, depth + 1));
  };
  add(explained.Plan, 0);
  if (analysed) {
    plan.notes.push(t('Planning: {0} ms, execution: {1} ms', String(explained['Planning Time']), String(explained['Execution Time'])));
  }
  return plan;
}

/** H2 answers with the statement itself, annotated with the indexes it uses: one row per line. */
export function h2Plan(answer: unknown): Plan {
  const lines = String(answer).split(/\r?\n/);
  return { columns: [t('Plan')], rows: lines.map((line) => [line]), tree: [], notes: [] };
}
