import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { parse as parseJsonc } from 'jsonc-parser';
import * as vscode from 'vscode';
import { INITIAL, IGrammar, IOnigLib, IRawGrammar, IRawTheme, parseRawGrammar, Registry, StateStack } from 'vscode-textmate';
import { createOnigScanner, createOnigString, loadWASM } from 'vscode-oniguruma';
import { THEME_LABELS } from '../appearance/themeLogic';
import { modifierNames, overlay, Run, Segment, segments, SemanticRuleValue, semanticStyle, semanticTokensByLine, Style, textMateRuns, activeThemeName, themeClass } from './codeColorsLogic';

interface GrammarContribution {
  language?: string;
  scopeName: string;
  path: string;
  injectTo?: string[];
  embeddedLanguages?: Record<string, string>;
}

interface ThemeFile {
  include?: string;
  type?: string;
  colors?: Record<string, string>;
  tokenColors?: IRawTheme['settings'] | string;
  semanticHighlighting?: boolean;
  semanticTokenColors?: Record<string, SemanticRuleValue>;
}

interface Theme {
  textMate: IRawTheme;
  semantic: Record<string, SemanticRuleValue>;
  semanticEnabled: boolean;
}

/** Line numbers wanted in a file, by URI. */
export type WantedLines = Map<string, { uri: vscode.Uri; lines: Set<number> }>;

let wasmLoaded: Promise<void> | undefined;

/**
 * Colors lines of code like the editor does, for popups drawn outside an editor: the grammars of the
 * installed extensions and the active color theme (TextMate rules, then semantic token rules).
 */
export class CodeColors implements vscode.Disposable {
  private registry: Registry | undefined;
  private theme: Theme | undefined;
  private readonly grammars = new Map<string, Promise<IGrammar | null>>();
  /** The window's classes, one of which names the theme it shows (sent by Islands+). */
  private windowClasses: Set<string> | undefined;
  /** Id of the theme the window shows, as a page of ours sees it: the settings may name another. */
  private shownTheme: string | undefined;
  private usedTheme: string | undefined;

  private readonly disposables: vscode.Disposable[];

  constructor(private readonly extensionUri: vscode.Uri) {
    this.disposables = [
      vscode.window.onDidChangeActiveColorTheme(() => this.reset()),
      vscode.extensions.onDidChange(() => this.reset()),
      vscode.workspace.onDidChangeConfiguration(
        (e) => ['tokenColorCustomizations', 'semanticTokenColorCustomizations', 'semanticHighlighting'].some((key) => e.affectsConfiguration(`editor.${key}`)) && this.reset(),
      ),
    ];
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }

  /** The theme the window shows, from its classes: exact even when VS Code chose it (system light / dark). */
  setWindowClasses(classes: readonly string[]): void {
    const next = new Set(classes);
    if (!this.windowClasses || next.size !== this.windowClasses.size || [...next].some((c) => !this.windowClasses!.has(c))) {
      this.windowClasses = next;
      this.theme = undefined;
    }
  }

  /** The theme a page of ours sees; whether lines already colored had the colors of another. */
  setShownTheme(id: string | undefined): boolean {
    if (id === undefined || id === this.usedTheme) {
      return false;
    }
    this.reset();
    this.shownTheme = id;
    return true;
  }

  /** Forgets the theme and grammars (another theme or new extensions). */
  private reset(): void {
    this.shownTheme = undefined;
    this.registry = undefined;
    this.theme = undefined;
    this.grammars.clear();
  }

