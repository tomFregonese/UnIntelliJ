import { describe, expect, it } from 'vitest';
import { testMethodAt } from '../../src/testing/testMethodLogic';

/** The text with the test inserted; `|` is the caret, the fields of the snippet are dropped. */
function generate(marked: string, language: 'java' | 'script', unit = '    '): string | undefined {
  const at = marked.indexOf('|');
  const before = marked.slice(0, at).split('\n');
  const text = marked.replace('|', '');
  const test = testMethodAt(text, language, { line: before.length - 1, col: before.at(-1)!.length }, unit);
  if (!test) {
    return undefined;
  }
  const offset = ({ line, col }: { line: number; col: number }) => text.split('\n').slice(0, line).join('\n').length + (line ? 1 : 0) + col;
  let result = text.slice(0, offset(test.start)) + test.snippet.replace(/\$\{1:([^}]*)\}/, '$1').replace('$0', '·') + text.slice(offset(test.end));
  if (test.import) {
    const lines = result.split('\n');
    result = [...lines.slice(0, test.import.line), test.import.text + lines.slice(test.import.line).join('\n')].join('\n');
  }
  return result;
}

describe('Java test method', () => {
  const file = (body: string) => `import org.junit.jupiter.api.Test;\n\nclass CartTest {${body}}\n`;
  const added = '    @Test\n    void testName() {\n        ·\n    }\n';

  it('after the method the caret is in', () => {
    const first = '\n    @Test\n    void a() {\n        run();\n    }\n';
    const second = '\n    @Test\n    void b() {\n    }\n';
    expect(generate(file(first.replace('run', 'r|un') + second), 'java')).toBe(file(`${first}\n${added}${second}`));
    expect(generate(file(first.replace('void', 'vo|id') + second), 'java')).toBe(file(`${first}\n${added}${second}`));
  });

  it('on a blank line, without leaving more of them', () => {
    expect(generate(file('\n    int a;\n\n    |\n\n    int b;\n'), 'java')).toBe(file(`\n    int a;\n\n${added}\n    int b;\n`));
  });

  it('in an empty class', () => {
    expect(generate(file('\n    |\n'), 'java')).toBe(file(`\n${added}`));
    expect(generate(file('|'), 'java')).toBe(file(`\n${added}`));
  });

  it('in the nested class around the caret, not its annotations', () => {
    const nested = (body: string) => file(`\n    @Nested\n    class Empty {\n        @Foo(Bar.class)\n        void a() {\n        }\n${body}    }\n`);
    expect(generate(nested('').replace('a() {', 'a() {|'), 'java')).toBe(nested(`\n${added.replace(/^ {4}/gm, '        ')}`));
  });

  it('JUnit 4 and TestNG: public; the import when it is missing', () => {
    expect(generate('import org.junit.Before;\n\nclass A {|}\n', 'java')).toBe('import org.junit.Before;\nimport org.junit.Test;\n\nclass A {\n    @Test\n    public void testName() {\n        ·\n    }\n}\n');
    expect(generate('package a;\n\nclass A {|}\n', 'java')).toContain('package a;\n\nimport org.junit.jupiter.api.Test;\n\nclass A {');
    expect(generate('import org.junit.jupiter.api.*;\nclass A {|}\n', 'java')).not.toContain('api.Test');
    expect(generate('import org.testng.annotations.Test;\nclass A {|}\n', 'java')).toContain('public void');
  });

  it('nothing outside a class', () => {
    expect(generate('|import a.B;\nclass A {}\n', 'java')).toBeUndefined();
  });
});

describe('TypeScript test', () => {
  const added = "  it('should ', () => {\n    ·\n  });\n";

  it('in the describe around the caret, after the test it is in', () => {
    const file = (more: string) => `describe('Cart', () => {\n  it('adds', () => {\n    expect(1).toBe(1);\n  });\n${more}\n  it('removes', () => {});\n});\n`;
    expect(generate(file('').replace('toBe', 'to|Be'), 'script', '  ')).toBe(file(`\n${added}`));
  });

  it('describe.each, without semicolons, with test() and double quotes', () => {
    const file = (more: string) => `describe.each([1, 2])("n %i", (n) => {\n  test("a", () => {\n    run(n)\n  })\n${more}})\n`;
    expect(generate(file('').replace('run', 'ru|n'), 'script', '  ')).toBe(file('\n  test("should ", () => {\n    ·\n  })\n'));
  });

  it('at the top level, and in an empty file', () => {
    expect(generate("import { a } from './a';\n|", 'script', '  ')).toBe("import { a } from './a';\n\nit('should ', () => {\n  ·\n});\n");
    expect(generate('|', 'script', '  ')).toBe("it('should ', () => {\n  ·\n});\n");
  });

  it('in an empty describe', () => {
    expect(generate("describe('Cart', () => {\n  |\n});\n", 'script', '  ')).toBe(`describe('Cart', () => {\n${added}});\n`);
  });
});
