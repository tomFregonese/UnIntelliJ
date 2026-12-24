import { describe, expect, it } from 'vitest';
import { covers, ctrlClickTarget, importLines, isTestPath, matchRange, Spot, usagesOf } from '../../src/navigation/usagesLogic';

const spot = (path: string, line: number, from: number, to = from + 4): Spot => ({ path, start: { line, character: from }, end: { line, character: to } });

describe('Show Usages', () => {
  it('knows whether a position is on a spot', () => {
    expect(covers(spot('a.ts', 3, 10), 'a.ts', { line: 3, character: 12 })).toBe(true);
    expect(covers(spot('a.ts', 3, 10), 'a.ts', { line: 3, character: 14 })).toBe(true);
    expect(covers(spot('a.ts', 3, 10), 'a.ts', { line: 3, character: 15 })).toBe(false);
    expect(covers(spot('a.ts', 3, 10), 'b.ts', { line: 3, character: 12 })).toBe(false);
  });

  it('shows usages on a declaration, the choice with several declarations, else goes to it', () => {
    const declaration = spot('a.ts', 3, 10);
    expect(ctrlClickTarget([declaration], 'a.ts', { line: 3, character: 11 })).toBe('usages');
    expect(ctrlClickTarget([], 'a.ts', { line: 3, character: 11 })).toBe('usages');
    expect(ctrlClickTarget([declaration], 'b.html', { line: 1, character: 2 })).toBe('declaration');
    expect(ctrlClickTarget([declaration, spot('c.ts', 1, 0)], 'b.html', { line: 1, character: 2 })).toBe('choose');
  });

  it('lists usages sorted by file and line, without the declaration nor duplicates', () => {
    const declaration = spot('src/a.ts', 3, 10);
    const usages = usagesOf([spot('src/b.html', 9, 4), declaration, spot('src/a.ts', 20, 2), spot('src/a.ts', 7, 2), spot('src/b.html', 9, 4)], [declaration]);
    expect(usages.map((u) => `${u.path}:${u.start.line}`)).toEqual(['src/a.ts:7', 'src/a.ts:20', 'src/b.html:9']);
  });
});

describe('usages popup rows', () => {
  it('recognizes test code', () => {
    expect(isTestPath('/p/mod/src/test/java/a/DocTest.java')).toBe(true);
    expect(isTestPath('/p/app/src/app/doc.component.spec.ts')).toBe(true);
    expect(isTestPath('/p/mod/src/main/java/a/WsControllerIT.java')).toBe(true);
    expect(isTestPath('/p/mod/src/main/java/a/Document.java')).toBe(false);
    expect(isTestPath('/p/mod/src/main/java/a/Contest.java')).toBe(false);
  });

  it('places the usage in the line without its indentation', () => {
    const spot = { path: 'a', start: { line: 3, character: 12 }, end: { line: 3, character: 21 } };
    expect(matchRange(spot, 8)).toEqual([4, 13]);
    expect(matchRange({ ...spot, end: { line: 4, character: 1 } }, 8)).toBeUndefined();
    // Java: the reference is the whole call, IntelliJ marks the name only.
    const call = { path: 'a', start: { line: 3, character: 17 }, end: { line: 3, character: 35 } };
    expect(matchRange(call, 4, '    int x = Calc.computeTotal(1, 2);', 'computeTotal')).toEqual([13, 25]);
  });
});

describe('imports among usages', () => {
  const lines = (text: string) => [...importLines(text)].sort((a, b) => a - b);

  it('finds Java imports, not the code after them', () => {
    expect(lines('package a;\r\n\r\nimport a.b.Doc;\r\nimport static a.b.Doc.of;\r\nimport a.b.*;\r\nclass C {\r\n  Doc doc = new Doc();\r\n}')).toEqual([2, 3, 4]);
  });

  it('finds TypeScript imports on one or several lines', () => {
    expect(lines("import { Doc } from './doc';\nimport {\n  A,\n  Doc as D,\n} from \"./doc\";\nimport type { B } from './b'\nimport './c';\nconst d = new Doc();")).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it('keeps real usages that look like imports', () => {
    expect(lines("@Component({\n  imports: [Doc],\n})\nconst r = {\n  load: () =>\n    import('./doc').then((m) => m.Doc),\n};\nimportDoc(Doc);\nexport { Doc } from './doc';")).toEqual([]);
  });
});
