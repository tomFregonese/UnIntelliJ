import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { CodeColors, WantedLines } from './codeColors';
import { PopupBridge } from './popupBridge';
import { t } from '../i18n/i18n';
import { fileIconPath } from '../search/fileIcons';
import { openLocation } from '../search/searchEverywhere';
import { covers, ctrlClickTarget, isTestPath, matchRange, Spot, usagesOf } from './usagesLogic';


/** More would make the popup slow to fill and useless to read (IntelliJ also pages them). */
const MAX_USAGES = 500;

export type Located = Spot & { uri: vscode.Uri };

function located(location: vscode.Location | vscode.LocationLink): Located {
  const uri = 'targetUri' in location ? location.targetUri : location.uri;
  const range = 'targetUri' in location ? (location.targetSelectionRange ?? location.targetRange) : location.range;
  return { uri, path: uri.toString(), start: range.start, end: range.end };
}

const OPEN_TO_SIDE: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('split-horizontal'), tooltip: t('Open to the Side') };

/**
 * IntelliJ's Go to Declaration or Usages (Ctrl+B, Ctrl+click) and Show Usages (Ctrl+Alt+F7): a
 * popup listing each usage with its file icon, line and file, instead of VS Code's peek view.
 */
export class Usages {
  private readonly colors: CodeColors;
  /** The usages shown in the window's popup, by popup id (the newest only). */
  private shown: { id: number; spots: Located[] } | undefined;
  private popups = 0;
  private readonly icons = new Map<string, string>();

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly bridge?: PopupBridge,
  ) {
    this.colors = new CodeColors(extensionUri);
  }

  register(): vscode.Disposable[] {
    return [
      vscode.window.onDidChangeActiveColorTheme(() => this.colors.reset()),
      vscode.extensions.onDidChange(() => this.colors.reset()),
      vscode.workspace.onDidChangeConfiguration((e) => (e.affectsConfiguration('editor.tokenColorCustomizations') || e.affectsConfiguration('editor.semanticTokenColorCustomizations') || e.affectsConfiguration('editor.semanticHighlighting')) && this.colors.reset()),
      ...(this.bridge
        ? [
            this.bridge.onMessage((message) => {
              if (message.type === 'theme' && Array.isArray(message.classes)) {
                this.colors.setWindowClasses(message.classes.filter((c) => typeof c === 'string'));
              }
              const spot = message.type === 'open' && this.shown?.id === message.id ? this.shown.spots[message.index] : undefined;
              if (spot) {
                this.shown = undefined;
                void openLocation(spot.uri, message.type === 'open' && message.toSide, new vscode.Position(spot.start.line, spot.start.character), spot.end.line === spot.start.line ? spot.end.character - spot.start.character : 0);
              }
            }),
          ]
        : []),
      vscode.commands.registerCommand('unintellij.gotoDeclarationOrUsages', () => this.withEditor((d, p) => this.gotoDeclarationOrUsages(d, p))),
      vscode.commands.registerCommand('unintellij.showUsages', () => this.withEditor((d, p) => this.showUsages(d, p))),
      // Ctrl+click on a declaration runs `editor.gotoLocation.alternativeDefinitionCommand`, which VS Code
      // limits to its own commands: UnIntelliJ sets it to Go to Declaration (see INTELLIJ_DEFAULTS), and
      // this provider answers it on a declaration by showing the usages popup instead of the peek view.
      vscode.languages.registerDeclarationProvider('*', { provideDeclaration: (document, position) => this.declarationOrUsages(document, position) }),
    ];
  }

  private withEditor(run: (document: vscode.TextDocument, position: vscode.Position) => Promise<void>): Promise<void> | undefined {
    const editor = vscode.window.activeTextEditor;
    return editor && run(editor.document, editor.selection.active);
  }

  private async declarations(document: vscode.TextDocument, position: vscode.Position): Promise<Located[]> {
    const found = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', document.uri, position);
    return (found ?? []).map(located);
  }

  /** On a declaration: the clicked spot itself (so VS Code does nothing more) and the usages popup. */
  private async declarationOrUsages(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.Location[]> {
    const declarations = await this.declarations(document, position);
    if (!declarations.some((d) => covers(d, document.uri.toString(), position))) {
      return [];
    }
    // After VS Code has handled the result, or its cursor move would close the popup.
    setTimeout(() => void this.showUsages(document, position, declarations), 100);
    return [new vscode.Location(document.uri, position)];
  }

  async gotoDeclarationOrUsages(document: vscode.TextDocument, position: vscode.Position): Promise<void> {
    const declarations = await this.declarations(document, position);
    switch (ctrlClickTarget(declarations, document.uri.toString(), position)) {
      case 'usages':
        return this.showUsages(document, position, declarations);
      case 'declaration':
        return openLocation(declarations[0].uri, false, new vscode.Position(declarations[0].start.line, declarations[0].start.character));
      case 'choose':
        return pickLocations(this.extensionUri, declarations, t('Choose Declaration'));
    }
  }

  async showUsages(document: vscode.TextDocument, position: vscode.Position, known?: Located[]): Promise<void> {
    const word = document.getText(document.getWordRangeAtPosition(position)) || t('symbol');
    const [declarations, references] = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: t('Searching for usages of {0}…', word) }, () =>
      Promise.all([known ?? this.declarations(document, position), vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', document.uri, position)]),
    );
    const usages = usagesOf((references ?? []).map(located), declarations);
    if (usages.length === 0) {
      void vscode.window.showInformationMessage(t('No usages of {0} found.', word));
      return;
    }
    if (usages.length === 1) {
      return openLocation(usages[0].uri, false, new vscode.Position(usages[0].start.line, usages[0].start.character), usages[0].end.character - usages[0].start.character);
    }
    if (await this.popup(usages, word)) {
      return;
    }
    await pickLocations(this.extensionUri, usages, usages.length > MAX_USAGES ? t('Usages of {0} (first {1} of {2})', word, MAX_USAGES, usages.length) : t('Usages of {0} ({1})', word, usages.length));
  }

  /**
   * IntelliJ's Show Usages popup, drawn in the window by Islands+ (VS Code's API has no such popup):
   * each usage's line of code in the editor's colors with the usage marked, its file and line number,
   * test code on a green background. False when Islands+ is not running in this window.
   */
  private async popup(usages: readonly Located[], word: string): Promise<boolean> {
    if (!this.bridge?.connected) {
      return false;
    }
    const spots = usages.slice(0, MAX_USAGES);
    const wanted: WantedLines = new Map();
    for (const spot of spots) {
      const entry = wanted.get(spot.path) ?? { uri: spot.uri, lines: new Set<number>() };
      entry.lines.add(spot.start.line);
      wanted.set(spot.path, entry);
    }
    const lines = await this.colors.colorize(wanted);
    const dark = vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.Dark || vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.HighContrast;
    const rows = await Promise.all(
      spots.map(async (spot) => {
        const name = path.posix.basename(spot.uri.path);
        const line = lines.get(`${spot.uri.toString()}#${spot.start.line}`);
        return {
          icon: await this.icon(name, dark),
          segments: line?.segments ?? [],
          match: line ? matchRange(spot, line.indent, ' '.repeat(line.indent) + line.segments.map((s) => s.text).join(''), word) : undefined,
          file: name,
          line: spot.start.line + 1,
          path: vscode.workspace.asRelativePath(spot.uri, true),
          test: isTestPath(spot.uri.path),
        };
      }),
    );
    const id = ++this.popups;
    this.shown = { id, spots };
    return this.bridge.send({
      type: 'usages',
      id,
      title: t('Usages of'),
      symbol: word,
      scope: t('in Project Files'),
      count: usages.length > MAX_USAGES ? t('first {0} of {1} usages', MAX_USAGES, usages.length) : usages.length === 1 ? t('1 usage') : t('{0} usages', usages.length),
      empty: t('Nothing matches'),
      rows,
    });
  }

  /** The file's New UI icon as a data URI (the window's page cannot load extension files). */
  private async icon(fileName: string, dark: boolean): Promise<string> {
    const uri = fileIconPath(this.extensionUri, fileName)[dark ? 'dark' : 'light'];
    let data = this.icons.get(uri.fsPath);
    if (data === undefined) {
      data = await readFile(uri.fsPath).then((svg) => `data:image/svg+xml;base64,${svg.toString('base64')}`, () => '');
      this.icons.set(uri.fsPath, data);
    }
    return data;
  }
}

