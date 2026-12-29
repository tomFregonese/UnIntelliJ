import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { CodeColors, WantedLines } from './codeColors';
import { PopupBridge } from './popupBridge';
import { t } from '../i18n/i18n';
import { fileIconPath } from '../search/fileIcons';
import { openLocation } from '../search/searchEverywhere';
import { FromUsagesPage, UsageRow, UsagesMessage } from './usagesProtocol';
import { isSupported, ModalPage, ModalWindows } from '../window/modalWindows';
import { covers, ctrlClickTarget, importLines, isTestPath, matchRange, Spot, usagesOf } from './usagesLogic';

/** More would make the popup slow to fill and useless to read (IntelliJ also pages them). */
const MAX_USAGES = 500;
const WINDOW_SIZE = { width: 860, height: 480 };

type Located = Spot & { uri: vscode.Uri };

function located(location: vscode.Location | vscode.LocationLink): Located {
  const uri = 'targetUri' in location ? location.targetUri : location.uri;
  const range = 'targetUri' in location ? (location.targetSelectionRange ?? location.targetRange) : location.range;
  return { uri, path: uri.toString(), start: range.start, end: range.end };
}

const OPEN_TO_SIDE: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('split-horizontal'), tooltip: t('Open to the Side') };

function showImports(count: number): string {
  return count === 1 ? t('Show 1 import') : t('Show {0} imports', count);
}

/**
 * IntelliJ's Go to Declaration or Usages (Ctrl+B, Ctrl+click) and Show Usages (Ctrl+Alt+F7): a
 * popup listing each usage with its file icon, line and file, instead of VS Code's peek view.
 */
