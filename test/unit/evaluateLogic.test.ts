import { describe, expect, it } from 'vitest';
import { oneLine, remember, visibleRows } from '../../src/run/evaluateLogic';

describe('Evaluate Expression', () => {
  it('shows the fields of the open values only', () => {
    const closed = { name: 'b', value: '{…}', reference: 3, children: [{ name: 'hidden', value: '1', reference: 0 }] };
    const inner = { name: 'a', value: '{…}', reference: 2, open: true, children: [{ name: 'x', value: '1', reference: 0 }] };
    const rows = visibleRows({ value: '{…}', reference: 1, open: true, children: [inner, closed] });
    expect(rows.map(({ node, depth }) => `${depth} ${node.name ?? ''}`)).toEqual(['0 ', '1 a', '2 x', '1 b']);
  });

  it('keeps the latest expression first, once', () => {
    expect(remember(['a', 'b', 'c'], 'b')).toEqual(['b', 'a', 'c']);
    expect(remember(Array.from({ length: 30 }, (_, i) => `e${i}`), 'new')).toHaveLength(30);
  });

  it('puts a value on one line', () => {
    expect(oneLine('{\n  a: 1,\r\n  b: 2\n}')).toBe('{ a: 1, b: 2 }');
  });
});