  /** Each wanted line from its first non-blank character, as styled segments, keyed `uri#line`. */
  async colorize(wanted: WantedLines): Promise<Map<string, { segments: Segment[]; indent: number }>> {
    const result = new Map<string, { segments: Segment[]; indent: number }>();
    await Promise.all(
      [...wanted.values()].map(async ({ uri, lines }) => {
        let document: vscode.TextDocument;
        try {
          document = await vscode.workspace.openTextDocument(uri);
        } catch {
          return;
        }
        const runs = await this.fileRuns(document, lines).catch(() => new Map<number, Run[]>());
        for (const line of lines) {
          if (line >= document.lineCount) {
            continue;
          }
          const text = document.lineAt(line).text;
          const indent = text.length - text.trimStart().length;
          result.set(`${uri.toString()}#${line}`, { segments: segments(text, runs.get(line) ?? [{ start: 0, end: text.length }], indent), indent });
        }
      }),
    );
    return result;
  }

  private async fileRuns(document: vscode.TextDocument, lines: Set<number>): Promise<Map<number, Run[]>> {
    const runs = new Map<number, Run[]>();
    const grammar = await this.grammar(document.languageId);
    const theme = await this.loadTheme();
    const colorMap = this.registry?.getColorMap() ?? [];
    const last = Math.min(Math.max(...lines), document.lineCount - 1);
    // From the top of the file: a line inside a block comment or a text block needs the lines before it.
    let state: StateStack = INITIAL;
    for (let line = 0; line <= last && grammar; line++) {
      const text = document.lineAt(line).text;
      const result = grammar.tokenizeLine2(text, state, 500);
      state = result.ruleStack;
      if (lines.has(line)) {
        runs.set(line, textMateRuns(result.tokens, text.length, colorMap));
      }
    }
    if (theme.semanticEnabled && Object.keys(theme.semantic).length > 0) {
      await this.applySemantic(document, lines, runs, theme.semantic);
    }
    return runs;
  }

  private async applySemantic(document: vscode.TextDocument, lines: Set<number>, runs: Map<number, Run[]>, rules: Record<string, SemanticRuleValue>): Promise<void> {
    const first = Math.min(...lines);
    const last = Math.min(Math.max(...lines), document.lineCount - 1);
    const range = new vscode.Range(first, 0, last, document.lineAt(last).text.length);
    const legend = await vscode.commands.executeCommand<vscode.SemanticTokensLegend | undefined>('vscode.provideDocumentRangeSemanticTokensLegend', document.uri, range);
    const tokens = legend && (await vscode.commands.executeCommand<vscode.SemanticTokens | undefined>('vscode.provideDocumentRangeSemanticTokens', document.uri, range));
    if (!legend || !tokens) {
      return;
    }
    for (const [line, lineTokens] of semanticTokensByLine(tokens.data)) {
      const lineRuns = runs.get(line);
      if (!lines.has(line) || !lineRuns) {
        continue;
      }
      let styled = lineRuns;
      for (const token of lineTokens) {
        const style = semanticStyle(rules, legend.tokenTypes[token.type] ?? '', modifierNames(token.modifiers, legend.tokenModifiers), document.languageId);
        if (style) {
          styled = overlay(styled, token.start, token.start + token.length, style);
        }
      }
      runs.set(line, styled);
    }
  }

  /** How the theme shows each kind of token, given by its TextMate scope: for an editor of ours, with its own parser. */
  async scopeStyles<K extends string>(languageId: string, scopes: Readonly<Record<K, string>>): Promise<Record<K, Style>> {
    const { textMate } = await this.loadTheme();
    const scopeName = this.contributions().find((g) => g.language === languageId)?.scopeName ?? 'source';
    const kinds = Object.entries<string>(scopes) as [K, string][];
    // A grammar where each kind is a character, and a line with one of each: only a grammar can be asked for colors.
    const character = (index: number) => String.fromCharCode(0x4e00 + index);
    const registry = new Registry({ onigLib: this.onigLib(), theme: textMate, loadGrammar: () => Promise.resolve({ scopeName, patterns: kinds.map(([, name], i) => ({ match: character(i), name })), repository: {} as IRawGrammar['repository'] }) });
    const grammar = await registry.loadGrammar(scopeName);
    const line = kinds.map((_, i) => character(i)).join('');
    const runs = grammar ? textMateRuns(grammar.tokenizeLine2(line, INITIAL).tokens, line.length, registry.getColorMap()) : [];
    const styles = kinds.map(([kind], i) => {
      const { color, bold, italic, underline, strikethrough } = runs.find((run) => run.start <= i && i < run.end) ?? {};
      return [kind, { color, bold, italic, underline, strikethrough }];
    });
    registry.dispose();
    return Object.fromEntries(styles) as Record<K, Style>;
  }

