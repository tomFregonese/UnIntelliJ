import { existsSync } from 'node:fs';
import * as vscode from 'vscode';
import { getSetting } from '../config/settings';
import type { ProjectIndex } from '../indexing/projectIndex';
import { ActionEntry, collectActions } from './actions';
import type { ChosenResults } from './chosen';
import type { ChosenEntry } from './chosenLogic';
import { excludedGlobs } from './excludes';
import { fileIconPath } from './fileIcons';
import { FileIndex, IndexedFile } from './fileIndex';
import { NavigationHistory } from './history';
import { Match, matchFile, matchName, matchTier, parseQuery, ParsedQuery, rank } from './matcher';
import { searchText } from './ripgrep';
import { symbolIconPath } from './symbolIcons';
import { SearchPopup, SearchWindow, SearchWindows } from './searchWindow';
import { isCode } from './textPattern';
import { isTestPath } from '../navigation/usagesLogic';
import { t } from '../i18n/i18n';

export const TABS = ['all', 'classes', 'files', 'symbols', 'actions', 'text'] as const;
export type TabId = (typeof TABS)[number];
const TAB_LABELS: Record<TabId, string> = { all: 'All', classes: 'Classes', files: 'Files', symbols: 'Symbols', actions: 'Actions', text: 'Text' };

export const VISIBLE_CONTEXT_KEY = 'unintellij.searchEverywhereVisible';

const CLASS_KINDS = new Set([vscode.SymbolKind.Class, vscode.SymbolKind.Interface, vscode.SymbolKind.Enum, vscode.SymbolKind.Struct]);
/** How long the last query is offered again when the popup reopens without a selection. */
const LAST_QUERY_MS = 60 * 60 * 1000;

const LIMITS = { all: 5, tab: 100, text: 200, allText: 10, chosenAll: 5, chosenTab: 10 };
/** Symbols kept between searches (all queries together), and how long before they are asked again. */
const SYMBOL_CACHE = { maxSymbols: 300_000, maxQueries: 500, refreshMs: 30_000 };
/** A provider slower than this: the results chosen before are shown alone meanwhile. */
const CHOSEN_FIRST_MS = 40;
/**
 * With the project index, language servers only add libraries and other languages: their first
 * answer for a text is not waited for longer than this (it comes in when ready).
 */
const PROVIDER_WAIT_MS = 300;

export interface SearchItem extends vscode.QuickPickItem {
  open?(toSide: boolean): Thenable<unknown>;
  /** Rows acting on the popup itself (load more, include non-project items): it stays open. */
  run?(): void;
  /** Identity of a result, to remember it when chosen and to find it again among new results. */
  remember?: Omit<ChosenEntry, 'queries'>;
  /** Test code: on a green background. */
  test?: boolean;
}

interface CachedSymbols {
  symbols: vscode.SymbolInformation[];
  at: number;
  /** Files changed since: asked again on next use. */
  epoch: number;
  refreshing?: Promise<void>;
}

const OPEN_TO_SIDE: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('split-horizontal'), tooltip: t('Open to the Side') };

/** Opens `uri`, optionally at a position, in the active or side editor group. */
export async function openLocation(uri: vscode.Uri, toSide: boolean, position?: vscode.Position, length = 0): Promise<void> {
  const selection = position ? new vscode.Range(position, position.translate(0, length)) : undefined;
  await vscode.window.showTextDocument(uri, { viewColumn: toSide ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active, selection, preview: false });
}

export function renderTabs(active: TabId, includeNonProject: boolean): string {
  const tabs = TABS.map((tab) => (tab === active ? `[${t(TAB_LABELS[tab])}]` : t(TAB_LABELS[tab]))).join('   ');
  return `${tabs}${includeNonProject ? '   · Including non-project items' : ''}`;
}

