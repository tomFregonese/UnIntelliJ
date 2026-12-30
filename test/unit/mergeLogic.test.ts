import { describe, expect, it } from 'vitest';
import { applyNonConflicting, applySide, besideLine, blockKind, BlockState, buildMerge, ignoreSide, initialStates, joinResult, LineEdit, linesOf, Merge, MergeStep, moveStates, Range, remaining, sideLabels, splitVersions, withoutLabels } from '../../src/vcs/mergeLogic';
import type { Side } from '../../src/vcs/operationLogic';

const merge = (base: string | undefined, yours: string, theirs: string) => buildMerge({ base: base === undefined ? undefined : [...base], yours: [...yours], theirs: [...theirs] });

const edited = (lines: readonly string[], edits: readonly LineEdit[]) => {
  const result = [...lines];
  for (const { start, end, lines: added } of [...edits].reverse()) {
    result.splice(start, end - start, ...added);
  }
  return result;
};

/** A merge under way, as the page keeps it. */
class Session {
  states: BlockState[];
  lines: string[];
  constructor(readonly merge: Merge) {
    this.states = initialStates(merge);
    this.lines = [...merge.base];
  }
  private step({ edits, states }: MergeStep): this {
    this.lines = edited(this.lines, edits);
    this.states = states;
    return this;
  }
  apply = (index: number, side: Side) => this.step(applySide(this.merge, this.states, index, side));
  ignore = (index: number, side: Side) => this.step({ edits: [], states: ignoreSide(this.merge, this.states, index, side) });
  nonConflicting = (...sides: Side[]) => this.step(applyNonConflicting(this.merge, this.states, sides, (range) => linesOf(this.lines, range)));
  type(start: number, end: number, added: string): this {
    this.lines = edited(this.lines, [{ start, end, lines: [...added] }]);
    this.states = moveStates(this.states, { start, end, count: added.length });
    return this;
  }
  get text(): string {
    return this.lines.join('');
  }
  get left(): string {
    const { changes, conflicts } = remaining(this.merge, this.states);
    return `${changes} ${conflicts}`;
  }
}
const session = (base: string | undefined, yours: string, theirs: string) => new Session(merge(base, yours, theirs));
const ranges = ({ blocks }: Merge) => blocks.map((b) => [b.base, b.yours, b.theirs].map((r: Range) => `${r.start}-${r.end}`).join(' ') + (b.conflict ? ' !' : ''));

describe('blocks of a merge', () => {
  it('tells the changes of one side, of both, and the conflicts', () => {
    expect(ranges(merge('abc', 'abc', 'abc'))).toEqual([]);
    expect(ranges(merge('abcde', 'aXcde', 'abcYYe'))).toEqual(['1-2 1-2 1-2', '3-4 3-4 3-5']);
    expect(ranges(merge('abc', 'aXc', 'aYc'))).toEqual(['1-2 1-2 1-2 !']);
    expect(ranges(merge('abc', 'aXc', 'aXc'))).toEqual(['1-2 1-2 1-2']);
    expect(merge('abc', 'aXc', 'aXc').blocks[0].changed).toEqual({ yours: true, theirs: true });
    expect(merge('abc', 'aXc', 'abc').blocks[0].changed).toEqual({ yours: true, theirs: false });
  });

  it('makes one conflict of changes that touch, and of lines added at the same place', () => {
    expect(ranges(merge('abcd', 'aXcd', 'abYd'))).toEqual(['1-3 1-3 1-3 !']);
    expect(ranges(merge('ab', 'aXb', 'aYYb'))).toEqual(['1-1 1-2 1-3 !']);
    expect(ranges(merge('abcdef', 'aXXef', 'abYdef'))).toEqual(['1-4 1-3 1-4 !']);
  });

  it('gives each kind its color', () => {
    const kinds = (base: string, yours: string, theirs: string) => merge(base, yours, theirs).blocks.map(blockKind);
    expect(kinds('abcdefg', 'aXbdeYg', 'abcdefg')).toEqual(['inserted', 'deleted', 'modified']);
    expect(kinds('abc', 'ac', 'aXc')).toEqual(['conflict']);
    expect(kinds('abc', 'abc', 'ac')).toEqual(['deleted']);
  });

  it('without a base, keeps what is the same and has the rest in conflict', () => {
    const { base, blocks } = merge(undefined, 'abXd', 'abYYde');
    expect(base.join('')).toBe('abd');
    expect(blocks.map((b) => b.conflict)).toEqual([true, true]);
    expect(remaining(merge(undefined, 'ab', 'ab'), [])).toEqual({ changes: 0, conflicts: 0 });
  });
});

