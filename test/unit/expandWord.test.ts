import { describe, expect, it } from 'vitest';
import { expansions } from '../../src/editor/expandWordLogic';

function words(source: string, forward = false, others: string[] = []): string[] {
  const caret = source.indexOf('|');
  return expansions(source.replace('|', ''), caret, others, forward);
}

describe('Cyclic Expand Word', () => {
  it('gives the closest words first, before the caret, then from the end of the file', () => {
    expect(words('useOne useTwo us| useThree useFour')).toEqual(['useTwo', 'useOne', 'useFour', 'useThree']);
    expect(words('useOne useTwo us| useThree useFour', true)).toEqual(['useThree', 'useFour', 'useOne', 'useTwo']);
  });

  it('gives each word once, without the prefix itself, and respects case', () => {
    expect(words('name name nameOf Name na name|')).toEqual(['nameOf']);
  });

  it('ends with the other files', () => {
    expect(words('été $x ét|', false, ['étoile été'])).toEqual(['été', 'étoile']);
    expect(words('$scope $s|')).toEqual(['$scope']);
  });

  it('needs a prefix', () => {
    expect(words('a b |')).toEqual([]);
  });
});
