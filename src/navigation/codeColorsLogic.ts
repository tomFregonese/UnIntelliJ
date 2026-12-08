/**
 * Syntax colors of single code lines, as VS Code shows them: TextMate tokens colored by the theme's
 * `tokenColors`, then semantic tokens colored by its `semanticTokenColors`. Pure: no `vscode` import.
 */

export interface Style {
  color?: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
}

/** Characters `start` (inclusive) to `end` (exclusive) of a line, with their style. */
export interface Run extends Style {
  start: number;
  end: number;
}

/** A piece of displayed text with its style. */
export interface Segment extends Style {
  text: string;
}

// vscode-textmate's encoded token attributes (EncodedTokenAttributes).
const FONT_STYLE_MASK = 0b00000000000000000111100000000000;
const FONT_STYLE_OFFSET = 11;
const FOREGROUND_MASK = 0b00000000111111111000000000000000;
const FOREGROUND_OFFSET = 15;
const ITALIC = 1;
const BOLD = 2;
const UNDERLINE = 4;
const STRIKETHROUGH = 8;

function fontStyle(bits: number): Style {
  const style: Style = {};
  if (bits & ITALIC) {
    style.italic = true;
  }
  if (bits & BOLD) {
    style.bold = true;
  }
  if (bits & UNDERLINE) {
    style.underline = true;
  }
  if (bits & STRIKETHROUGH) {
    style.strikethrough = true;
  }
  return style;
}

/** Runs of a line from `grammar.tokenizeLine2` tokens ([start, metadata]…) and the registry's color map. */
export function textMateRuns(tokens: Uint32Array, length: number, colorMap: readonly string[]): Run[] {
  const runs: Run[] = [];
  for (let i = 0; i < tokens.length; i += 2) {
    const start = tokens[i];
    const end = i + 2 < tokens.length ? tokens[i + 2] : length;
    if (end <= start) {
      continue;
    }
    const metadata = tokens[i + 1];
    const color = colorMap[(metadata & FOREGROUND_MASK) >>> FOREGROUND_OFFSET];
    runs.push({ start, end, ...(color ? { color } : {}), ...fontStyle((metadata & FONT_STYLE_MASK) >>> FONT_STYLE_OFFSET) });
  }
  return runs;
}

/** A theme's `semanticTokenColors` value: a color, or a style object. */
export type SemanticRuleValue = string | { foreground?: string; bold?: boolean; italic?: boolean; underline?: boolean; strikethrough?: boolean; fontStyle?: string };

interface Selector {
  type: string;
  modifiers: string[];
  language?: string;
}

function parseSelector(selector: string): Selector {
  const [main, language] = selector.split(':');
  const [type, ...modifiers] = main.split('.');
  return { type, modifiers, language };
}

function ruleStyle(value: SemanticRuleValue): Style {
  if (typeof value === 'string') {
    return { color: value };
  }
  const style: Style = {};
  if (value.foreground) {
    style.color = value.foreground;
  }
  const font = value.fontStyle;
  const flag = (name: 'bold' | 'italic' | 'underline' | 'strikethrough') => (font !== undefined ? font.split(/\s+/).includes(name) : value[name]);
  for (const name of ['bold', 'italic', 'underline', 'strikethrough'] as const) {
    const on = flag(name);
    if (on !== undefined) {
      style[name] = on;
    }
  }
  return style;
}

/**
 * The style of a semantic token, as VS Code resolves it: every matching rule applies, the more
 * specific ones (named type over `*`, more modifiers, a language) overriding the others property by
 * property. Undefined when no rule matches (the TextMate colors then stay).
 */
export function semanticStyle(rules: Readonly<Record<string, SemanticRuleValue>>, type: string, modifiers: readonly string[], language: string): Style | undefined {
  const matches = Object.entries(rules)
    .map(([selector, value]) => ({ selector: parseSelector(selector), value }))
    .filter(({ selector }) => (selector.type === '*' || selector.type === type) && selector.modifiers.every((m) => modifiers.includes(m)) && (!selector.language || selector.language === language))
    .map((match) => ({ ...match, score: (match.selector.type === '*' ? 0 : 100) + match.selector.modifiers.length * 10 + (match.selector.language ? 1 : 0) }))
    .sort((a, b) => a.score - b.score);
  if (matches.length === 0) {
    return undefined;
  }
  return matches.reduce<Style>((style, match) => ({ ...style, ...ruleStyle(match.value) }), {});
}

