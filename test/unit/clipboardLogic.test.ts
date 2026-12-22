import { describe, expect, it } from 'vitest';
import { INTERNAL_KEYBINDINGS } from '../../src/keymap/keymap';
import { remember, summary } from '../../src/editor/clipboardLogic';

describe('Paste from History', () => {
  it('puts the last copy first, each text once, nothing for an empty clipboard', () => {
    expect(remember(['b', 'a'], 'c')).toEqual(['c', 'b', 'a']);
    expect(remember(['b', 'a'], 'a')).toEqual(['a', 'b']);
    expect(remember(['b'], '')).toEqual(['b']);
  });

  it('is bounded, in number and in size', () => {
    expect(remember(Array.from({ length: 100 }, (_, i) => String(i)), 'x')).toHaveLength(100);
    expect(remember(['x'.repeat(9_000_000), 'small'], 'y'.repeat(2_000_000)).map((t) => t.length)).toEqual([2_000_000]);
  });

  it('lists a text by its first line', () => {
    const lines = (n: number) => `${n} lines`;
    expect(summary('  int x;\n', lines)).toEqual({ label: 'int x;' });
    expect(summary('\n\n  if (a) {\n  }\n', lines)).toEqual({ label: 'if (a) {', description: '4 lines' });
    expect(summary('  ', lines)).toEqual({ label: '··' });
  });

  it("runs VS Code's own copy or cut before noting the text", () => {
    const commands = INTERNAL_KEYBINDINGS.filter((k) => k.command === 'runCommands').map((k) => [k.key, ...(k.args as { commands: string[] }).commands]);
    expect(commands).toEqual([
      ['ctrl+c', 'editor.action.clipboardCopyAction', 'unintellij.clipboard.record'],
      ['ctrl+insert', 'editor.action.clipboardCopyAction', 'unintellij.clipboard.record'],
      ['ctrl+x', 'editor.action.clipboardCutAction', 'unintellij.clipboard.record'],
      ['shift+delete', 'editor.action.clipboardCutAction', 'unintellij.clipboard.record'],
    ]);
  });
});