/** IntelliJ's Search Everywhere popup (double Shift). */
export class SearchEverywhere implements vscode.Disposable {
  private quickPick: SearchPopup | undefined;
  /** The window could not be opened once: Quick Pick from then on. */
  private windowFailed = false;
  /** File of the editor behind the popup: not among the recent ones. */
  private current: string | undefined;
  private tab: TabId = 'all';
  private includeNonProject = false;
  /** Non-project items switched on because the project had no result for the current text (IntelliJ). */
  private autoIncluded = false;
  /** "More" rows clicked for the current text: each loads one more page. */
  private pages = 0;
  private generation = 0;
  private cancellation: vscode.CancellationTokenSource | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private actions: ActionEntry[] | undefined;
  /** Opened on code selected in a diff: its place in the file, the first row as long as the text is the same. */
  private origin: { text: string; item: SearchItem } | undefined;
  /** Last text typed, offered again (selected) when the popup reopens, like IntelliJ. */
  private lastQuery: { value: string; at: number } | undefined;
  /**
   * Workspace symbols per query, kept between searches (least recently used dropped first): shown at
   * once, asked again behind when files changed or after a while, the list updated if they differ.
   */
  private readonly symbolCache = new Map<string, CachedSymbols>();
  private readonly pendingSymbols = new Map<string, Promise<vscode.SymbolInformation[]>>();
  private symbolEpoch = 0;
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly fileIndex: FileIndex,
    private readonly history: NavigationHistory,
    private readonly log: vscode.LogOutputChannel,
    /** Why Java classes and methods may be missing (Java support absent, Lightweight mode), or undefined. */
    private readonly javaHint: () => Promise<{ label: string; detail: string; run: () => Thenable<unknown> } | undefined> = async () => undefined,
    private readonly chosen?: ChosenResults,
    private readonly projectIndex?: ProjectIndex,
    private readonly windows?: SearchWindows,
  ) {
    const changed = () => this.symbolEpoch++;
    this.disposables.push(
      vscode.workspace.onDidSaveTextDocument(changed),
      vscode.workspace.onDidCreateFiles(changed),
      vscode.workspace.onDidDeleteFiles(changed),
      vscode.workspace.onDidRenameFiles(changed),
      fileIndex.onDidUpdate(() => this.refreshResults()),
      ...(projectIndex ? [projectIndex.onDidChange(() => this.refreshResults())] : []),
    );
  }

  /** New results behind the shown ones (file list rebuilt, symbols asked again): shown, keeping the selection. */
  private refreshResults(): void {
    if (this.quickPick && this.tab !== 'actions' && this.tab !== 'text') {
      this.scheduleUpdate(0);
    }
  }

  get visible(): boolean {
    return this.quickPick !== undefined;
  }

  get activeTab(): TabId {
    return this.tab;
  }

  /** Opens the popup on `tab`; when already open, switches tab or, for double Shift, toggles non-project items. */
  show(tab: TabId, initialValue?: string): void {
    if (this.quickPick) {
      if (tab === this.tab && tab === 'all') {
        this.includeNonProject = !this.includeNonProject;
      }
      this.switchTab(tab);
      return;
    }
    this.tab = tab;
    this.includeNonProject = getSetting('searchEverywhere.includeNonProjectItems');
    this.autoIncluded = false;
    this.pages = 0;
    this.actions = undefined;
    this.origin = initialValue === undefined && tab === 'all' ? this.selectedInDiff() : undefined;

    this.current = vscode.window.activeTextEditor?.document.uri.toString();
    const quickPick = this.createPopup();
    this.quickPick = quickPick;
    quickPick.placeholder = t('Type to search · Tab switches tabs · Shift Shift includes non-project items');
    if (initialValue !== undefined) {
      quickPick.value = initialValue;
    } else {
      const selection = vscode.window.activeTextEditor?.selection;
      const selected = selection && !selection.isEmpty && selection.isSingleLine ? vscode.window.activeTextEditor!.document.getText(selection) : '';
      const last = this.lastQuery && Date.now() - this.lastQuery.at < LAST_QUERY_MS ? this.lastQuery.value : '';
      quickPick.value = selected || last;
    }

    quickPick.onDidChangeValue((value) => {
      this.lastQuery = { value, at: Date.now() };
      this.resetPaging();
      this.scheduleUpdate();
    });
    const remember = (item: SearchItem) => item.remember && this.chosen?.record(item.remember, quickPick.value);
    quickPick.onDidAccept(() => {
      const item = quickPick.selectedItems[0] ?? quickPick.activeItems[0];
      if (item?.run) {
        item.run();
      } else if (item?.open) {
        remember(item);
        void this.close().then(() => item.open!(false));
      }
    });
    quickPick.onDidTriggerItemButton(({ item }) => {
      remember(item);
      void this.close().then(() => item.open?.(true));
    });
    quickPick.onDidTriggerButton((button) => this.onButton(button));
    quickPick.onDidHide(() => {
      this.lastQuery = { value: quickPick.value, at: Date.now() };
      this.cancellation?.cancel();
      clearTimeout(this.timer);
      quickPick.dispose();
      this.quickPick = undefined;
      void vscode.commands.executeCommand('setContext', VISIBLE_CONTEXT_KEY, false);
    });

    void vscode.commands.executeCommand('setContext', VISIBLE_CONTEXT_KEY, true);
    this.refreshChrome();
    quickPick.show();
    this.scheduleUpdate(0);
  }

  /** The window that looks like IntelliJ's popup, or VS Code's Quick Pick where there is none. */
  private createPopup(): SearchPopup {
    const window = this.windowFailed
      ? undefined
      : this.windows?.create({ switchTab: (tab) => this.switchTab(tab as TabId), cycleTab: (delta) => this.cycleTab(delta), setNonProject: (include) => this.setNonProject(include), find: () => this.findInFiles() }, (value) => {
          this.windowFailed = true;
          void this.close().then(() => this.show(this.tab, value));
        });
    if (window) {
      return window;
    }
    const quickPick = vscode.window.createQuickPick<SearchItem>();
    quickPick.matchOnDescription = false;
    quickPick.matchOnDetail = false;
    // Results are already ranked; keep our order (exists at runtime, not yet in the typings).
    (quickPick as unknown as { sortByLabel: boolean }).sortByLabel = false;
    return quickPick;
  }

  /** Closes the popup; what comes next can count on the editor behind. */
  private async close(): Promise<void> {
    await this.quickPick?.hide();
  }

  /** In a diff, IntelliJ's Jump to Source: the file itself, on the selected line (the closest same line, from the old side). */
  private selectedInDiff(): { text: string; item: SearchItem } | undefined {
    const editor = vscode.window.activeTextEditor;
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    if (!editor || editor.selection.isEmpty || !editor.selection.isSingleLine || !(input instanceof vscode.TabInputTextDiff) || input.modified.scheme !== 'file') {
      return undefined;
    }
    const { start } = editor.selection;
    const text = editor.document.getText(editor.selection);
    const lineText = editor.document.lineAt(start.line).text;
    const lines = vscode.workspace.textDocuments.find((d) => d.uri.toString() === input.modified.toString())?.getText().split(/\r?\n/) ?? [];
    const line = lines.reduce<number | undefined>((best, l, i) => (l === lineText && (best === undefined || Math.abs(i - start.line) < Math.abs(best - start.line)) ? i : best), undefined);
    if (line === undefined) {
      return undefined; // removed since
    }
    const item = this.textItem(input.modified, lineText.trim().slice(0, 150), `${vscode.workspace.asRelativePath(input.modified)}:${line + 1}`, line, start.character, text.length);
    return { text, item: { ...item, remember: undefined } };
  }

  switchTab(tab: TabId): void {
    this.tab = tab;
    this.pages = 0;
    this.refreshChrome();
    this.scheduleUpdate(0);
  }

  /** A letter typed while the window opens. */
  type(letter: string): void {
    if (this.quickPick instanceof SearchWindow) {
      this.quickPick.type(letter);
    }
  }

  cycleTab(delta: 1 | -1): void {
    const index = TABS.indexOf(this.tab);
    this.switchTab(TABS[(index + delta + TABS.length) % TABS.length]);
  }

  private nonProjectButton(): vscode.QuickInputButton {
    return this.includeNonProject
      ? { iconPath: new vscode.ThemeIcon('library'), tooltip: t('Including non-project items (click to exclude)') }
      : { iconPath: new vscode.ThemeIcon('folder'), tooltip: t('Project items only (click to include non-project items)') };
  }

  private findInFilesButton: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('search-view-icon'), tooltip: t('Open in Find Tool Window') };

  private refreshChrome(): void {
    if (!this.quickPick) {
      return;
    }
    if (this.quickPick instanceof SearchWindow) {
      this.quickPick.chrome = {
        tabs: TABS.map((id) => ({ id, label: t(TAB_LABELS[id]) })),
        tab: this.tab,
        includeNonProject: this.includeNonProject,
        find: this.tab === 'text',
        placeholder: t('Type to search'),
      };
      return;
    }
    this.quickPick.title = renderTabs(this.tab, this.includeNonProject);
    this.quickPick.buttons = this.tab === 'text' ? [this.nonProjectButton(), this.findInFilesButton] : [this.nonProjectButton()];
  }

  private onButton(button: vscode.QuickInputButton): void {
    if (button === this.findInFilesButton) {
      this.findInFiles();
      return;
    }
    this.setNonProject(!this.includeNonProject);
  }

  private findInFiles(): void {
    const query = this.quickPick?.value ?? '';
    void this.close().then(() => vscode.commands.executeCommand('workbench.action.findInFiles', { query, triggerSearch: true }));
  }

  private setNonProject(include: boolean): void {
    this.includeNonProject = include;
    this.autoIncluded = false;
    this.pages = 0;
    this.refreshChrome();
    this.scheduleUpdate(0);
  }

  /** New text: back to the first page, and to project items if they were only added for the previous text. */
  private resetPaging(): void {
    this.pages = 0;
    if (this.autoIncluded) {
      this.autoIncluded = false;
      this.includeNonProject = false;
      this.refreshChrome();
    }
  }

  private scheduleUpdate(delay?: number): void {
    clearTimeout(this.timer);
    const wait = delay ?? (this.tab === 'text' ? 250 : this.tab === 'files' || this.tab === 'actions' ? 30 : 120);
    this.timer = setTimeout(() => void this.update(), wait);
  }

  private async update(): Promise<void> {
    const quickPick = this.quickPick;
    if (!quickPick) {
      return;
    }
    this.cancellation?.cancel();
    const cancellation = new vscode.CancellationTokenSource();
    this.cancellation = cancellation;
    const generation = ++this.generation;
    const raw = quickPick.value;
    const query = parseQuery(raw);
    quickPick.busy = true;
    const origin: SearchItem[] = this.origin?.text === raw && this.tab === 'all' ? [{ label: t('Selected Code'), kind: vscode.QuickPickItemKind.Separator }, this.origin.item] : [];
    if (origin.length > 0 && quickPick.items.length === 0) {
      this.showItems(quickPick, origin.map((i) => ({ ...i, alwaysShow: true })));
    }
    const chosen = this.chosenItems(raw, query);
    // A slow provider (a language server): the results chosen before for this text come at once.
    const early =
      chosen.length > 0
        ? setTimeout(() => {
            if (generation === this.generation && this.quickPick) {
              this.showItems(quickPick, [...origin, ...chosen].map((i) => ({ ...i, alwaysShow: true })));
            }
          }, CHOSEN_FIRST_MS)
        : undefined;
    try {
      let items = await this.itemsFor(this.tab, raw, query, cancellation.token);
      if (generation !== this.generation) {
        return; // cancelled: no result does not mean that the project has none
      }
      // IntelliJ: nothing in the project, so look in libraries and build output too.
      if (!this.includeNonProject && this.tab !== 'actions' && raw.trim() !== '' && !hasResults(items)) {
        this.includeNonProject = true;
        this.autoIncluded = true;
        items = await this.itemsFor(this.tab, raw, query, cancellation.token);
        if (generation !== this.generation) {
          return;
        }
        if (!hasResults(items)) {
          this.includeNonProject = false;
          this.autoIncluded = false;
          items = await this.itemsFor(this.tab, raw, query, cancellation.token);
        }
      }
      if (generation !== this.generation || !this.quickPick) {
        return;
      }
      this.refreshChrome();
      // The project index finds Java classes and methods by itself; without it, say why they may be missing.
      const hint =
        raw.trim() !== '' && !this.projectIndex?.available && (this.tab === 'all' || this.tab === 'classes' || this.tab === 'symbols') ? await this.javaHint().catch(() => undefined) : undefined;
      if (generation !== this.generation || !this.quickPick) {
        return;
      }
      const hintItems: SearchItem[] = hint ? [{ label: hint.label, detail: hint.detail, run: () => void this.close().then(() => hint.run()) }] : [];
      this.showItems(quickPick, [...hintItems, ...origin, ...withChosen(chosen, items), ...this.indexingRow(raw), ...this.footer(raw)].map((i) => ({ ...i, alwaysShow: true })));
    } catch (error) {
      this.log.error(`Search Everywhere failed: ${String(error)}`);
    } finally {
      clearTimeout(early);
      if (generation === this.generation) {
        quickPick.busy = false;
      }
    }
  }

  /**
   * Replaces the rows; the active row stays the same result when it is still there (results updated
   * behind, "More"), else the first.
   */
  private showItems(quickPick: SearchPopup, items: SearchItem[]): void {
    const active = quickPick.activeItems[0];
    const activeIndex = active ? quickPick.items.indexOf(active) : -1;
    const wasFirst = activeIndex <= 0;
    quickPick.items = items;
    const same = active && (active.remember ? items.find((i) => i.remember?.key === active.remember!.key) : active.run ? items.find((i) => i.label === active.label) : undefined);
    if (!wasFirst && same) {
      quickPick.activeItems = [same];
    } else if (this.pages > 0 && activeIndex >= 0 && items[activeIndex]) {
      // After "More", stay where the user was instead of jumping back to the top.
      quickPick.activeItems = [items[activeIndex]];
    }
  }

  /** Results chosen before for this text (IntelliJ ranks them first), still matching it, for this tab. */
  private chosenItems(raw: string, query: ParsedQuery): SearchItem[] {
    if (!this.chosen || raw.trim() === '') {
      return [];
    }
    const wanted = (e: ChosenEntry): boolean => {
      switch (this.tab) {
        case 'all':
          return e.kind !== 'text';
        case 'files':
          return e.kind === 'file';
        case 'classes':
          return e.kind === 'symbol' && CLASS_KINDS.has(e.symbolKind ?? -1);
        case 'symbols':
          return e.kind === 'symbol';
        case 'actions':
          return e.kind === 'action';
        case 'text':
          return e.kind === 'text';
      }
    };
    const items: SearchItem[] = [];
    for (const entry of this.chosen.for(raw)) {
      const item = wanted(entry) ? this.chosenItem(entry, raw, query) : undefined;
      if (item) {
        items.push(item);
      }
      if (items.length >= (this.tab === 'all' ? LIMITS.chosenAll : LIMITS.chosenTab)) {
        break;
      }
    }
    return items;
  }

  private chosenItem(entry: ChosenEntry, raw: string, query: ParsedQuery): SearchItem | undefined {
    const uri = entry.uri ? vscode.Uri.parse(entry.uri) : undefined;
    // Remembered paths are checked before being offered: moved or deleted outside VS Code, not proposed.
    if (uri && !exists(uri)) {
      return undefined;
    }
    switch (entry.kind) {
      case 'file': {
        const file = uri && indexedFile(uri);
        return file && matchFile(query, file.name, searchedDir(file.relativeDir)) ? this.fileItem(file, query) : undefined;
      }
      case 'symbol':
        return uri && query.name && matchName(query.name, entry.label)
          ? this.symbolItem({ name: entry.label, kind: entry.symbolKind ?? vscode.SymbolKind.Variable, uri, position: new vscode.Position(entry.line ?? 0, entry.character ?? 0), description: entry.description ?? '' })
          : undefined;
      case 'action': {
        this.actions ??= collectActions();
        const action = this.actions.find((a) => a.label === entry.label);
        return action && bestWordMatch(raw.trim(), action.searchText) !== undefined ? this.actionItem(action) : undefined;
      }
      case 'text':
        return uri && entry.label.toLowerCase().includes(raw.trim().toLowerCase())
          ? this.textItem(uri, entry.label, entry.description ?? '', entry.line ?? 0, entry.character ?? 0, entry.length ?? 0)
          : undefined;
    }
  }

  /** IntelliJ's "results may be incomplete" while the index is built or checked against the disk. */
  private indexingRow(raw: string): SearchItem[] {
    if (!this.projectIndex?.available || this.projectIndex.complete || raw.trim() === '' || this.tab === 'actions' || this.tab === 'text') {
      return [];
    }
    return [{ label: `$(sync~spin) ${t('Indexing…')}`, description: t('Results may be incomplete until indexing is done'), run: () => undefined }];
  }

  /** Last row: include libraries and build output, when they are not already searched. */
  private footer(raw: string): SearchItem[] {
    if (this.includeNonProject || this.tab === 'actions' || raw.trim() === '') {
      return [];
    }
    return [{ label: `$(library) ${t('Include non-project items')}`, description: t('compiled classes, libraries, build output'), run: () => this.setNonProject(true) }];
  }

  /** "More" row loading one more page of results. */
  private moreItem(): SearchItem {
    return {
      label: `$(ellipsis) ${t('More')}`,
      run: () => {
        this.pages++;
        this.scheduleUpdate(0);
      },
    };
  }

  /** Keeps `limit` items, adding a "More" row when there were more. */
  private paged(items: SearchItem[], limit: number): SearchItem[] {
    return items.length > limit ? [...items.slice(0, limit), this.moreItem()] : items;
  }

  /** Results without UI, with the configured "include non-project items" default. */
  search(tab: TabId, raw: string): Promise<SearchItem[]> {
    this.symbolCache.clear();
    this.includeNonProject = getSetting('searchEverywhere.includeNonProjectItems');
    return this.itemsFor(tab, raw, parseQuery(raw), new vscode.CancellationTokenSource().token);
  }

  private async itemsFor(tab: TabId, raw: string, query: ParsedQuery, token: vscode.CancellationToken): Promise<SearchItem[]> {
    const limit = LIMITS.tab * (this.pages + 1);
    switch (tab) {
      case 'files':
        return this.paged(await this.fileItems(query, limit + 1), limit);
      case 'classes':
        return this.paged(await this.symbolItems(query, true, limit + 1), limit);
      case 'symbols':
        return this.paged(await this.symbolItems(query, false, limit + 1), limit);
      case 'actions':
        return this.actionItems(raw, LIMITS.tab);
      case 'text':
        return this.textItems(raw, token);
      case 'all':
        return this.allItems(raw, query, token);
    }
  }

  private async allItems(raw: string, query: ParsedQuery, token: vscode.CancellationToken): Promise<SearchItem[]> {
    if (raw.trim() === '') {
      return this.recentItems(query, 15);
    }
    // A piece of code: no file, class or symbol has such a name, and language servers are slow to say so.
    if (isCode(raw)) {
      const code = await this.textItems(raw, token, LIMITS.allText + this.pages * 10);
      if (code.length > 0) {
        return [{ label: t('Text'), kind: vscode.QuickPickItemKind.Separator }, ...code];
      }
    }
    // Each "More" adds 10 rows to every section, like IntelliJ's "... more" in the All tab.
    const limit = LIMITS.all + this.pages * 10;
    const [recent, classes, files, symbols] = await Promise.all([
      this.recentItems(query, limit),
      this.symbolItems(query, true, limit + 1),
      this.fileItems(query, 2 * limit + 4),
      this.symbolItems(query, false, limit + 1),
    ]);
    const recentUris = new Set(recent.map((r) => r.description + r.label));
    const shownClasses = classes.slice(0, limit);
    const recentSection: [string, SearchItem[]] = [t('Recent Files'), recent];
    // Recent files that only have the letters somewhere come after classes and files that have them as typed.
    const fileTier = (f: SearchItem) => tierOf(matchFile(query, f.label, searchedDir(f.description ?? '')), f.label);
    const classTier = (c: SearchItem) => tierOf(matchName(query.name, c.label), c.label);
    const recentFirst = recent.some((r) => fileTier(r) < 2) || !(classes.some((c) => classTier(c) < 2) || files.some((f) => fileTier(f) < 2));
    const sections: [string, SearchItem[]][] = [
      ...(recentFirst ? [recentSection] : []),
      [t('Classes'), this.paged(classes, limit)],
      [t('Files'), this.paged(files.filter((f) => !recentUris.has(f.description + f.label)), limit + 3)],
      ...(recentFirst ? [] : [recentSection]),
      [t('Symbols'), this.paged(symbols.filter((s) => !shownClasses.some((c) => c.label === s.label && c.description === s.description)), limit)],
      [t('Actions'), this.actionItems(raw, LIMITS.all)],
    ];
    const found = sections.flatMap(([label, items]) => (items.length === 0 ? [] : [{ label, kind: vscode.QuickPickItemKind.Separator }, ...items]));
    if (hasResults(found)) {
      return found;
    }
    // No file, class or symbol: look in the files' text, like the Find in Files view.
    const text = await this.textItems(raw, token, LIMITS.allText + this.pages * 10);
    return text.length === 0 ? found : [...found, { label: t('Text'), kind: vscode.QuickPickItemKind.Separator }, ...text];
  }

  private fileItem(file: IndexedFile, query: ParsedQuery): SearchItem {
    return {
      remember: { key: `file:${file.uri.toString()}`, kind: 'file', label: file.name, uri: file.uri.toString() },
      label: file.name,
      description: file.relativeDir,
      iconPath: fileIconPath(this.extensionUri, file.name),
      test: isTestFile(file.uri),
      buttons: [OPEN_TO_SIDE],
      open: (toSide) =>
        openLocation(file.uri, toSide, query.line !== undefined ? new vscode.Position(Math.max(0, query.line - 1), Math.max(0, (query.column ?? 1) - 1)) : undefined),
    };
  }

  private async fileItems(query: ParsedQuery, limit: number): Promise<SearchItem[]> {
    if (query.name === '' && !query.path) {
      return [];
    }
    const hits = this.includeNonProject ? undefined : await this.projectIndex?.files(query, limit);
    if (hits) {
      const indexed = hits.map((h) => ({ uri: vscode.Uri.file(h.path), name: h.name, relativeDir: h.relativeDir }));
      // Saved index not yet checked against the disk: files deleted meanwhile are left out.
      const present = this.projectIndex!.complete ? indexed : indexed.filter((f) => exists(f.uri));
      return present.map((f) => this.fileItem(f, query));
    }
    const files = await this.fileIndex.files(this.includeNonProject);
    const ranked = rank(files, (f) => matchFile(query, f.name, searchedDir(f.relativeDir))?.score, (f) => f.relativeDir + f.name, limit);
    // The list saved by the previous session answers while it is rebuilt: its files are checked.
    const checked = this.fileIndex.isFresh(this.includeNonProject) ? ranked : ranked.filter((f) => exists(f.uri));
    return checked.map((f) => this.fileItem(f, query));
  }

  private async recentItems(query: ParsedQuery, limit: number): Promise<SearchItem[]> {
    const current = this.quickPick ? this.current : vscode.window.activeTextEditor?.document.uri.toString();
    const recent = this.history
      .files()
      .filter((f) => f.uri !== current)
      .map((f) => vscode.Uri.parse(f.uri))
      .map((uri) => {
        const relative = vscode.workspace.asRelativePath(uri, (vscode.workspace.workspaceFolders?.length ?? 0) > 1);
        const slash = relative.lastIndexOf('/');
        return { uri, name: relative.slice(slash + 1), relativeDir: slash >= 0 ? relative.slice(0, slash) : '' };
      });
    // The names that match best first; the last opened first among them (the sort is stable).
    const matching =
      query.name === '' && !query.path
        ? recent
        : recent
            .flatMap((file) => {
              const match = matchFile(query, file.name, searchedDir(file.relativeDir));
              return match ? [{ file, tier: matchTier(match, file.name) }] : [];
            })
            .sort((a, b) => a.tier - b.tier)
            .map((m) => m.file);
    return matching.slice(0, limit).map((f) => this.fileItem(f, query));
  }

  private async symbolItems(query: ParsedQuery, classesOnly: boolean, limit: number): Promise<SearchItem[]> {
    if (query.name.length === 0) {
      return [];
    }
    const index = this.projectIndex;
    const [indexed, provided] = await Promise.all([index?.symbols(query.name, classesOnly, limit), this.workspaceSymbols(query.name, index?.available === true)]);
    const multiRoot = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
    // Like IntelliJ, the Symbols tab includes classes too; only the Classes tab filters by kind.
    let fromProviders = provided.filter((s) => (!classesOnly || CLASS_KINDS.has(s.kind)) && (this.includeNonProject || isProjectFile(s.location.uri)));
    if (indexed) {
      // The index has the declarations of its files; language servers add the rest (libraries, other languages).
      const covered = await index!.covered(fromProviders.map((s) => s.location.uri));
      fromProviders = fromProviders.filter((s) => s.location.uri.scheme !== 'file' || !covered.has(s.location.uri.fsPath));
    }
    const candidates = [
      ...(indexed ?? [])
        .map((h) => ({ ...h, uri: vscode.Uri.file(h.path) }))
        .filter((h) => index!.complete || exists(h.uri))
        .map((h) => ({ name: h.name, kind: h.kind as vscode.SymbolKind, uri: h.uri, position: new vscode.Position(h.line, h.character), description: [h.container, h.relativePath].filter(Boolean).join(' — ') })),
      ...fromProviders.map((s) => ({
        name: s.name,
        kind: s.kind,
        uri: s.location.uri,
        position: s.location.range.start,
        description: [s.containerName, vscode.workspace.asRelativePath(s.location.uri, multiRoot)].filter(Boolean).join(' — '),
      })),
    ];
    return rank(candidates, (s) => matchName(query.name, s.name)?.score, (s) => s.name, limit).map((s) => this.symbolItem(s));
  }

  private symbolItem(s: { name: string; kind: vscode.SymbolKind; uri: vscode.Uri; position: vscode.Position; description: string }): SearchItem {
    return {
      // Same symbol after edits move it: its name, container and file, not its line.
      remember: {
        key: `symbol:${s.uri.toString()}|${s.description}|${s.name}`,
        kind: 'symbol',
        label: s.name,
        description: s.description,
        uri: s.uri.toString(),
        line: s.position.line,
        character: s.position.character,
        symbolKind: s.kind,
      },
      label: s.name,
      description: s.description,
      iconPath: symbolIconPath(this.extensionUri, s.kind),
      test: isTestFile(s.uri),
      buttons: [OPEN_TO_SIDE],
      open: (toSide) => openLocation(s.uri, toSide, s.position),
    };
  }

  /**
   * Language servers filter workspace symbols themselves and do not understand IntelliJ
   * abbreviations (`USvc`). Ask for the full query and for its first letter, then let our matcher
   * filter and rank. Results are cached for the lifetime of the popup.
   */
  private async workspaceSymbols(name: string, bounded = false): Promise<vscode.SymbolInformation[]> {
    const queries = [...new Set([name, name[0].toLowerCase()])];
    const results = await Promise.all(queries.map((q) => (bounded ? this.boundedProviderSymbols(q) : this.providerSymbols(q))));
    const seen = new Set<string>();
    return results.flat().filter((s) => {
      const key = `${s.name}|${s.location.uri.toString()}|${s.location.range.start.line}|${s.location.range.start.character}`;
      return !seen.has(key) && (seen.add(key), true);
    });
  }

  private async providerSymbols(query: string): Promise<vscode.SymbolInformation[]> {
    const cached = this.symbolCache.get(query);
    if (cached) {
      // Most recently used last: the first ones are dropped when the cache is full.
      this.symbolCache.delete(query);
      this.symbolCache.set(query, cached);
      if ((cached.epoch !== this.symbolEpoch || Date.now() - cached.at > SYMBOL_CACHE.refreshMs) && !cached.refreshing) {
        cached.refreshing = this.askSymbols(query).then(
          (symbols) => {
            cached.refreshing = undefined;
            if (symbols.length > 0 && !sameSymbols(cached.symbols, symbols)) {
              this.refreshResults();
            }
          },
          () => (cached.refreshing = undefined),
        );
      }
      return cached.symbols;
    }
    return this.askSymbols(query);
  }

  /** {@link providerSymbols}, or nothing when the answer is slow: it is shown when it comes. */
  private boundedProviderSymbols(query: string): Promise<vscode.SymbolInformation[]> {
    const answer = this.providerSymbols(query);
    let late = false;
    const timeout = new Promise<vscode.SymbolInformation[]>((resolve) =>
      setTimeout(() => {
        late = true;
        resolve([]);
      }, PROVIDER_WAIT_MS),
    );
    void answer.then(
      (symbols) => late && symbols.length > 0 && this.refreshResults(),
      () => undefined,
    );
    return Promise.race([answer.catch(() => []), timeout]);
  }

  /** Asks the language servers (one request per query at a time) and keeps non-empty answers. */
  private askSymbols(query: string): Promise<vscode.SymbolInformation[]> {
    let pending = this.pendingSymbols.get(query);
    if (!pending) {
      const epoch = this.symbolEpoch;
      pending = Promise.resolve(vscode.commands.executeCommand<vscode.SymbolInformation[] | undefined>('vscode.executeWorkspaceSymbolProvider', query))
        .then((symbols) => symbols ?? [])
        .finally(() => this.pendingSymbols.delete(query));
      this.pendingSymbols.set(query, pending);
      void pending.then(
        (symbols) => {
          // Empty results are often "server still loading": not kept.
          if (symbols.length > 0) {
            this.symbolCache.delete(query);
            this.symbolCache.set(query, { symbols, at: Date.now(), epoch });
            this.trimSymbolCache();
          }
        },
        () => undefined,
      );
    }
    return pending;
  }

  private trimSymbolCache(): void {
    let total = 0;
    for (const entry of this.symbolCache.values()) {
      total += entry.symbols.length;
    }
    for (const [query, entry] of this.symbolCache) {
      if (total <= SYMBOL_CACHE.maxSymbols && this.symbolCache.size <= SYMBOL_CACHE.maxQueries) {
        break;
      }
      this.symbolCache.delete(query);
      total -= entry.symbols.length;
    }
  }

  private actionItems(raw: string, limit: number): SearchItem[] {
    this.actions ??= collectActions();
    const query = raw.trim();
    const ranked =
      query === ''
        ? this.actions.slice(0, limit)
        : rank(this.actions, (a) => bestWordMatch(query, a.searchText), (a) => a.label, limit);
    const items: SearchItem[] = ranked.map((a) => this.actionItem(a));
    if (this.tab === 'actions') {
      items.push({ label: t('All Commands…'), description: t('VS Code Command Palette'), open: () => vscode.commands.executeCommand('workbench.action.quickOpen', `>${query}`) });
    }
    return items;
  }

  private actionItem(a: ActionEntry): SearchItem {
    return { remember: { key: `action:${a.label}`, kind: 'action', label: a.label }, label: a.label, description: a.description, open: () => a.run() };
  }

  private textItem(uri: vscode.Uri, text: string, description: string, line: number, character: number, length: number): SearchItem {
    const name = uri.path.slice(uri.path.lastIndexOf('/') + 1);
    return {
      remember: { key: `text:${uri.toString()}:${line}`, kind: 'text', label: text, description, uri: uri.toString(), line, character, length },
      label: text,
      description,
      iconPath: fileIconPath(this.extensionUri, name),
      test: isTestFile(uri),
      buttons: [OPEN_TO_SIDE],
      open: (toSide) => openLocation(uri, toSide, new vscode.Position(line, character), length),
    };
  }

  private async textItems(raw: string, token: vscode.CancellationToken, limit = LIMITS.text * (this.pages + 1)): Promise<SearchItem[]> {
    if (raw.trim().length < 2) {
      return [];
    }
    const folders = vscode.workspace.workspaceFolders?.map((f) => f.uri) ?? [];
    const matches = await searchText({
      query: raw,
      folders,
      excludeGlobs: excludedGlobs(this.includeNonProject),
      includeIgnored: this.includeNonProject,
      maxResults: limit + 1,
      token,
    });
    if (matches === undefined) {
      return [{ label: t('Text search is not available in this VS Code build'), description: t('Open in Find Tool Window'), open: () => vscode.commands.executeCommand('workbench.action.findInFiles', { query: raw, triggerSearch: true }) }];
    }
    const multiRoot = folders.length > 1;
    const items = matches.map((m) => this.textItem(m.uri, m.text.trim().slice(0, 150), `${vscode.workspace.asRelativePath(m.uri, multiRoot)}:${m.line + 1}`, m.line, m.character, m.length));
    return this.paged(items, limit);
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
    this.quickPick?.dispose();
    this.cancellation?.dispose();
    clearTimeout(this.timer);
  }
}

