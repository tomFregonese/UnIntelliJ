import { describe, expect, it } from 'vitest';
import { importDeclarations, isUnusedImport, javaImportDeletions, unusedImportDeletions } from '../../src/vcs/unusedImportsLogic';

const ts = [
  "import { readFile,",
  "  writeFile } from 'fs';",
  "import * as os from 'os';",
  "import 'side-effect';",
  '',
  'const unused = 3;',
].join('\n');

const at = (needle: string): number => ts.indexOf(needle);

describe('unused imports', () => {
  it('finds the import declarations of a TypeScript file, multi-line ones included', () => {
    const found = importDeclarations(ts).map(([start, end]) => ts.slice(start, end));
    expect(found).toEqual(["import { readFile,\n  writeFile } from 'fs'", "import * as os from 'os'", "import 'side-effect'"]);
  });

  it('tells an unused TypeScript import from an unused variable by where it is', () => {
    const imports = importDeclarations(ts);
    // 6133 is "declared but never read" for imports and variables alike.
    expect(isUnusedImport({ source: 'ts', code: '6133', offset: at('writeFile') }, imports)).toBe(true);
    expect(isUnusedImport({ source: 'ts', code: '6133', offset: at('os') }, imports)).toBe(true);
    expect(isUnusedImport({ source: 'ts', code: '6133', offset: at('unused') }, imports)).toBe(false);
  });

  it('does not take a TypeScript diagnostic for an import when the file text is not known', () => {
    expect(isUnusedImport({ source: 'ts', code: '6133' }, undefined)).toBe(false);
  });

  it('knows an unused Java import by its code, with no text needed', () => {
    expect(isUnusedImport({ source: 'Java', code: '268435844' }, undefined)).toBe(true);
    expect(isUnusedImport({ source: 'Java', code: '536870973' }, undefined)).toBe(false);
  });
});

describe('removing the unused imports of a TypeScript file', () => {
  /** The file without the imports that TypeScript's own action, given its result, removes. */
  const clean = (text: string, cleaned: string): string =>
    unusedImportDeletions(text, cleaned).reduceRight((result, [start, end]) => result.slice(0, start) + result.slice(end), text);

  it('takes the names that TypeScript removes, not the way it writes the others', () => {
    const text = "import {\n  A, // first\n  B, // second\n  // about C\n  C,\n} from './m';\nimport 'side';\n\nrun(A, C);\n";
    expect(clean(text, "import {\n    A, C\n} from './m';\nimport 'side';\n\nrun(A, C);\n")).toBe("import {\n  A, // first\n  // about C\n  C,\n} from './m';\nimport 'side';\n\nrun(A, C);\n");
  });

  it('removes names in braces wherever they are, with or without a comma at the end', () => {
    const only = (names: string) => `import { ${names} } from './m';\n`;
    expect(clean("import { A, B, C } from './m';\n", only('B, C'))).toBe("import { B, C } from './m';\n");
    expect(clean("import { A, B, C } from './m';\n", only('A, C'))).toBe("import { A, C } from './m';\n");
    expect(clean("import { A, B, C } from './m';\n", only('A'))).toBe("import { A } from './m';\n");
    expect(clean("import {A, type B, C as D} from './m'\n", only('type B'))).toBe("import {type B} from './m'\n");
    expect(clean("import { A, B, } from './m';\n", only('A'))).toBe("import { A, } from './m';\n");
    expect(clean("import {\r\n  A,\r\n  B,\r\n  C\r\n} from './m';\r\n", only('A'))).toBe("import {\r\n  A\r\n} from './m';\r\n");
    expect(clean("import {\n  A,\n  B,\n  C,\n} from './m';\n", only('B'))).toBe("import {\n  B,\n} from './m';\n");
    expect(clean("import {\n  A, B,\n  C, D,\n} from './m';\n", only('A, C'))).toBe("import {\n  A,\n  C,\n} from './m';\n");
    expect(clean("import {\n  A, B,\n  C, D,\n} from './m';\n", only('C, D'))).toBe("import {\n  C, D,\n} from './m';\n");
    expect(clean("import {\n  A,\n  B, C } from './m';\n", only('C'))).toBe("import {\n  C } from './m';\n");
  });

  it('removes a default or namespace import apart from the rest of its line', () => {
    expect(clean("import d, { A } from './m';\n", "import { A } from './m';\n")).toBe("import { A } from './m';\n");
    expect(clean("import d, { A } from './m';\n", "import d from './m';\n")).toBe("import d from './m';\n");
    expect(clean("import d, * as all from './m';\n", "import d from './m';\n")).toBe("import d from './m';\n");
    expect(clean("import type { A } from './m';\nimport type B from './b';\n", "import type B from './b';\n")).toBe("import type B from './b';\n");
  });

  it('removes a whole import with its line, and the blank line it leaves too many', () => {
    expect(clean("import { A } from './m'; // why\nimport * as b from './b'\n\nrun();\n", 'run();\n')).toBe('run();\n');
    expect(clean("// License\n\nimport { A } from './m';\n\nrun();\n", '// License\n\nrun();\n')).toBe('// License\n\nrun();\n');
    expect(clean("import { A } from './m';\nimport { B } from './b';\n\nrun(A);\n", "import { A } from './m';\n\nrun(A);\n")).toBe("import { A } from './m';\n\nrun(A);\n");
    expect(clean("import { A } from './m'; run();\n", 'run();\n')).toBe(' run();\n');
  });

  it('leaves alone what TypeScript keeps: side effects, dynamic imports, imports in a comment', () => {
    const text = "import 'side';\nimport old = require('old');\n/*\nimport { X } from './x';\n*/\nimport('./lazy');\n";
    expect(unusedImportDeletions(text, text)).toEqual([]);
  });
});

describe('removing the unused imports of a Java file', () => {
  it('deletes the lines of the imports reported, static ones too, and nothing else', () => {
    const text = 'package demo;\r\n\r\nimport java.util.List;\r\nimport java.util.Map; // why\r\nimport static java.util.Objects.requireNonNull;\r\n\r\nclass Order {}\r\n';
    const clean = (...unused: string[]) => javaImportDeletions(text, unused.map((name) => text.indexOf(name))).reduceRight((result, [start, end]) => result.slice(0, start) + result.slice(end), text);
    expect(clean('java.util.Map', 'java.util.Objects')).toBe('package demo;\r\n\r\nimport java.util.List;\r\n\r\nclass Order {}\r\n');
    expect(clean('java.util.List', 'java.util.Map', 'java.util.Objects')).toBe('package demo;\r\n\r\nclass Order {}\r\n');
    expect(clean()).toBe(text);
  });
});
