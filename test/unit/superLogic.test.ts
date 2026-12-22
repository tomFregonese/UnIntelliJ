import { describe, expect, it } from 'vitest';
import { superTypes } from '../../src/navigation/superLogic';

const names = (text: string, line = 0) => superTypes(text, line).map((s) => s.name);

describe('super types', () => {
  it('reads what a class extends and implements', () => {
    expect(names('export class A extends B implements C, ns.D {')).toEqual(['B', 'C', 'D']);
    expect(names('interface A extends B, C { x: { y: 1 } }')).toEqual(['B', 'C']);
    expect(names('class A { extends = 1 }')).toEqual([]);
  });

  it('is not misled by type parameters', () => {
    expect(names('class A<T extends X, U> extends B<T, Map<U, { a: 1 }>> implements C<T> {')).toEqual(['B', 'C']);
  });

  it('starts at the line of the class and gives the position of the names', () => {
    expect(superTypes('class A extends X {}\nclass B\n  extends Y {}', 1)).toEqual([{ name: 'Y', line: 2, character: 10 }]);
  });
});