describe('decisions', () => {
  it('starts from the base, with nothing applied', () => {
    const s = session('abcde', 'aXcde', 'abcYYe');
    expect([s.text, s.left]).toEqual(['abcde', '2 0']);
  });

  it('takes a side, or leaves it out', () => {
    const s = session('abcde', 'aXcde', 'abcYYe').apply(1, 'theirs');
    expect([s.text, s.left]).toEqual(['abcYYe', '1 0']);
    expect(s.ignore(0, 'yours').text).toBe('abcYYe');
    expect(s.left).toBe('0 0');
  });

  it('puts the second side of a conflict below the first', () => {
    expect(session('abc', 'aXXc', 'aYc').apply(0, 'yours').apply(0, 'theirs').text).toBe('aXXYc');
    const s = session('abc', 'aXXc', 'aYc').apply(0, 'theirs');
    expect([s.text, s.left]).toEqual(['aYc', '0 1']);
    expect([s.apply(0, 'yours').text, s.left]).toEqual(['aYXXc', '0 0']);
  });

  it('replaces the base when the other side was ignored', () => {
    expect(session('abc', 'aXc', 'aYc').ignore(0, 'yours').apply(0, 'theirs').text).toBe('aYc');
  });

  it('decides once about the same change of both sides, and does nothing twice', () => {
    const s = session('abc', 'aXc', 'aXc').apply(0, 'theirs');
    expect([s.text, s.left]).toEqual(['aXc', '0 0']);
    expect(s.apply(0, 'yours').apply(0, 'theirs').text).toBe('aXc');
    expect(session('abc', 'aXc', 'abc').apply(0, 'theirs').text).toBe('abc');
  });

  it('applies what is not in conflict: of a side, or of both', () => {
    const versions = ['abcdefg', 'AbcXefg', 'abcYefG'] as const;
    expect(session(...versions).nonConflicting('yours').text).toBe('Abcdefg');
    expect(session(...versions).nonConflicting('theirs').text).toBe('abcdefG');
    const s = session(...versions).nonConflicting('yours', 'theirs');
    expect([s.text, s.left]).toEqual(['AbcdefG', '0 1']);
  });

  it('does not replace a block edited by hand when it applies the others', () => {
    const s = session('abcde', 'aXcde', 'abcYe').type(1, 2, 'hand').nonConflicting('yours', 'theirs');
    expect([s.text, s.left]).toEqual(['ahandcYe', '1 0']);
  });
});

describe('edits by hand', () => {
  const at = (start: number, end: number): BlockState => ({ start, end, yours: 'open', theirs: 'open' });
  const moved = (state: BlockState, start: number, end: number, count: number) => {
    const [after] = moveStates([state], { start, end, count });
    return `${after.start}-${after.end}`;
  };

  it('moves the blocks below, and grows the one it is in', () => {
    expect(moved(at(3, 5), 0, 1, 3)).toBe('5-7');
    expect(moved(at(3, 5), 5, 6, 3)).toBe('3-5');
    expect(moved(at(3, 5), 3, 4, 3)).toBe('3-7');
    expect(moved(at(3, 5), 3, 5, 0)).toBe('3-3');
    expect(moved(at(3, 3), 3, 4, 2)).toBe('3-3');
    expect(moved(at(3, 3), 2, 3, 2)).toBe('4-4');
  });

  it('leaves out of the block a line that is only partly of it', () => {
    expect(moved(at(3, 5), 2, 4, 1)).toBe('3-4');
    expect(moved(at(3, 5), 4, 6, 1)).toBe('3-4');
    expect(moved(at(3, 5), 1, 8, 1)).toBe('2-2');
  });

  it('are kept when a side is taken around them', () => {
    expect(session('abcde', 'aXcde', 'abcYe').type(2, 3, 'c12').apply(1, 'theirs').apply(0, 'yours').text).toBe('aXc12Ye');
  });
});