/**
 * The results chosen before first (the fresh row when the provider returned it again, with its current
 * line), then the others without them; sections left empty disappear.
 */
export function withChosen(chosen: readonly SearchItem[], items: readonly SearchItem[]): SearchItem[] {
  if (chosen.length === 0) {
    return [...items];
  }
  // A symbol is the same result when its key matches, or its name and file (the key's container
  // text differs between the project index and language servers).
  const symbolId = (r: Omit<ChosenEntry, 'queries'>) => (r.kind === 'symbol' ? `${r.uri}|${r.label}` : undefined);
  const fresh = new Map<string, SearchItem>();
  for (const item of items) {
    if (item.remember) {
      fresh.set(item.remember.key, item);
      const id = symbolId(item.remember);
      if (id && !fresh.has(id)) {
        fresh.set(id, item);
      }
    }
  }
  const pick = (c: SearchItem) => fresh.get(c.remember!.key) ?? fresh.get(symbolId(c.remember!) ?? '') ?? c;
  const picked = chosen.map(pick);
  const shown = new Set(picked);
  const keys = new Set(chosen.map((c) => c.remember!.key));
  const rest = items.filter((i) => !shown.has(i) && (!i.remember || !keys.has(i.remember.key)));
  const kept = rest.filter((item, i) => {
    if (item.kind !== vscode.QuickPickItemKind.Separator) {
      return true;
    }
    const next = rest[i + 1];
    return next !== undefined && next.kind !== vscode.QuickPickItemKind.Separator;
  });
  return [...picked, ...kept];
}