  // --- Grammars ------------------------------------------------------------------------------------

  private contributions(): GrammarContribution[] {
    return vscode.extensions.all.flatMap((extension) =>
      ((extension.packageJSON?.contributes?.grammars as GrammarContribution[] | undefined) ?? []).map((g) => ({ ...g, path: path.join(extension.extensionPath, g.path) })),
    );
  }

  private async onigLib(): Promise<IOnigLib> {
    wasmLoaded ??= readFile(vscode.Uri.joinPath(this.extensionUri, 'dist', 'onig.wasm').fsPath).then((data) => loadWASM(data));
    await wasmLoaded;
    return { createOnigScanner, createOnigString };
  }

  private async getRegistry(): Promise<Registry> {
    if (this.registry) {
      return this.registry;
    }
    const contributions = this.contributions();
    const theme = await this.loadTheme();
    this.registry = new Registry({
      onigLib: this.onigLib(),
      theme: theme.textMate,
      loadGrammar: async (scopeName) => {
        const found = contributions.find((g) => g.scopeName === scopeName);
        return found ? parseRawGrammar(await readFile(found.path, 'utf8'), found.path) : null;
      },
      getInjections: (scopeName) => contributions.filter((g) => g.injectTo?.includes(scopeName)).map((g) => g.scopeName),
    });
    return this.registry;
  }

  private grammar(languageId: string): Promise<IGrammar | null> {
    let grammar = this.grammars.get(languageId);
    if (!grammar) {
      grammar = (async () => {
        const contribution = this.contributions().find((g) => g.language === languageId);
        return contribution ? (await this.getRegistry()).loadGrammar(contribution.scopeName) : null;
      })().catch(() => null);
      this.grammars.set(languageId, grammar);
    }
    return grammar;
  }

  // --- Theme ---------------------------------------------------------------------------------------

