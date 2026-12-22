/** A value given by the debugger, and what is known of its fields. */
export interface ValueNode {
  /** Field name; none for the result itself. */
  name?: string;
  value: string;
  type?: string;
  /** Given to the debugger to read the fields; 0 when there are none. */
  reference: number;
  children?: ValueNode[];
  open?: boolean;
}

export interface ValueRow {
  node: ValueNode;
  depth: number;
}

/** The rows on screen: the fields of the open values, in order. */
export function visibleRows(node: ValueNode, depth = 0): ValueRow[] {
  return [{ node, depth }, ...(node.open ? (node.children ?? []).flatMap((child) => visibleRows(child, depth + 1)) : [])];
}

const MAX_HISTORY = 30;

/** Latest first, without repeats. */
export function remember(history: readonly string[], expression: string): string[] {
  return [expression, ...history.filter((e) => e !== expression)].slice(0, MAX_HISTORY);
}

/** On one line: a value may hold line breaks, which a list row cannot show. */
export function oneLine(value: string): string {
  return value.replace(/\s*\r?\n\s*/g, ' ');
}
