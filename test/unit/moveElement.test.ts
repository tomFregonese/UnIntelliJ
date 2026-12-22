import { describe, expect, it } from 'vitest';
import { moveAttribute, moveElement } from '../../src/editor/moveElementLogic';
import type { Lexer } from '../../src/indexing/lexer';

/** Moves the element at the caret `|` (or the selection between two of them); the caret is in the result. */
function move(source: string, direction: 'left' | 'right', language: Lexer | 'html' = 'java'): string | undefined {
  const parts = source.split('|');
  const text = parts.join('');
  const from = parts[0].length;
  const to = parts.length > 2 ? from + parts[1].length : from;
  const result = language === 'html' ? moveAttribute(text, [from, to], direction) : moveElement(text, [from, to], direction, language);
  if (!result) {
    return undefined;
  }
  const next = text.slice(0, result.start) + result.text + text.slice(result.end);
  const at = from + result.shift;
  return `${next.slice(0, at)}|${next.slice(at)}`;
}

describe('Move Element Left / Right', () => {
  it('exchanges arguments, and stops at the ends', () => {
    expect(move('foo(a, b|b, "c, d");', 'right')).toBe('foo(a, "c, d", b|b);');
    expect(move('foo(a, b|b, "c, d");', 'left')).toBe('foo(b|b, a, "c, d");');
    expect(move('foo(|a, b);', 'left')).toBeUndefined();
    expect(move('foo(a, b|);', 'right')).toBeUndefined();
  });

  it('takes the closest list with a neighbour', () => {
    expect(move('foo(bar(|x), y);', 'right')).toBe('foo(y, bar(|x));');
    expect(move('foo(bar(|x, z), y);', 'right')).toBe('foo(bar(z, |x), y);');
    expect(move('foo({ a: |1 }, y);', 'right', 'ts')).toBe('foo(y, { a: |1 });');
  });

  it('does not cut generic types, nor mistake a comparison for one', () => {
    expect(move('void m(Map<String, List<A>> |x, int y) {}', 'right')).toBe('void m(int y, Map<String, List<A>> |x) {}');
    expect(move('Map<|String, List<A>> x;', 'right')).toBe('Map<List<A>, |String> x;');
    expect(move('foo(|a < b, c > d);', 'right')).toBe('foo(c > d, |a < b);');
  });

  it('keeps line breaks and comments where they are', () => {
    expect(move('foo(\r\n  |a, // one\r\n  b // two\r\n);', 'right', 'ts')).toBe('foo(\r\n  b, // one\r\n  |a // two\r\n);');
    expect(move('const l = [\n  |1,\n  2,\n];', 'right', 'ts')).toBe('const l = [\n  2,\n  |1,\n];');
  });

  it('moves the whole selection', () => {
    expect(move('foo(|a, b|, c);', 'right')).toBe('foo(c, |a, b);');
  });

  it('leaves statements alone', () => {
    expect(move('foo(() -> { |a(); }, b);', 'right')).toBeUndefined();
    expect(move('foo(() => { |a() }, b)', 'right', 'ts')).toBeUndefined();
    expect(move('if (x, y) { |a() }', 'right', 'ts')).toBeUndefined();
    expect(move('for (int i = 0; |i < 3; i++) {}', 'right')).toBeUndefined();
    expect(move('foo(|a, b', 'right')).toBeUndefined();
  });

  it('exchanges the attributes of a tag', () => {
    const tag = '<input type="te|xt" [value]="a > b" (blur)="f(1, 2)" disabled />';
    expect(move(tag, 'right', 'html')).toBe('<input [value]="a > b" type="te|xt" (blur)="f(1, 2)" disabled />');
    expect(move('<a\n  x="1"\n  dis|abled>', 'left', 'html')).toBe('<a\n  dis|abled\n  x="1">');
    expect(move('<a x="1" y="2">te|xt</a>', 'right', 'html')).toBeUndefined();
  });
});
