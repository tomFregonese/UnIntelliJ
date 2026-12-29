import { describe, expect, it } from 'vitest';
import { anchors, codeStyles, cssText, expandTabs, maxRows, place, popupLayers } from '../../src/vcs/changePopupLogic';

const none = () => false;

describe('place', () => {
  it('is under the block, else over it, else on screen anyway', () => {
    expect(place(10, 12, 3, 0, 40, none)).toBe(12);
    // Lines 32 to 36, then the block at 37.
    expect(place(37, 38, 3, 0, 40, none)).toBe(31);
    expect(place(1, 60, 5, 0, 40, none)).toBe(33);
  });

  it('puts the buttons on a line that is not empty, unless it is too far', () => {
    expect(place(10, 12, 3, 0, 40, (line) => line === 13)).toBe(13);
    expect(place(37, 38, 3, 0, 40, (line) => line === 32)).toBe(30);
    expect(place(10, 12, 3, 0, 40, (line) => line > 12)).toBe(12);
  });
});

describe('anchors', () => {
  const text = ['', 'ab', '', '}', '    x'];
  const length = (line: number) => text[line]?.length;

  it('takes positions in the closest lines, never that of the caret', () => {
    expect(anchors(3, 4, { line: 4, character: 0 }, length)).toEqual([1, 2, 3].map((character) => ({ line: 4, character })));
    expect(anchors(4, 3, { line: 3, character: 0 }, length)).toEqual([0, 1, 2, 3].map((character) => ({ line: 4, character })));
  });

  it('gives fewer of them in a file that is nearly empty', () => {
    expect(anchors(6, 0, { line: 0, character: 0 }, (line) => ['', 'ab'][line]?.length)).toHaveLength(2);
    expect(anchors(6, 0, { line: 0, character: 0 }, () => undefined)).toEqual([]);
  });
});

describe('code', () => {
  it('keeps the text of a style sheet harmless', () => {
    expect(cssText('a "b"; }\n')).toBe('"a \\22 b\\22 \\3b  \\7d \\a "');
    expect(cssText('é😀')).toBe('"\\e9 \\1f600 "');
  });

  it('is written once per style, each in its columns', () => {
    const line = (...segments: [string, string?][]) => ({ segments: segments.map(([text, color]) => ({ text, color })), marks: [] });
    expect(codeStyles([line(['  '], ['int', 'blue'], [' x = '], ['1', 'red']), line(['  '], ['return', 'blue'])])).toEqual([
      { style: 'color:blue;', text: '  int\n  return' },
      { style: 'color:var(--vscode-editor-foreground);', text: '      x =\n' },
      { style: 'color:red;', text: '          1\n' },
    ]);
  });

  it('shows tabs as wide as the editor does', () => {
    expect(expandTabs('\ta\tb', 4)).toEqual({ text: '    a   b', columns: [0, 4, 5, 8, 9] });
  });
});

describe('popupLayers', () => {
  const button = (enabled: boolean) => ({ icon: ['copy', 'ebcc'] as const, enabled });
  const carriers = [0, 1, 2].map((character) => ({ line: 4, character }));

  it('gives each enabled button a position of its own, the rest that of the popup', () => {
    const layers = popupLayers(5, [button(true), button(false), button(true)], [], carriers);
    const buttons = layers.filter((l) => l.css.includes('--vscode-icon-copy-content'));
    expect(buttons.map((l) => l.character)).toEqual([1, 0, 2]);
    // From line 4, under line 5: two lines below.
    expect(buttons.every((l) => l.css.startsWith('top:calc(200% + '))).toBe(true);
  });

  it('covers the text that carries the buttons: a click there is not one on them', () => {
    const [cover] = popupLayers(4, [button(true), button(true)], [], carriers);
    expect(cover).toMatchObject({ line: 4, character: 0 });
    expect(cover.css).toContain('width:3ch');
  });
});

it('leaves some of the text around a long block', () => {
  expect(maxRows(40)).toBe(18);
  expect(maxRows(4)).toBe(3);
});
