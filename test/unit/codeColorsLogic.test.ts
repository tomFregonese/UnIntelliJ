import { describe, expect, it } from 'vitest';
import { activeThemeName, themeClass, modifierNames, overlay, segments, semanticStyle, semanticTokensByLine, textMateRuns } from '../../src/navigation/codeColorsLogic';

describe('code colors', () => {
  it('decodes TextMate tokens (foreground index and font style)', () => {
    const meta = (color: number, font: number) => (color << 15) | (font << 11);
    const tokens = new Uint32Array([0, meta(1, 0), 7, meta(2, 1)]);
    expect(textMateRuns(tokens, 10, ['', '#000000', '#0033B3'])).toEqual([
      { start: 0, end: 7, color: '#000000' },
      { start: 7, end: 10, color: '#0033B3', italic: true },
    ]);
  });

  it('resolves semantic rules like VS Code: specific rules override general ones property by property', () => {
    const rules = { property: '#871094', 'property.static': { foreground: '#871094', italic: true }, '*.deprecated': { strikethrough: true }, 'variable:java': '#111111' };
    expect(semanticStyle(rules, 'property', [], 'java')).toEqual({ color: '#871094' });
    expect(semanticStyle(rules, 'property', ['static', 'deprecated'], 'java')).toEqual({ color: '#871094', italic: true, strikethrough: true });
    expect(semanticStyle(rules, 'variable', [], 'typescript')).toBeUndefined();
    expect(semanticStyle(rules, 'variable', [], 'java')).toEqual({ color: '#111111' });
  });

  it('overlays a style on part of the runs', () => {
    const runs = [{ start: 0, end: 10, color: '#000' }];
    expect(overlay(runs, 3, 6, { color: '#f00', italic: true })).toEqual([
      { start: 0, end: 3, color: '#000' },
      { start: 3, end: 6, color: '#f00', italic: true },
      { start: 6, end: 10, color: '#000' },
    ]);
  });

  it('decodes semantic tokens by line', () => {
    const lines = semanticTokensByLine([2, 4, 3, 0, 1, 0, 6, 2, 1, 0, 1, 2, 5, 1, 0]);
    expect(lines.get(2)).toEqual([
      { start: 4, length: 3, type: 0, modifiers: 1 },
      { start: 10, length: 2, type: 1, modifiers: 0 },
    ]);
    expect(lines.get(3)).toEqual([{ start: 2, length: 5, type: 1, modifiers: 0 }]);
    expect(modifierNames(0b101, ['declaration', 'static', 'readonly'])).toEqual(['declaration', 'readonly']);
  });

  it('cuts the indentation and merges equal styles', () => {
    const text = '    return a;';
    const runs = [
      { start: 0, end: 4, color: '#000' },
      { start: 4, end: 10, color: '#00f' },
      { start: 10, end: 13, color: '#00f' },
    ];
    expect(segments(text, runs, 4)).toEqual([{ text: 'return a;', color: '#00f' }]);
  });

  it('finds the theme the window shows, following the system when asked', () => {
    const settings = { colorTheme: 'Islands Light', preferredDarkColorTheme: 'Islands Dark', preferredLightColorTheme: 'Islands Light' };
    expect(activeThemeName('dark', settings)).toBe('Islands Light');
    expect(activeThemeName('dark', { ...settings, autoDetectColorScheme: true })).toBe('Islands Dark');
    expect(activeThemeName('highContrast', { ...settings, preferredHighContrastColorTheme: 'Default High Contrast' })).toBe('Default High Contrast');
  });

  it('names a theme like the window class VS Code gives it', () => {
    expect(themeClass('vscode.theme-abyss', './themes/abyss-color-theme.json')).toBe('vscode-theme-abyss-themes-abyss-color-theme-json');
    expect(themeClass('TomFregonese.UnIntelliJ', 'themes/islands-dark-color-theme.json')).toBe('TomFregonese-UnIntelliJ-themes-islands-dark-color-theme-json');
  });
});