export class Usages {
  private readonly colors: CodeColors;
  /** The usages shown in the window's popup, by popup id (the newest only). */
  private shown: { id: number; spots: Located[]; more?: () => void } | undefined;
  private popups = 0;
  private window: ModalPage<UsagesMessage, FromUsagesPage> | undefined;
  private readonly icons = new Map<string, string>();

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly windows: ModalWindows,
    private readonly bridge?: PopupBridge,
  ) {
    this.colors = new CodeColors(extensionUri);
  }

  register(): vscode.Disposable[] {
    return [
      this.colors,
      ...(this.bridge
        ? [
            this.bridge.onMessage((message) => {
              if (message.type === 'theme' && Array.isArray(message.classes)) {
                this.colors.setWindowClasses(message.classes.filter((c) => typeof c === 'string'));
              }
              if (message.type === 'open') {
                this.onOpen(message);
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

  /** A row of the popup was chosen. */
  private onOpen({ id, index, toSide }: Pick<FromUsagesPage, 'id' | 'index' | 'toSide'>): void {
    if (this.shown?.id !== id) {
      return;
    }
    const { spots, more } = this.shown;
    if (index === spots.length) {
      more?.();
    } else if (spots[index]) {
      this.shown = undefined;
      const { uri, start, end } = spots[index];
      const open = () => openLocation(uri, toSide, new vscode.Position(start.line, start.character), end.line === start.line ? end.character - start.character : 0);
      // Once the window is closed, or the file would open in it.
      void (this.window ? this.window.close().then(open) : open());
    }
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
        if (!(await this.popup(declarations, [], { title: t('Choose Declaration'), symbol: '', scope: '', total: declarations.length }))) {
          await this.pick(declarations, [], t('Choose Declaration'));
        }
    }
  }

  async showUsages(document: vscode.TextDocument, position: vscode.Position, known?: Located[]): Promise<void> {
    const word = document.getText(document.getWordRangeAtPosition(position)) || t('symbol');
    const [declarations, references] = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: t('Searching for usages of {0}…', word) }, () =>
      Promise.all([known ?? this.declarations(document, position), vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', document.uri, position)]),
    );
    const all = usagesOf((references ?? []).map(located), declarations);
    const inImports = await this.inImports(all);
    // An import says little about where a class is used: imports come last, on demand. Alone, they are all there is.
    const used = all.filter((spot) => !inImports.has(spot));
    const [usages, imports] = used.length > 0 ? [used, [...inImports]] : [all, []];
    if (usages.length === 0) {
      void vscode.window.showInformationMessage(t('No usages of {0} found.', word));
      return;
    }
    if (usages.length === 1) {
      return openLocation(usages[0].uri, false, new vscode.Position(usages[0].start.line, usages[0].start.character), usages[0].end.character - usages[0].start.character);
    }
    if (await this.popup(usages.slice(0, MAX_USAGES), imports.slice(0, MAX_USAGES), { title: t('Usages of'), symbol: word, scope: t('in Project Files'), total: usages.length })) {
      return;
    }
    await this.pick(usages, imports, usages.length > MAX_USAGES ? t('Usages of {0} (first {1} of {2})', word, MAX_USAGES, usages.length) : t('Usages of {0} ({1})', word, usages.length));
  }

  /** The usages that are in an import statement. */
  private async inImports(usages: readonly Located[]): Promise<Set<Located>> {
    const files = new Map(usages.map((spot) => [spot.path, spot.uri]));
    const lines = new Map<string, Set<number>>();
    await Promise.all(
      [...files].map(async ([key, uri]) => {
        const open = vscode.workspace.textDocuments.find((d) => d.uri.toString() === key);
        const text = open?.getText() ?? (await Promise.resolve(vscode.workspace.fs.readFile(uri)).then((data) => Buffer.from(data).toString('utf8'), () => ''));
        lines.set(key, importLines(text));
      }),
    );
    return new Set(usages.filter((spot) => lines.get(spot.path)!.has(spot.start.line)));
  }

  /**
   * IntelliJ's Show Usages popup: each usage's line of code in the editor's colors with the usage marked, its file and
   * line number, test code on a green background. The last row adds the imports. Islands+ draws it at the caret; without
   * it, it is a window of ours in the middle of VS Code's. False when this VS Code has neither.
   */
  private async popup(spots: readonly Located[], imports: readonly Located[], header: { title: string; symbol: string; scope: string; total: number }, selected = 0): Promise<boolean> {
    if (!this.bridge?.connected && (!isSupported() || this.windows.unavailable)) {
      return false;
    }
    const wanted: WantedLines = new Map();
    for (const spot of spots) {
      const entry = wanted.get(spot.path) ?? { uri: spot.uri, lines: new Set<number>() };
      entry.lines.add(spot.start.line);
      wanted.set(spot.path, entry);
    }
    const lines = await this.colors.colorize(wanted);
    const dark = vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.Dark || vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.HighContrast;
    const rows: UsageRow[] = await Promise.all(
      spots.map(async (spot) => {
        const name = path.posix.basename(spot.uri.path);
        const line = lines.get(`${spot.uri.toString()}#${spot.start.line}`);
        return {
          icon: await this.icon(name, dark),
          segments: line?.segments ?? [],
          match: line ? matchRange(spot, line.indent, ' '.repeat(line.indent) + line.segments.map((s) => s.text).join(''), header.symbol) : undefined,
          file: name,
          line: String(spot.start.line + 1),
          path: vscode.workspace.asRelativePath(spot.uri, true),
          test: isTestPath(spot.uri.path),
        };
      }),
    );
    if (imports.length > 0) {
      rows.push({ icon: '', segments: [{ text: showImports(imports.length) }], match: undefined, file: '', line: '', path: '', test: false });
    }
    const id = ++this.popups;
    const { total } = header;
    this.shown = { id, spots: [...spots], more: imports.length > 0 ? () => void this.popup([...spots, ...imports], [], { ...header, total: total + imports.length }, spots.length) : undefined };
    const count = header.symbol === '' ? '' : total > spots.length ? t('first {0} of {1} usages', spots.length, total) : t('{0} usages', total);
    const message: UsagesMessage = { type: 'usages', id, title: header.title, symbol: header.symbol, scope: header.scope, count, empty: t('Nothing matches'), rows, selected };
    return this.bridge?.send(message) || this.showWindow(message, () => this.popup(spots, imports, header, selected));
  }

  /** Shows the usages in the window, opened if it is not. */
  private async showWindow(message: UsagesMessage, recolor: () => Promise<boolean>): Promise<boolean> {
    if (this.window?.isOpen) {
      this.window.post(message);
      return true;
    }
    this.window = new ModalPage(this.windows, 'usages', WINDOW_SIZE, (from) => this.onOpen(from));
    const { window } = this;
    window.post(message);
    const opened = await window.open([message.title, message.symbol].filter(Boolean).join(' '));
    return opened && window.isOpen && this.colors.setShownTheme(window.theme) ? recolor() : opened;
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

  /** The list: file icon, the line's code, then file name and line number, like IntelliJ. */
  private async pick(spots: readonly Located[], imports: readonly Located[], title: string): Promise<void> {
    const shown = [...spots.slice(0, MAX_USAGES), ...imports.slice(0, MAX_USAGES)];
    const documents = new Map<string, vscode.TextDocument | undefined>();
    await Promise.all(
      [...new Set(shown.map((s) => s.path))].map(async (key) => {
        const uri = shown.find((s) => s.path === key)!.uri;
        documents.set(key, await Promise.resolve(vscode.workspace.openTextDocument(uri)).catch(() => undefined));
      }),
    );
    type Item = vscode.QuickPickItem & { spot?: Located; more?: boolean };
    const toItem = (spot: Located): Item => {
      const name = path.posix.basename(spot.uri.path);
      const line = documents.get(spot.path)?.lineAt(Math.min(spot.start.line, documents.get(spot.path)!.lineCount - 1)).text.trim() ?? '';
      return {
        label: line.slice(0, 200) || name,
        description: `${name} ${spot.start.line + 1}`,
        iconPath: fileIconPath(this.extensionUri, name),
        buttons: [OPEN_TO_SIDE],
        spot,
      };
    };
    // Test code apart, as IntelliJ shows it on green (a Quick Pick has no row colors).
    const listed = shown.slice(0, Math.min(spots.length, MAX_USAGES));
    const tests = listed.filter((spot) => isTestPath(spot.uri.path));
    const items: Item[] = [
      ...listed.filter((spot) => !isTestPath(spot.uri.path)).map(toItem),
      ...(tests.length ? [{ label: t('Test code'), kind: vscode.QuickPickItemKind.Separator }, ...tests.map(toItem)] : []),
    ];
    const quickPick = vscode.window.createQuickPick<Item>();
    quickPick.title = title;
    quickPick.placeholder = t('Type to filter · Enter opens');
    quickPick.matchOnDescription = true;
    // The separator ends the test code; the row stays whatever is typed.
    const more: Item[] = [{ label: t('Imports'), kind: vscode.QuickPickItemKind.Separator }, { label: `$(ellipsis) ${showImports(imports.length)}`, alwaysShow: true, more: true }];
    quickPick.items = imports.length > 0 ? [...items, ...more] : items;
    // Keep the file / line order.
    (quickPick as unknown as { sortByLabel: boolean }).sortByLabel = false;
    const open = (item: Item | undefined, toSide: boolean) => {
      if (item?.more) {
        const added = shown.slice(listed.length).map(toItem);
        quickPick.items = [...items, more[0], ...added];
        quickPick.activeItems = added.slice(0, 1);
      } else if (item?.spot) {
        quickPick.hide();
        void openLocation(item.spot.uri, toSide, new vscode.Position(item.spot.start.line, item.spot.start.character), item.spot.end.line === item.spot.start.line ? item.spot.end.character - item.spot.start.character : 0);
      }
    };
    quickPick.onDidAccept(() => open(quickPick.selectedItems[0] ?? quickPick.activeItems[0], false));
    quickPick.onDidTriggerItemButton(({ item }) => open(item, true));
    quickPick.onDidHide(() => quickPick.dispose());
    quickPick.show();
  }
}
