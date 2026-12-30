import { describe, expect, it } from 'vitest';
import { moveStatement } from '../../src/editor/moveStatementLogic';
import type { Lexer } from '../../src/indexing/lexer';

/** Moves the statement of the line marked with `|` (removed) and gives the new text, or undefined. */
function move(source: string, direction: 'up' | 'down', lexer: Lexer): string | undefined {
  const marked = source.split('\n');
  const at = marked.findIndex((l) => l.includes('|>'));
  const lines = marked.map((l) => l.replace('|>', ''));
  const result = moveStatement(lines.join('\n'), at, at, direction, lexer);
  if (!result) {
    return undefined;
  }
  const next = [...lines.slice(0, result.start), ...result.lines, ...lines.slice(result.end + 1)];
  expect(next.length).toBe(lines.length);
  return next.join('\n');
}
const inMethod = (body: string) => `class A {\n    void m() {\n${body}\n    }\n}`;

describe('Move Statement in Java', () => {
  it('moves a call written on several lines over its neighbour', () => {
    const before = inMethod('        call(a,\n                |>b);\n        x = 1;');
    const after = inMethod('        x = 1;\n        call(a,\n                b);');
    expect(move(before, 'down', 'java')).toBe(after);
    expect(move(after.replace('        call(a', '|>        call(a'), 'up', 'java')).toBe(before.replace('|>', ''));
  });

  it('enters a block, crosses else, and leaves it with the right indentation', () => {
    const steps = [
      inMethod('        |>a();\n        if (x) {\n            b();\n        } else {\n            c();\n        }'),
      inMethod('        if (x) {\n            |>a();\n            b();\n        } else {\n            c();\n        }'),
      inMethod('        if (x) {\n            b();\n            |>a();\n        } else {\n            c();\n        }'),
      inMethod('        if (x) {\n            b();\n        } else {\n            |>a();\n            c();\n        }'),
      inMethod('        if (x) {\n            b();\n        } else {\n            c();\n            |>a();\n        }'),
      inMethod('        if (x) {\n            b();\n        } else {\n            c();\n        }\n        |>a();'),
    ];
    for (let i = 0; i + 1 < steps.length; i++) {
      expect(move(steps[i], 'down', 'java'), `down ${i}`).toBe(steps[i + 1].replace('|>', ''));
      expect(move(steps[i + 1], 'up', 'java'), `up ${i}`).toBe(steps[i].replace('|>', ''));
    }
    expect(move(steps.at(-1)!, 'down', 'java')).toBeUndefined();
  });

  it('moves a whole block from its first or last line', () => {
    const body = '        for (A a : list) {\n            use(a);\n        }\n        done();';
    const moved = inMethod('        done();\n        for (A a : list) {\n            use(a);\n        }');
    expect(move(inMethod(`|>${body}`), 'down', 'java')).toBe(moved);
    expect(move(inMethod(body.replace('        }', '        |>}')), 'down', 'java')).toBe(moved);
  });

  it('swaps methods with their comments and annotations, keeping the blank lines', () => {
    const save = '    /** Saves. */\n    @Override\n    |>public void save() {\n        a();\n    }';
    const load = '    int load() { return 1; }';
    expect(move(`class A {\n${save}\n\n${load}\n}`, 'down', 'java')).toBe(`class A {\n${load}\n\n${save.replace('|>', '')}\n}`);
    expect(move(`class A {\n    int x;\n\n${save}\n}`, 'up', 'java')).toBe(`class A {\n${save.replace('|>', '')}\n\n    int x;\n}`);
    expect(move(`class A {\n${save}\n}`, 'down', 'java')).toBeUndefined();
  });

  it('keeps lambdas, anonymous classes and switches whole', () => {
    const run = '        run(() -> {\n            a();\n        });';
    expect(move(inMethod(`        |>x();\n${run}`), 'down', 'java')).toBe(inMethod(`${run}\n        x();`));
    const choose = '        switch (x) {\n            case 1:\n                a();\n        }';
    expect(move(inMethod(`        |>x();\n${choose}`), 'down', 'java')).toBe(inMethod(`${choose}\n        x();`));
  });

  it('moves the statements of a line together', () => {
    expect(move(inMethod('        a(); |>b();\n        c();'), 'down', 'java')).toBe(inMethod('        c();\n        a(); b();'));
  });

  it('leaves the plain Move Line for the rest', () => {
    expect(move(inMethod('        a(); b(\n        |>); c();\n        d();'), 'down', 'java')).toBeUndefined();
    expect(move('class A {\n    void m() {\n|>\n    }\n}', 'down', 'java')).toBeUndefined();
    expect(move('class A {\n    void m( {\n|>a();\n', 'down', 'java')).toBeUndefined();
  });
});

describe('Move Statement in TypeScript', () => {
  it('works without semicolons', () => {
    expect(move('const a = list\n  .map(f)|>\n  .filter(g)\nrun()\n', 'down', 'ts')).toBe('run()\nconst a = list\n  .map(f)\n  .filter(g)\n');
    expect(move('function f() {\n  i++|>\n  if (x) {\n    b()\n  }\n}\n', 'down', 'ts')).toBe('function f() {\n  if (x) {\n    i++\n    b()\n  }\n}\n');
  });

  it('swaps the members of a class, decorators included', () => {
    const input = '  @Input()\n  |>name = "";';
    const go = '  async go(): Promise<void> {\n    await x();\n  }';
    expect(move(`export class A {\n${input}\n\n${go}\n}\n`, 'down', 'ts')).toBe(`export class A {\n${go}\n\n${input.replace('|>', '')}\n}\n`);
  });

  it('moves the statements of a callback, and stays out of object literals', () => {
    expect(move("describe('x', () => {\n  |>a();\n  b();\n});\nc();\n", 'down', 'ts')).toBe("describe('x', () => {\n  b();\n  a();\n});\nc();\n");
    expect(move("describe('x', () => {\n  a();\n  |>b();\n});\nc();\n", 'down', 'ts')).toBeUndefined();
    expect(move('const a = {\n  |>x: 1,\n  y: 2,\n};\nc();\n', 'down', 'ts')).toBeUndefined();
    expect(move('const a = {\n  run: () => {\n    |>x();\n    y();\n  },\n};\n', 'down', 'ts')).toBe('const a = {\n  run: () => {\n    y();\n    x();\n  },\n};\n');
    expect(move('|>const f = () => {\n  x();\n};\nc();\n', 'down', 'ts')).toBe('c();\nconst f = () => {\n  x();\n};\n');
  });

  it('is not misled by object types', () => {
    const f = 'function f<T extends { a: string }>(x: T): { b: number } {\n  return x;\n}';
    expect(move(`|>const a = 1;\n${f}\n`, 'down', 'ts')).toBe(`${f}\nconst a = 1;\n`);
  });

  it('swaps functions and objects at the top of a file', () => {
    const a = 'export function a() {\n  return 1;\n}';
    const b = 'const b = {\n  x: 1,\n};';
    expect(move(`|>${a}\n${b}\n`, 'down', 'ts')).toBe(`${b}\n${a}\n`);
    expect(move(`${a}\n|>${b}\n`, 'up', 'ts')).toBe(`${b}\n${a}\n`);
  });
});
