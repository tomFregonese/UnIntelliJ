import { describe, expect, it } from 'vitest';
import { deletedLines, Range } from '../../src/editor/safeDeleteLogic';

/** Deletes what is between « and »; `others` are the texts of the neighbours. */
function remove(source: string, ...others: string[]): string | undefined {
  const text = source.replace(/[«»]/g, '');
  const place = (offset: number) => ({ line: text.slice(0, offset).split('\n').length - 1, character: offset - (text.lastIndexOf('\n', offset - 1) + 1) });
  const rangeOf = (from: number, to: number): Range => ({ start: place(from), end: place(to) });
  const start = source.indexOf('«');
  const lines = text.split('\n');
  const result = deletedLines(lines, rangeOf(start, source.indexOf('»') - 1), others.map((o) => rangeOf(text.indexOf(o), text.indexOf(o) + o.length)));
  return result && [...lines.slice(0, result.first), ...lines.slice(result.last + 1)].join('\n');
}

describe('Safe Delete', () => {
  it('takes the comments right above and one blank line', () => {
    expect(remove('class A {\n  a() {}\n\n  /**\n   * Why.\n   */\n  // more\n  «b() {\n  }»\n\n  c() {}\n}')).toBe('class A {\n  a() {}\n\n  c() {}\n}');
    expect(remove('class A {\n  a() {}\n\n  «b() {}»\n}')).toBe('class A {\n  a() {}\n}');
    expect(remove('class A {\n  «a() {}»\n\n  b() {}\n}')).toBe('class A {\n  b() {}\n}');
  });

  it('leaves comments that are not about it', () => {
    expect(remove('// License\n\n«function a() {}»\nb();')).toBe('// License\n\nb();');
    expect(remove('// #region x\n«function a() {}»\nb();')).toBe('// #region x\nb();');
    expect(remove('x(); /* y */\n«function a() {}»\nb();')).toBe('x(); /* y */\nb();');
  });

  it('includes the words around a variable', () => {
    expect(remove('export const «a = 1»; // one\nb();')).toBe('b();');
  });

  it('refuses to cut a line shared with something else', () => {
    expect(remove('const «a = 1», b = 2;', 'b = 2')).toBeUndefined();
    expect(remove('«int a», b;', 'b')).toBeUndefined();
    expect(remove('foo(); «function a() {}»')).toBeUndefined();
    expect(remove('const «a = 1»,\n  b = 2;')).toBeUndefined();
    expect(remove('const a = 1,\n  «b = 2»;')).toBeUndefined();
    expect(remove('enum E {\n  A,\n  «B»;\n  int x;\n}')).toBeUndefined();
    expect(remove('enum E {\n  A,\n  «B»,\n  C,\n}')).toBe('enum E {\n  A,\n  C,\n}');
  });
});