  private async loadTheme(): Promise<Theme> {
    if (this.theme) {
      return this.theme;
    }
    const workbench = vscode.workspace.getConfiguration('workbench');
    const kinds = { [vscode.ColorThemeKind.Light]: 'light', [vscode.ColorThemeKind.Dark]: 'dark', [vscode.ColorThemeKind.HighContrast]: 'highContrast', [vscode.ColorThemeKind.HighContrastLight]: 'highContrastLight' } as const;
    let id =
      this.shownTheme ??
      activeThemeName(kinds[vscode.window.activeColorTheme.kind], {
        colorTheme: workbench.get('colorTheme'),
        autoDetectColorScheme: vscode.workspace.getConfiguration('window').get('autoDetectColorScheme'),
        autoDetectHighContrast: vscode.workspace.getConfiguration('window').get('autoDetectHighContrast'),
        preferredDarkColorTheme: workbench.get('preferredDarkColorTheme'),
        preferredLightColorTheme: workbench.get('preferredLightColorTheme'),
        preferredHighContrastColorTheme: workbench.get('preferredHighContrastColorTheme'),
        preferredHighContrastLightColorTheme: workbench.get('preferredHighContrastLightColorTheme'),
      }) ?? '';
    let file: ThemeFile = {};
    const contributed = vscode.extensions.all.map((extension) => ({ extension, themes: (extension.packageJSON?.contributes?.themes as { id?: string; label?: string; uiTheme?: string; path: string }[] | undefined) ?? [] }));
    const shown = this.windowClasses && contributed.flatMap(({ extension, themes }) => themes.filter((t) => this.windowClasses!.has(themeClass(extension.id, t.path))))[0];
    if (shown) {
      id = shown.id ?? shown.label ?? id;
    }
    // The settings may name a light theme while the window is dark, or the reverse: unreadable.
    const { kind } = vscode.window.activeColorTheme;
    const uiTheme = contributed.flatMap(({ themes }) => themes).find((theme) => (theme.id ?? theme.label) === id)?.uiTheme;
    if (!shown && !this.shownTheme && ((kind === vscode.ColorThemeKind.Dark && uiTheme === 'vs') || (kind === vscode.ColorThemeKind.Light && uiTheme === 'vs-dark'))) {
      id = THEME_LABELS[uiTheme === 'vs' ? 'islandsDark' : 'islandsLight'];
    }
    this.usedTheme = id;
    for (const { extension, themes } of contributed) {
      const found = shown ? themes.find((t) => t === shown) : themes.find((t) => (t.id ?? t.label) === id);
      if (found) {
        file = await readTheme(path.join(extension.extensionPath, found.path));
        break;
      }
    }
    const editor = vscode.workspace.getConfiguration('editor');
    const textMateCustom = editor.get<{ textMateRules?: IRawTheme['settings'] } & Record<string, unknown>>('tokenColorCustomizations') ?? {};
    const semanticCustom = editor.get<{ enabled?: boolean; rules?: Record<string, SemanticRuleValue> } & Record<string, unknown>>('semanticTokenColorCustomizations') ?? {};
    const forTheme = <T>(custom: Record<string, unknown>): T | undefined => custom[`[${id}]`] as T | undefined;
    const foreground = file.colors?.['editor.foreground'] ?? (file.type === 'light' ? '#000000' : '#CCCCCC');
    const tokenColors = Array.isArray(file.tokenColors) ? file.tokenColors : [];
    this.theme = {
      textMate: {
        settings: [
          { settings: { foreground } },
          ...tokenColors,
          ...(textMateCustom.textMateRules ?? []),
          ...(forTheme<{ textMateRules?: IRawTheme['settings'] }>(textMateCustom)?.textMateRules ?? []),
        ],
      },
      semantic: { ...file.semanticTokenColors, ...semanticCustom.rules, ...forTheme<{ rules?: Record<string, SemanticRuleValue> }>(semanticCustom)?.rules },
      semanticEnabled: semanticSetting(editor) ?? semanticCustom.enabled ?? forTheme<{ enabled?: boolean }>(semanticCustom)?.enabled ?? file.semanticHighlighting ?? false,
    };
    return this.theme;
  }
}

/** `editor.semanticHighlighting.enabled` when it is not left to the theme. */
function semanticSetting(editor: vscode.WorkspaceConfiguration): boolean | undefined {
  const value = editor.get<boolean | 'configuredByTheme'>('semanticHighlighting.enabled');
  return typeof value === 'boolean' ? value : undefined;
}

/** A theme file with the files it includes merged in (the including file wins). */
async function readTheme(file: string, depth = 0): Promise<ThemeFile> {
  const theme = (parseJsonc(await readFile(file, 'utf8')) ?? {}) as ThemeFile;
  if (!theme.include || depth > 5) {
    return theme;
  }
  const base = await readTheme(path.join(path.dirname(file), theme.include), depth + 1).catch((): ThemeFile => ({}));
  return {
    type: theme.type ?? base.type,
    colors: { ...base.colors, ...theme.colors },
    tokenColors: [...(Array.isArray(base.tokenColors) ? base.tokenColors : []), ...(Array.isArray(theme.tokenColors) ? theme.tokenColors : [])],
    semanticHighlighting: theme.semanticHighlighting ?? base.semanticHighlighting,
    semanticTokenColors: { ...base.semanticTokenColors, ...theme.semanticTokenColors },
  };
}
