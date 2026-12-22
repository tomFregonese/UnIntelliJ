import { describe, expect, it } from 'vitest';
import type { Lexer } from '../../src/indexing/lexer';
import { unwrapCode, unwrapTags, UnwrapOption } from '../../src/editor/unwrapLogic';

/** Runs the action called `label` at the caret `|`; the result has its caret too. */
function run(source: string, label: string, language: Lexer | 'html' | 'xml' = 'java'): string {
  const { text, options } = read(source, language);
  const option = options.find((o) => o.label === label);
  if (!option) {
    throw new Error(`No ${label} in ${options.map((o) => o.label).join(', ')}`);
  }
  const lines = text.split('\n');
  const offset = (all: string[], p: { line: number; col: number }) => all.slice(0, p.line).reduce((sum, l) => sum + l.length + 1, 0) + p.col;
  const next = text.slice(0, offset(lines, option.range.start)) + option.text + text.slice(offset(lines, option.range.end));
  const caret = offset(next.split('\n'), option.caret);
  return `${next.slice(0, caret)}|${next.slice(caret)}`;
}

function read(source: string, language: Lexer | 'html' | 'xml'): { text: string; options: UnwrapOption[] } {
  const before = source.slice(0, source.indexOf('|')).split('\n');
  const caret = { line: before.length - 1, col: before.at(-1)!.length };
  const text = source.replace('|', '');
  return { text, options: language === 'html' || language === 'xml' ? unwrapTags(text, caret, language) : unwrapCode(text, caret, language) };
}
const labels = (source: string, language: Lexer | 'html' | 'xml' = 'java') => read(source, language).options.map((o) => o.label);

describe('Unwrap/Remove in code', () => {
  it('takes an if away, with its indentation, and keeps the caret in place', () => {
    expect(run('void m() {\n    if (a) {\n        b(1,\n            2);\n\n        c(|);\n    }\n    d();\n}', "Unwrap 'if…'")).toBe('void m() {\n    b(1,\n        2);\n\n    c(|);\n    d();\n}');
  });

  it('lists what is around the caret, the closest first', () => {
    const source = 'class A { void m() {\n for (;;) {\n  try {\n   while (x) {\n    |y();\n   }\n  } catch (E e) { }\n }\n} }';
    expect(labels(source)).toEqual(["Unwrap 'while…'", "Unwrap 'try…'", "Unwrap 'for…'"]);
    expect(labels('class A { void m() { |a(); } }')).toEqual([]);
  });

  it('handles each branch of if … else if … else', () => {
    const chain = (one: string, two: string, three: string) => `{\n  if (a) {\n    ${one}one();\n  } else if (b) {\n    ${two}two();\n  } else {\n    ${three}three();\n  }\n}`;
    expect(labels(chain('', '', '|'))).toEqual(["Unwrap 'else…'", "Remove 'else…'", "Unwrap 'if…'"]);
    expect(run(chain('', '', '|'), "Unwrap 'else…'")).toBe('{\n  |three();\n}');
    expect(run(chain('', '|', ''), "Unwrap 'else if…'")).toBe('{\n  |two();\n}');
    expect(run(chain('', '|', ''), "Remove 'else if…'")).toBe('{\n  if (a) {\n    one();\n  }| else {\n    three();\n  }\n}');
    expect(run(chain('', '', '|'), "Remove 'else…'")).toBe('{\n  if (a) {\n    one();\n  } else if (b) {\n    two();\n  }|\n}');
  });

  it('keeps the body and the finally of a try', () => {
    const source = 'x();\ntry (var r = open()) {\n    |a();\n} catch (A e) {\n    b();\n} finally {\n    c();\n}\n';
    expect(run(source, "Unwrap 'try…'")).toBe('x();\n|a();\nc();\n');
    expect(run('try {\n} catch (A e) {\n    |b();\n} catch (B e) {\n}', "Remove 'catch…'")).toBe('try {\n}| catch (B e) {\n}');
    expect(labels('try {\n} catch (A e) {\n    |b();\n}')).toEqual(["Unwrap 'try…'"]);
  });

  it('handles do, bodies without braces, one-line and empty ones', () => {
    expect(run('do {\n    |a();\n} while (x);\nb();', "Unwrap 'do…'")).toBe('|a();\nb();');
    expect(labels('do {\n    a();\n} while (|x);')).toEqual(["Unwrap 'do…'"]);
    expect(run('  if (a)\n      |b();\n  else c();\n', "Unwrap 'if…'")).toBe('  |b();\n');
    expect(run('case 1: if (a) { |b(); } break;', "Unwrap 'if…'")).toBe('case 1: |b(); break;');
    expect(run('a();\nif (x) {|\n}\nb();', "Unwrap 'if…'")).toBe('a();\n|b();');
    expect(labels('if (a)\n  |b()\nc()\n', 'ts')).toEqual([]);
  });

  it('keeps comments, and the spaces of template strings', () => {
    expect(run('if (a) { // why\n    |b(); // so\n}', "Unwrap 'if…'")).toBe('// why\n|b(); // so');
    expect(run('  if (a) {\n    |b(`x\n      y`);\n    c();\n  }', "Unwrap 'if…'", 'ts')).toBe('  |b(`x\n      y`);\n  c();');
  });

  it('unwraps a block, but not a class initializer or an object', () => {
    expect(run('void m() {\n    a();\n    {\n        |b();\n    }\n}', 'Unwrap braces')).toBe('void m() {\n    a();\n    |b();\n}');
    expect(labels('class A {\n    int x;\n    {\n        |x = 1;\n    }\n}')).toEqual([]);
    expect(labels('foo({\n  |a: 1,\n});', 'ts')).toEqual([]);
  });

  it('offers nothing when braces do not match, nor for names that look like keywords', () => {
    expect(labels('if (a) {\n    |b();\n')).toEqual([]);
    expect(labels('p.catch((e) => {\n  |x();\n});\nconst o = { if: 1, try: { a: 1 } };', 'ts')).toEqual([]);
  });

  it('knows C# statements', () => {
    expect(run('foreach (var a in b)\n{\n    |c();\n}', "Unwrap 'foreach…'", 'csharp')).toBe('|c();');
    expect(labels('try { } catch (E e) when (x) { |a(); } finally { }', 'csharp')).toEqual(["Remove 'catch…'", "Unwrap 'try…'"]);
  });
});

describe('Unwrap/Remove in tags', () => {
  it('takes the chosen tag away', () => {
    const source = '<main>\n  <div (click)="a > b">\n    <p>|Hi<br></p>\n    <img src="x">\n  </div>\n</main>';
    expect(labels(source, 'html')).toEqual(['Unwrap <p>', 'Unwrap <div>', 'Unwrap <main>']);
    expect(run(source, 'Unwrap <div>', 'html')).toBe('<main>\n  <p>|Hi<br></p>\n  <img src="x">\n</main>');
  });

  it('keeps the spaces of a tag inside a sentence', () => {
    expect(run('<p>a<b> b|c </b>d</p>', 'Unwrap <b>', 'html')).toBe('<p>a b|c d</p>');
  });

  it('ignores comments, scripts and tags that close themselves', () => {
    expect(labels('<a>\n<!-- <b> -->\n<script>if (a<c) "<d>"</script>\n<e/>|\n</a>', 'html')).toEqual(['Unwrap <a>']);
    expect(labels('<build>\n  <link>|x</link>\n</build>', 'xml')).toEqual(['Unwrap <link>', 'Unwrap <build>']);
  });
});