function sameSymbols(a: readonly vscode.SymbolInformation[], b: readonly vscode.SymbolInformation[]): boolean {
  const key = (s: vscode.SymbolInformation) => `${s.name}|${s.location.uri.toString()}|${s.location.range.start.line}|${s.location.range.start.character}`;
  return a.length === b.length && a.every((s, i) => key(s) === key(b[i]));
}

function tierOf(match: Match | undefined, name: string): number {
  return match ? matchTier(match, name) : 2;
}

/** Whether a local file is still there (other schemes are trusted). */
function exists(uri: vscode.Uri): boolean {
  return uri.scheme !== 'file' || existsSync(uri.fsPath);
}

/** Within the project only: a project that is itself in a `test` folder is not all test code. */
function isTestFile(uri: vscode.Uri): boolean {
  return isTestPath(`/${vscode.workspace.asRelativePath(uri, false)}`);
}

/** A file outside the index (chosen before), with its name and directory as the index has them. */
function indexedFile(uri: vscode.Uri): IndexedFile {
  const multiRoot = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
  const relative = vscode.workspace.asRelativePath(uri, multiRoot).replace(/\\/g, '/');
  const slash = relative.lastIndexOf('/');
  return { uri, name: relative.slice(slash + 1), relativeDir: slash >= 0 ? relative.slice(0, slash) : '' };
}