/** A popup of places: file icon, the line's code, then file name and line number, like IntelliJ. */
export async function pickLocations(extensionUri: vscode.Uri, spots: readonly Located[], title: string): Promise<void> {
  const shown = spots.slice(0, MAX_USAGES);
  const documents = new Map<string, vscode.TextDocument | undefined>();
  await Promise.all(
    [...new Set(shown.map((s) => s.path))].map(async (key) => {
      const uri = shown.find((s) => s.path === key)!.uri;
      documents.set(key, await Promise.resolve(vscode.workspace.openTextDocument(uri)).catch(() => undefined));
    }),
  );
  type Item = vscode.QuickPickItem & { spot?: Located };
  const toItem = (spot: Located): Item => {
    const name = path.posix.basename(spot.uri.path);
    const line = documents.get(spot.path)?.lineAt(Math.min(spot.start.line, documents.get(spot.path)!.lineCount - 1)).text.trim() ?? '';
    return {
      label: line.slice(0, 200) || name,
      description: `${name} ${spot.start.line + 1}`,
      iconPath: fileIconPath(extensionUri, name),
      buttons: [OPEN_TO_SIDE],
      spot,
    };
  };
  // Test code apart, as IntelliJ shows it on green (a Quick Pick has no row colors).
  const tests = shown.filter((spot) => isTestPath(spot.uri.path));
  const items: Item[] = [
    ...shown.filter((spot) => !isTestPath(spot.uri.path)).map(toItem),
    ...(tests.length ? [{ label: t('Test code'), kind: vscode.QuickPickItemKind.Separator }, ...tests.map(toItem)] : []),
  ];
  const quickPick = vscode.window.createQuickPick<Item>();
  quickPick.title = title;
  quickPick.placeholder = t('Type to filter · Enter opens');
  quickPick.matchOnDescription = true;
  quickPick.items = items;
  // Keep the file / line order.
  (quickPick as unknown as { sortByLabel: boolean }).sortByLabel = false;
  const open = (item: Item | undefined, toSide: boolean) => {
    if (item?.spot) {
      quickPick.hide();
      void openLocation(item.spot.uri, toSide, new vscode.Position(item.spot.start.line, item.spot.start.character), item.spot.end.line === item.spot.start.line ? item.spot.end.character - item.spot.start.character : 0);
    }
  };
  quickPick.onDidAccept(() => open(quickPick.selectedItems[0] ?? quickPick.activeItems[0], false));
  quickPick.onDidTriggerItemButton(({ item }) => open(item, true));
  quickPick.onDidHide(() => quickPick.dispose());
  quickPick.show();
}