describe('any three versions', () => {
  // Always the same numbers: a failure can be seen again.
  let seed = 7;
  const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below;
  const change = (lines: string[]) => {
    const result = [...lines];
    for (let n = random(5); n > 0; n--) {
      result.splice(random(result.length + 1), random(3), ...Array.from({ length: random(3) }, () => 'abcXYZ'[random(6)]));
    }
    return result;
  };

  it('can give back each side exactly, whatever the order of the blocks, and loses no line of a conflict', () => {
    for (let round = 0; round < 3000; round++) {
      const base = Array.from({ length: random(12) }, () => 'abcdef'[random(6)]);
      const [yours, theirs] = [change(base), change(base)];
      const all = buildMerge({ base: round % 5 === 0 ? undefined : base, yours, theirs });
      for (const side of ['yours', 'theirs'] as const) {
        const s = new Session(all);
        const order = all.blocks.map((_, i) => i).sort(() => random(3) - 1);
        for (const i of order) {
          // The same change of both sides is decided once.
          const { conflict, changed } = all.blocks[i];
          if (conflict || !changed[side]) {
            s.ignore(i, side === 'yours' ? 'theirs' : 'yours');
          }
          s.apply(i, side);
        }
        expect(s.lines).toEqual(all[side]);
        expect(s.left).toBe('0 0');
      }
      const both = new Session(all).nonConflicting('yours', 'theirs');
      all.blocks.forEach((block, i) => {
        expect(linesOf(both.lines, both.states[i])).toEqual(block.conflict ? linesOf(all.base, block.base) : linesOf(all[block.changed.yours ? 'yours' : 'theirs'], block[block.changed.yours ? 'yours' : 'theirs']));
      });
      all.blocks.forEach((block, i) => {
        both.apply(i, 'yours').apply(i, 'theirs');
        if (block.conflict) {
          expect(linesOf(both.lines, both.states[i])).toEqual([...(block.changed.yours ? linesOf(yours, block.yours) : []), ...(block.changed.theirs ? linesOf(theirs, block.theirs) : [])]);
        }
      });
    }
  });
});

describe('scrolling together', () => {
  it('finds the line beside, also inside a block and between blocks', () => {
    const [from, to] = [[{ start: 2, end: 4 }, { start: 6, end: 6 }], [{ start: 2, end: 8 }, { start: 10, end: 13 }]];
    expect([0, 2, 3, 4, 5, 6, 8].map((line) => besideLine(line, from, to))).toEqual([0, 2, 5, 8, 9, 13, 15]);
    expect([5, 8, 11, 13].map((line) => besideLine(line, to, from))).toEqual([3, 4, 6, 6]);
  });
});

describe('texts', () => {
  const back = (base: string | undefined, yours: string, theirs: string) => {
    const { eol, ...versions } = splitVersions(base, yours, theirs);
    return [joinResult(versions.yours.join('\n'), eol), joinResult(versions.theirs.join('\n'), eol)];
  };

  it('keeps the line ends and a last line without one', () => {
    for (const text of ['', '\n', 'a', 'a\nb', 'a\nb\n', 'a\r\nb\r\n', 'a\r\nb', 'a\r\nb\n', 'a\rb', 'a\r\r\n\r\n']) {
      expect(back(text, text, text)).toEqual([text, text]);
    }
    expect(back('a\n', 'a\r\n', 'a\nb\r\n')).toEqual(['a\r\n', 'a\nb\r\n']);
  });

  it('takes the line ends of the side that changed them, and compares the lines without them', () => {
    expect(splitVersions('a\nb\n', 'a\nb\n', 'a\r\nb\r\n')).toMatchObject({ eol: '\r\n', yours: ['a', 'b', ''], theirs: ['a', 'b', ''] });
    expect(splitVersions('a\nb\n', 'a\r\nb\r\n', 'a\nb\n').eol).toBe('\r\n');
    expect(splitVersions(undefined, 'a', 'a\r\n').eol).toBe('\r\n');
    expect(splitVersions('a\r\nb', 'c', 'a\r\nd').eol).toBe('\r\n');
  });

  it('sees a last line end that was added or removed', () => {
    const { eol, ...versions } = splitVersions('a\nb', 'a\nb\n', 'a\nb');
    const s = new Session(buildMerge(versions)).nonConflicting('yours');
    expect(joinResult(s.lines.join('\n'), eol)).toBe('a\nb\n');
  });

  it('compares what Git wrote whatever the names in its markers, which it reads', () => {
    const file = (ours: string, theirs: string) => `a\n<<<<<<< ${ours}\nx\n=======\ny\n>>>>>>> ${theirs}\n`;
    expect(withoutLabels(file('HEAD', 'topic'))).toBe(withoutLabels(file('a', 'b').replaceAll('\n', '\r\n')));
    expect(withoutLabels(file('HEAD', 'topic'))).not.toBe(withoutLabels(file('HEAD', 'topic').replace('x', 'z')));
    expect(sideLabels(file('HEAD', '1a2b3c4 (Rename the field)').replaceAll('\n', '\r\n'))).toEqual({ yours: 'HEAD', theirs: '1a2b3c4 (Rename the field)' });
    expect(sideLabels('a\n')).toEqual({ yours: undefined, theirs: undefined });
  });
});