/** Whether the items contain search results (not only actions, "More" or the popup's own rows). */
function hasResults(items: readonly SearchItem[]): boolean {
  let section = '';
  return items.some((item) => {
    if (item.kind === vscode.QuickPickItemKind.Separator) {
      section = item.label;
      return false;
    }
    return !item.run && section !== t('Actions') && !!item.open && item.label !== t('Text search is not available in this VS Code build');
  });
}

/** Matches a multi-word action query ("reformat code") against an action's words. */
function bestWordMatch(query: string, text: string): number | undefined {
  let total = 0;
  for (const word of query.split(/\s+/)) {
    const match = matchName(word, text) ?? matchName(word.toLowerCase(), text.toLowerCase());
    if (!match) {
      return undefined;
    }
    total += match.score;
  }
  return total;
}

function isProjectFile(uri: vscode.Uri): boolean {
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  if (!folder) {
    return false;
  }
  const relative = uri.path.slice(folder.uri.path.length);
  return !/\/(node_modules|dist|target|build|out|\.angular)\//.test(relative);
}

/**
 * Directory matched against queries: in a single-folder workspace, prefixed with the folder name
 * (multi-root paths already start with it), so `bridge application.properties` works when Bridge
 * is the opened folder.
 */
function searchedDir(relativeDir: string): string {
  const folders = vscode.workspace.workspaceFolders ?? [];
  return folders.length === 1 ? [folders[0].name, relativeDir].filter(Boolean).join('/') : relativeDir;
}
