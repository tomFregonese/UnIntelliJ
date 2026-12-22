import { describe, expect, it } from 'vitest';
import { completeStatement } from '../../src/editor/completeStatementLogic';
import type { Lexer } from '../../src/indexing/lexer';

/** The text once the line with `¦` (removed) is completed, `¦` where the cursor is, or undefined when nothing is added. */
function complete(source: string, lexer: Lexer): string | undefined {
  const lines = source.split('\n');
  const line = lines.findIndex((l) => l.includes('¦'));
  lines[line] = lines[line].replace('¦', '');
  const result = completeStatement(lines.join('\n'), line, lexer, '    ');
  if (!result) {
    return undefined;
  }
  const text = `${result.text.slice(0, result.caret)}¦${result.text.slice(result.caret)}`;
  // `caret` may be after a semicolon that was already there.
  const l = lines[line];
  lines[line] = result.caret > result.text.length ? `${l.slice(0, result.column)}${result.text}${l.slice(result.column, result.column + 1)}¦${l.slice(result.column + 1)}` : l.slice(0, result.column) + text + l.slice(result.column);
  return lines.join('\n');
}
const inMethod = (body: string) => `class A {\n    void m() {\n${body}\n    }\n}`;
const inMethodDone = (body: string) => inMethod(body);
const java = (body: string) => complete(inMethod(`        ${body}`), 'java');
const javaResult = (body: string) => inMethodDone(`        ${body}`);
const member = (body: string, type = 'class A') => complete(`${type} {\n    ${body}\n\n    int z;\n}`, 'java');
const memberResult = (body: string, type = 'class A') => `${type} {\n    ${body}\n\n    int z;\n}`;

describe('Complete Current Statement in Java', () => {
  it('adds the semicolon, closing what is open, before a comment', () => {
    expect(java('foo(bar¦)')).toBe(javaResult('foo(bar);¦'));
    expect(java('foo(bar(list[i¦')).toBe(javaResult('foo(bar(list[i]));¦'));
    expect(java('String s = "a // b¦" // note')).toBe(javaResult('String s = "a // b";¦ // note'));
    expect(java('int x¦ = 1 // note')).toBe(javaResult('int x = 1;¦ // note'));
    expect(java('foo(bar¦;')).toBe(javaResult('foo(bar);¦'));
    expect(java('i++¦')).toBe(javaResult('i++;¦'));
    expect(java('return¦')).toBe(javaResult('return;¦'));
    expect(java('int[] a¦ = {1, 2}')).toBe(javaResult('int[] a = {1, 2};¦'));
  });

  it('ends a statement written on several lines', () => {
    expect(java('foo(a,\n            b¦')).toBe(javaResult('foo(a,\n            b);¦'));
    expect(java('int x =\n            a¦')).toBe(javaResult('int x =\n            a;¦'));
    expect(java('list.stream()\n            .map(a¦')).toBe(javaResult('list.stream()\n            .map(a);¦'));
    expect(java('if (a\n            && b¦')).toBe(javaResult('if (a\n            && b) {\n            ¦\n        }'));
  });

  it('gives a body to if, loops, try and the like', () => {
    expect(java('if (a.b()¦')).toBe(javaResult('if (a.b()) {\n            ¦\n        }'));
    expect(java('for (int i = 0; i < 3; i++¦)')).toBe(javaResult('for (int i = 0; i < 3; i++) {\n            ¦\n        }'));
    expect(java('} else if (x¦)')).toBe(javaResult('} else if (x) {\n            ¦\n        }'));
    expect(java('try¦')).toBe(javaResult('try {\n            ¦\n        }'));
    expect(java('while¦')).toBe(javaResult('while (¦) {\n            \n        }'));
  });

  it('knows a do … while and an if with its statement', () => {
    expect(java('} while (x¦)')).toBe(javaResult('} while (x);¦'));
    expect(java('if (x) return y¦')).toBe(javaResult('if (x) return y;¦'));
    expect(java('if (x)¦\n            return y;')).toBeUndefined();
    expect(java('if (x)¦\n        {')).toBeUndefined();
  });

  it('members: a body for methods and types, a semicolon for fields and interface methods', () => {
    expect(member('public String name(int a¦)')).toBe(memberResult('public String name(int a) {\n        ¦\n    }'));
    expect(member('@Test void ok(¦) throws IOException')).toBe(memberResult('@Test void ok() throws IOException {\n        ¦\n    }'));
    expect(member('private final List<String> a¦ = new ArrayList<>()')).toBe(memberResult('private final List<String> a = new ArrayList<>();¦'));
    expect(member('abstract void run(¦)')).toBe(memberResult('abstract void run();¦'));
    expect(member('void run(¦)', 'interface A')).toBe(memberResult('void run();¦', 'interface A'));
    expect(member('default void run(¦)', 'interface A')).toBe(memberResult('default void run() {\n        ¦\n    }', 'interface A'));
    expect(member('static class B¦')).toBe(memberResult('static class B {\n        ¦\n    }'));
    expect(complete('import java.util.List¦\n\nclass A {}', 'java')).toBe('import java.util.List;¦\n\nclass A {}');
  });

  it('adds nothing to a complete or unfinished line', () => {
    for (const line of ['foo();¦', 'if (x) {¦', '¦}', '¦', 'case 1:¦', 'int x =¦', 'list.stream()¦\n            .map(a);', 'foo(a,¦\n            b);']) {
      expect(java(line), line).toBeUndefined();
    }
    expect(member('@GetMapping("/a")¦')).toBeUndefined();
    expect(complete('enum E {\n    A¦\n}', 'java')).toBeUndefined();
  });
});

describe('Complete Current Statement in TypeScript', () => {
  const ts = (source: string) => complete(source, 'ts');

  it('statements, functions and methods', () => {
    expect(ts('const a = f(1¦\nconst b = 2;')).toBe('const a = f(1);¦\nconst b = 2;');
    expect(ts('export function f(a: string¦): number')).toBe('export function f(a: string): number {\n    ¦\n}');
    expect(ts('class A {\n    run(a: number¦)\n}')).toBe('class A {\n    run(a: number) {\n        ¦\n    }\n}');
    expect(ts('class A {\n    @Input() name¦: string\n}')).toBe('class A {\n    @Input() name: string;¦\n}');
    expect(ts('interface A {\n    run(¦): void\n}')).toBe('interface A {\n    run(): void;¦\n}');
    expect(ts('it("x", () => {\n    foo(¦)\n});')).toBe('it("x", () => {\n    foo();¦\n});');
  });

  it('type aliases, function types and the braces of a case', () => {
    expect(ts('type A = {\n    a: string¦\n};')).toBe('type A = {\n    a: string;¦\n};');
    expect(ts('class A {\n    run: (a: string) => void¦\n}')).toBe('class A {\n    run: (a: string) => void;¦\n}');
    expect(ts("switch (a) {\n    case 'x': {\n        b(¦)\n    }\n}")).toBe("switch (a) {\n    case 'x': {\n        b();¦\n    }\n}");
  });

  it('leaves object literals alone, and files without semicolons', () => {
    expect(ts('const a = {\n    x: 1¦\n};')).toBeUndefined();
    const plain = "import a from 'a'\nconst b = 1\nconst c = 2\n";
    expect(ts(`${plain}foo(¦)`)).toBeUndefined();
    expect(ts(`${plain}foo(¦`)).toBe(`${plain}foo()¦`);
  });
});
