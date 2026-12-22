import { describe, expect, it } from 'vitest';
import { regions } from '../../src/navigation/regionsLogic';

const names = (text: string) => regions(text.split('\n')).map((r) => r.name);

describe('Custom folding regions', () => {
  it('knows the ways to write them', () => {
    expect(names('//region One\n// #region Two words\n  #region Three\n#pragma region Four\n/* region Five */\n<!-- #region Six -->\n# region Seven\n//region\n// <editor-fold defaultstate="collapsed" desc="Eight">\n<!-- <editor-fold> -->')).toEqual(['One', 'Two words', 'Three', 'Four', 'Five', 'Six', 'Seven', '', 'Eight', '']);
  });

  it('ignores code and other words', () => {
    expect(names('region = 1;\n// regions of France\nfoo(); //region x\n// see region x')).toEqual([]);
  });

  it('nests them and finds where they end', () => {
    expect(regions('//region A\n//region B\n//endregion\n// <editor-fold desc="C">\n// </editor-fold>\n// #endregion\n//region D\nx\n//endregion\n//endregion'.split('\n'))).toEqual([
      { name: 'A', line: 0, end: 5, depth: 0 },
      { name: 'B', line: 1, end: 2, depth: 1 },
      { name: 'C', line: 3, end: 4, depth: 1 },
      { name: 'D', line: 6, end: 8, depth: 0 },
    ]);
    expect(regions(['#region open', 'x'])[0].end).toBe(1);
  });
});
