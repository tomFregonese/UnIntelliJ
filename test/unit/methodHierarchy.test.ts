import { describe, expect, it } from 'vitest';
import { methodHierarchy, sameMethod, signature } from '../../src/navigation/methodHierarchyLogic';

describe('methods', () => {
  it('reads the name and the number of parameters', () => {
    expect(signature('run()')).toEqual({ name: 'run', parameters: 0 });
    expect(signature('put(K, Map<String, List<Long>>)')).toEqual({ name: 'put', parameters: 2 });
    expect(signature('save')).toEqual({ name: 'save' });
  });

  it('an overload is another method, a generic parameter is not', () => {
    expect(sameMethod('add(T)', 'add(String)')).toBe(true);
    expect(sameMethod('add(T)', 'add(String, int)')).toBe(false);
    expect(sameMethod('save', 'save')).toBe(true);
  });
});

describe('methodHierarchy', () => {
  // type: [supertypes, whether it defines the method]
  const build = (graph: Record<string, [string[], boolean]>, library: string[] = []) => ({
    key: (type: string) => type,
    name: (type: string) => type,
    supertypes: async (type: string) => graph[type][0],
    subtypes: async (type: string) => Object.keys(graph).filter((other) => graph[other][0].includes(type)),
    defines: async (type: string) => graph[type][1],
    inProject: (type: string) => !library.includes(type),
  });
  const show = async (start: string, types: ReturnType<typeof build>, limit = 100) =>
    (await methodHierarchy(start, types, limit)).map(({ type, depth, defined }) => `${'  '.repeat(depth)}${type}${defined ? '' : ' -'}`);

  it('starts at the topmost type defining the method', async () => {
    const types = build({ Any: [[], false], Shape: [['Any'], true], Round: [['Shape'], false], Circle: [['Round'], true], Square: [['Shape'], true] });
    expect(await show('Circle', types)).toEqual(['Shape', '  Round -', '    Circle', '  Square']);
  });

  it('several topmost types, each with its subtypes', async () => {
    const types = build({ Closeable: [[], true], Resource: [[], true], File: [['Closeable', 'Resource'], true] });
    expect(await show('File', types)).toEqual(['Closeable', '  File', 'Resource', '  File']);
  });

  it('library types only on the way to the starting type', async () => {
    const types = build({ Runnable: [[], true], Thread: [['Runnable'], true], Task: [['Runnable'], true], Worker: [['Thread'], true] }, ['Runnable', 'Thread']);
    expect(await show('Task', types)).toEqual(['Runnable', '  Task']);
    expect(await show('Worker', types)).toEqual(['Runnable', '  Task', '  Thread', '    Worker']);
  });

  it('ends on a cycle and at the limit', async () => {
    expect(await show('A', build({ A: [['B'], true], B: [['A'], false] }))).toEqual(['A', '  B -']);
    expect(await show('A', build({ A: [[], true], B: [['A'], true], C: [['A'], true] }), 2)).toEqual(['A', '  B']);
  });
});