/** `runs` with `style` applied over characters `start` to `end` (runs split where needed). */
export function overlay(runs: readonly Run[], start: number, end: number, style: Style): Run[] {
  const result: Run[] = [];
  for (const run of runs) {
    if (run.end <= start || run.start >= end) {
      result.push(run);
      continue;
    }
    if (run.start < start) {
      result.push({ ...run, end: start });
    }
    result.push({ ...run, ...style, start: Math.max(run.start, start), end: Math.min(run.end, end) });
    if (run.end > end) {
      result.push({ ...run, start: end });
    }
  }
  return result;
}

/** Decoded semantic tokens of one line: [start, length, type index, modifier bits] from a SemanticTokens `data` array. */
export function semanticTokensByLine(data: Uint32Array | readonly number[]): Map<number, { start: number; length: number; type: number; modifiers: number }[]> {
  const lines = new Map<number, { start: number; length: number; type: number; modifiers: number }[]>();
  let line = 0;
  let start = 0;
  for (let i = 0; i + 4 < data.length; i += 5) {
    const deltaLine = data[i];
    line += deltaLine;
    start = deltaLine === 0 ? start + data[i + 1] : data[i + 1];
    const tokens = lines.get(line) ?? [];
    tokens.push({ start, length: data[i + 2], type: data[i + 3], modifiers: data[i + 4] });
    lines.set(line, tokens);
  }
  return lines;
}

/** The modifier names set in `bits`, from the legend. */
export function modifierNames(bits: number, legend: readonly string[]): string[] {
  return legend.filter((_, i) => (bits & (1 << i)) !== 0);
}

/** The line from character `from` (its indentation removed) as styled segments. */
export function segments(text: string, runs: readonly Run[], from: number): Segment[] {
  const styleKey = (style: Style) => [style.color ?? '', style.bold, style.italic, style.underline, style.strikethrough].join('|');
  const result: Segment[] = [];
  for (const run of runs) {
    const start = Math.max(run.start, from);
    if (run.end <= start) {
      continue;
    }
    const style: Style = {};
    for (const key of ['color', 'bold', 'italic', 'underline', 'strikethrough'] as const) {
      if (run[key] !== undefined) {
        (style as Record<string, unknown>)[key] = run[key];
      }
    }
    const piece = text.slice(start, run.end);
    const last = result[result.length - 1];
    if (last && styleKey(last) === styleKey(style)) {
      last.text += piece;
    } else {
      result.push({ text: piece, ...style });
    }
  }
  return result;
}

/** Theme settings VS Code chooses the window's theme from. */
export interface ThemeSettings {
  colorTheme?: string;
  autoDetectColorScheme?: boolean;
  autoDetectHighContrast?: boolean;
  preferredDarkColorTheme?: string;
  preferredLightColorTheme?: string;
  preferredHighContrastColorTheme?: string;
  preferredHighContrastLightColorTheme?: string;
}

/**
 * The theme the window shows, chosen like VS Code: with the theme following the system, the preferred
 * theme of the kind shown (light, dark, high contrast) instead of `workbench.colorTheme`.
 */
export function activeThemeName(kind: 'light' | 'dark' | 'highContrast' | 'highContrastLight', settings: ThemeSettings): string | undefined {
  if (settings.autoDetectHighContrast !== false && kind === 'highContrast' && settings.preferredHighContrastColorTheme) {
    return settings.preferredHighContrastColorTheme;
  }
  if (settings.autoDetectHighContrast !== false && kind === 'highContrastLight' && settings.preferredHighContrastLightColorTheme) {
    return settings.preferredHighContrastLightColorTheme;
  }
  if (settings.autoDetectColorScheme && (kind === 'dark' || kind === 'light')) {
    return (kind === 'dark' ? settings.preferredDarkColorTheme : settings.preferredLightColorTheme) ?? settings.colorTheme;
  }
  return settings.colorTheme;
}

/** The CSS class VS Code gives its window for a theme of an extension: `<extension id>-<theme path>`. */
export function themeClass(extensionId: string, themePath: string): string {
  const id = `${extensionId}-${themePath.replace(/^\.\//, '')}`.replace(/[^_a-zA-Z0-9-]/g, '-');
  return /^[0-9-]/.test(id) ? `_${id}` : id;
}
