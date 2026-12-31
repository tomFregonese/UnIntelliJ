import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { confirm } from '../dialog/confirm';
import type { ModalWindows } from '../window/modalWindows';
import { language, t } from '../i18n/i18n';
import { Connections, QueryResult } from './connections';
import { COLOR_VALUES, DataSource, targetName } from './dataSourceLogic';
import type { FromResultsWebview, ResultTab, RowChange, ToResultsWebview } from './resultsProtocol';
import { quoteIdent, Statement, toCsv } from './sqlLogic';
import { dialectOf } from './dialect';
import { changeStatements, ColumnRow, TableInfo, tableInfo } from './tableEdit';

/** Rows shown in a grid (IntelliJ also fetches the first 500 rows). */
export const MAX_ROWS = 500;

interface TabState {
  tab: ResultTab;
  source: DataSource;
  schema?: string;
  /** For table data tabs. */
  table?: { schema: string; name: string };
  /** Table data opened in the editor area (IntelliJ's table editor), instead of a results tab. */
  panel?: vscode.WebviewPanel;
  /** Table editor: columns and how rows are identified. */
  info?: TableInfo;
  /** Table editor without primary key: row id of each shown row (Dialect.rowId). */
  rowIds: string[][];
  /** Tab of a file or of a run configuration (see runScript). */
  script?: { key: string; sets: ResultSet[]; stop(): void; rerun(): void };
}

/** Values shown are the database's own text of each, never read as JavaScript values: a date would change with the time zone. */
type TextRows = (string | null)[][];

/** The output of a script, or the rows of one of its queries. */
interface ResultSet {
  title: string;
  columns: string[];
  rows: TextRows;
  rowCount: number | null;
  truncated: boolean;
  command: string;
  durationMs: number;
}

/** What runs the statements of a script. */
export interface ScriptSession {
  /** With every value as the database's text. */
  query(sql: string): Promise<Omit<QueryResult, 'durationMs'>>;
  cancel(): Promise<void>;
  close(): Promise<void>;
}

export interface ScriptRun {
  /** Running the same file or configuration again takes the place of its previous tab. */
  key: string;
  title: string;
  /** File name shown with an error. */
  file: string;
  /** Whole text of the file, where `statements` have their offsets. */
  text: string;
  statements: readonly Statement[];
  source: DataSource;
  open(): Promise<ScriptSession>;
  rerun(): void;
  token?: vscode.CancellationToken;
}

export interface ScriptFailure {
  /** Missing when the connection failed. */
  statement?: Statement;
  error: unknown;
}

/** Bottom panel with one tab per executed file or run configuration, like IntelliJ's Services › Database results; table data opens as editor tabs. */
export class ResultsView implements vscode.WebviewViewProvider, vscode.Disposable {
  static readonly viewId = 'unintellij.dbResults';
  private view: vscode.WebviewView | undefined;
  private readonly tabs: TabState[] = [];
  private active: string | undefined;
  private counter = 0;
  /** Open table editors by source, database, schema and table. */
  private readonly tables = new Map<string, TabState>();
  private readonly disposables: vscode.Disposable[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly connections: Connections,
    private readonly windows: ModalWindows,
  ) {
    this.disposables.push(
      vscode.window.registerWebviewViewProvider(ResultsView.viewId, this, { webviewOptions: { retainContextWhenHidden: true } }),
      connections.onNotice(({ sourceId, message }) => {
        const all = [...this.tabs, ...this.tables.values()];
        const tab = [...all].reverse().find((s) => s.source.id === sourceId && s.tab.running) ?? [...all].reverse().find((s) => s.source.id === sourceId);
        if (tab) {
          tab.tab.notices.push(message);
          this.post(tab);
        }
      }),
    );
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, localResourceRoots: this.roots() };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage((m: FromResultsWebview) => void this.onMessage(m));
    view.onDidDispose(() => (this.view = undefined));
  }

  private roots(): vscode.Uri[] {
    return ['dist', 'media', 'icons'].map((d) => vscode.Uri.joinPath(this.extensionUri, d));
  }

  /** Sends the model to the webview showing `state` (its table editor, or the results panel). */
  private post(state?: TabState): void {
    if (state?.panel) {
      void state.panel.webview.postMessage({ type: 'model', model: { tabs: [state.tab], active: state.tab.id, single: true } } satisfies ToResultsWebview);
      return;
    }
    void this.view?.webview.postMessage({ type: 'model', model: { tabs: this.tabs.map((s) => s.tab), active: this.active } } satisfies ToResultsWebview);
  }

  private async reveal(): Promise<void> {
    await vscode.commands.executeCommand(`${ResultsView.viewId}.focus`, { preserveFocus: true });
  }

  /**
   * IntelliJ's table editor (double-click on a table): an editor tab in the middle of the window,
   * first page, filter and sort server side. Opening the same table again shows its tab.
   */
  async openTable(source: DataSource, schema: string, name: string, icon?: vscode.Uri | { light: vscode.Uri; dark: vscode.Uri }): Promise<void> {
    const key = `${source.id}/${source.database}/${schema}.${name}`;
    const open = this.tables.get(key);
    if (open?.panel) {
      open.panel.reveal();
      return;
    }
    const panel = vscode.window.createWebviewPanel('unintellij.tableData', name, vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: this.roots() });
    panel.iconPath = icon;
    const state = this.createState(source, '', schema, name);
    state.panel = panel;
    state.table = { schema, name };
    state.tab.table = { where: '', orderBy: '', page: 0, pageSize: MAX_ROWS };
    try {
      await this.loadColumns(state);
    } catch (error) {
      state.tab.edit = undefined;
      state.tab.notices.push(t('Editing is off: the columns of {0} could not be read ({1}).', name, error instanceof Error ? error.message : String(error)));
    }
    state.tab.sql = this.tableSql(state);
    this.tables.set(key, state);
    panel.webview.html = this.html(panel.webview);
    panel.webview.onDidReceiveMessage((m: FromResultsWebview) => void this.onMessage(m, state));
    panel.onDidDispose(() => this.tables.delete(key));
    await this.execute(state).catch(() => undefined);
  }

  /** Column types, keys and editability of a table editor (IntelliJ reads them from its introspection). */
  private async loadColumns(state: TabState): Promise<void> {
    const result = await this.connections.query(state.source, dialectOf(state.source).editColumnsSql, undefined, [state.table!.schema, state.table!.name]);
    const rows = result.rows.map((r) => Object.fromEntries(result.columns.map((c, i) => [c, r[i]])) as unknown as ColumnRow);
    const info = tableInfo(rows);
    state.info = info;
    const reason = state.source.readOnly ? t('The data source is read-only.') : info.readOnlyReason === 'view' ? t('Views cannot be edited.') : undefined;
    state.tab.edit = { columns: info.columns, readOnlyReason: reason, version: 0, submitting: false };
  }

  private tableSql(state: TabState): string {
    const table = state.tab.table!;
    const name = `${quoteIdent(state.table!.schema)}.${quoteIdent(state.table!.name)}`;
    // Tables without a primary key: rows are found again by their row id (physical address).
    const rowId = state.info?.identity === 'rowId' && !state.tab.edit?.readOnlyReason ? rowIdSelection(state.source) : '';
    return `SELECT ${rowId}* FROM ${name}${table.where.trim() ? ` WHERE ${table.where}` : ''}${table.orderBy.trim() ? ` ORDER BY ${table.orderBy}` : ''} LIMIT ${table.pageSize + 1} OFFSET ${table.page * table.pageSize}`;
  }

  private newTab(source: DataSource, sql: string, schema: string | undefined, title: string): TabState {
    const state = this.createState(source, sql, schema, title);
    this.tabs.push(state);
    // IntelliJ keeps a bounded number of result tabs.
    while (this.tabs.length > 20) {
      this.tabs.shift();
    }
    this.active = state.tab.id;
    return state;
  }

  private createState(source: DataSource, sql: string, schema: string | undefined, title: string): TabState {
    const id = `r${++this.counter}`;
    return {
      source,
      schema,
      rowIds: [],
      tab: {
        id,
        title,
        source: targetName(source),
        color: source.color !== 'none' ? COLOR_VALUES[source.color] : undefined,
        sql,
        columns: [],
        rows: [],
        rowCount: null,
        truncated: false,
        command: '',
        durationMs: 0,
        notices: [],
        running: true,
      },
    };
  }

  private async execute(state: TabState): Promise<QueryResult> {
    const tab = state.tab;
    tab.running = true;
    tab.error = undefined;
    this.post(state);
    if (!state.panel) {
      void this.reveal();
    }
    try {
      const result = await this.connections.query(state.source, tab.sql, state.schema, undefined, true);
      const limit = tab.table ? tab.table.pageSize : MAX_ROWS;
      const withRowId = Boolean(state.table) && tab.sql.startsWith(`SELECT ${rowIdSelection(state.source)}`);
      const hidden = withRowId ? dialectOf(state.source).rowId.length : 0;
      const rows = result.rows.slice(0, limit) as TextRows;
      state.rowIds = withRowId ? rows.map((r) => r.slice(0, hidden).map(String)) : [];
      tab.columns = result.columns.slice(hidden);
      tab.rows = withRowId ? rows.map((r) => r.slice(hidden)) : rows;
      if (tab.edit) {
        tab.edit = { ...tab.edit, version: tab.edit.version + 1, submitError: undefined };
      }
      tab.truncated = result.rows.length > limit;
      tab.rowCount = result.rowCount;
      tab.command = result.command;
      tab.durationMs = result.durationMs;
      return result;
    } catch (error) {
      tab.error = error instanceof Error ? error.message : String(error);
      throw error;
    } finally {
      tab.running = false;
      this.post(state);
    }
  }

  /**
   * Runs statements one after the other in a single tab: the log of what ran, and the rows of each
   * query that returned some. Stops at the first error, which it returns.
   */
  async runScript(script: ScriptRun): Promise<ScriptFailure | undefined> {
    const { statements } = script;
    for (let i = this.tabs.length - 1; i >= 0; i--) {
      if (this.tabs[i].script?.key === script.key && !this.tabs[i].tab.running) {
        this.tabs.splice(i, 1);
      }
    }
    const state = this.newTab(script.source, statements.length === 1 ? statements[0].text : script.file, undefined, script.title);
    const tab = state.tab;
    const stop = new vscode.CancellationTokenSource();
    script.token?.onCancellationRequested(() => stop.cancel());
    const output: ResultSet = { title: t('Output'), columns: [], rows: [], rowCount: null, truncated: false, command: '', durationMs: 0 };
    const sets = [output];
    state.script = { key: script.key, sets, stop: () => stop.cancel(), rerun: script.rerun };
    this.post(state);
    void this.reveal();
    const started = Date.now();
    // A long script has thousands of statements: its log is shown as it goes, not redrawn for each.
    let logged = 0;
    const refresh = setInterval(() => {
      if (tab.notices.length !== logged) {
        logged = tab.notices.length;
        this.post(state);
      }
    }, 200);
    let session: ScriptSession | undefined;
    let current: Statement | undefined;
    let failure: ScriptFailure | undefined;
    let done = 0;
    try {
      const running = await script.open();
      session = running;
      stop.token.onCancellationRequested(() => void running.cancel().catch(() => undefined));
      for (const statement of statements) {
        if (stop.token.isCancellationRequested) {
          break;
        }
        current = statement;
        if (statements.length > 1) {
          tab.notices.push(`> ${firstLine(statement.text)}`);
        }
        const before = Date.now();
        const { columns, rows, rowCount, command } = await session.query(statement.text);
        const durationMs = Date.now() - before;
        const set: ResultSet = { title: firstLine(statement.text), columns, rows: rows.slice(0, MAX_ROWS) as TextRows, rowCount, truncated: rows.length > MAX_ROWS, command, durationMs };
        done++;
        if (statements.length === 1) {
          sets[0] = set;
          break;
        }
        const time = t('{0} ms', durationMs);
        if (columns.length > 0) {
          sets.push(set);
          tab.notices.push(t('{0} retrieved in {1}', t('{0} rows', rows.length), time));
        } else {
          tab.notices.push(rowCount !== null ? t('{0}: {1} rows affected in {2}', command || 'OK', rowCount, time) : t('{0} in {1}', command || 'OK', time));
        }
      }
    } catch (error) {
      if (!stop.token.isCancellationRequested) {
        failure = { statement: current, error };
        const message = error instanceof Error ? error.message : String(error);
        const position = Number((error as { position?: string }).position);
        const offset = current ? current.start + (position > 0 ? position - 1 : 0) : 0;
        tab.error = current ? `${message}\n${t('{0}, line {1}', script.file, script.text.slice(0, offset).split('\n').length)}` : message;
      }
    }
    clearInterval(refresh);
    if (stop.token.isCancellationRequested && done < statements.length) {
      tab.error = t('Stopped.');
    }
    if (statements.length > 1) {
      if (done < statements.length) {
        tab.notices.push(t('{0} of {1} statements executed.', done, statements.length));
      }
      output.command = t('{0} statements', done);
      output.durationMs = Date.now() - started;
    }
    tab.running = false;
    this.showSet(state, tab.error ? 0 : sets.length - 1);
    stop.dispose();
    await session?.close().catch(() => undefined);
    return failure;
  }

  /** Shows the output (0) or one of the results of a script's tab. */
  private showSet(state: TabState, index: number): void {
    const sets = state.script?.sets ?? [];
    const set = sets[index];
    if (!set) {
      return;
    }
    Object.assign(state.tab, {
      columns: set.columns,
      rows: set.rows,
      rowCount: set.rowCount,
      truncated: set.truncated,
      command: set.command,
      durationMs: set.durationMs,
      results: sets.length > 1 ? { titles: sets.map((s) => s.title), shown: index } : undefined,
    } satisfies Partial<ResultTab>);
    this.post(state);
  }

  private find(id: string): TabState | undefined {
    return this.tabs.find((s) => s.tab.id === id);
  }

  private async onMessage(message: FromResultsWebview, panelState?: TabState): Promise<void> {
    const state = panelState ?? ('id' in message ? this.find(message.id) : undefined);
    switch (message.type) {
      case 'ready':
        this.post(panelState);
        break;
      case 'select':
        this.active = message.id;
        break;
      case 'result':
        if (state) {
          this.showSet(state, message.index);
        }
        break;
      case 'close': {
        if (panelState) {
          panelState.panel?.dispose();
          break;
        }
        const index = this.tabs.findIndex((s) => s.tab.id === message.id);
        if (index >= 0) {
          this.tabs.splice(index, 1);
          this.active = this.tabs[Math.min(index, this.tabs.length - 1)]?.tab.id;
          this.post();
        }
        break;
      }
      case 'exportCsv': {
        if (!state) {
          return;
        }
        const target = await vscode.window.showSaveDialog({ filters: { CSV: ['csv'] }, defaultUri: vscode.Uri.file(`${state.tab.title.replace(/[^\w.-]+/g, '_') || 'result'}.csv`) });
        if (target) {
          await vscode.workspace.fs.writeFile(target, Buffer.from(toCsv(state.tab.columns, state.tab.rows), 'utf8'));
          vscode.window.setStatusBarMessage(t('{0} rows exported to {1}', state.tab.rows.length, vscode.workspace.asRelativePath(target)), 3000);
        }
        break;
      }
      case 'copy':
        if (state) {
          // Tab-separated, pasteable in a spreadsheet like IntelliJ's "Copy" of a selection.
          await vscode.env.clipboard.writeText([state.tab.columns.join('\t'), ...state.tab.rows.map((r) => r.map((v) => v ?? 'null').join('\t'))].join('\n'));
          vscode.window.setStatusBarMessage(t('{0} rows copied', state.tab.rows.length), 2000);
        }
        break;
      case 'copyText':
        await vscode.env.clipboard.writeText(message.text);
        break;
      case 'rerun':
        if (state?.script) {
          state.script.rerun();
        } else if (state && (await this.discardPending(message.pending))) {
          await this.execute(state).catch(() => undefined);
        }
        break;
      case 'cancel':
        if (state?.script) {
          state.script.stop();
        } else if (state) {
          await this.connections.cancel(state.source);
        }
        break;
      case 'table':
        if (state?.tab.table && !(await this.discardPending(message.pending))) {
          this.post(state); // Puts the filters and page back.
        } else if (state?.tab.table) {
          state.tab.table = { ...state.tab.table, where: message.where, orderBy: message.orderBy, page: Math.max(0, message.page) };
          state.tab.sql = this.tableSql(state);
          await this.execute(state).catch(() => undefined);
        }
        break;
      case 'submit':
        if (state) {
          await this.submit(state, message.changes);
        }
        break;
    }
  }

  /** Reloading drops pending changes: asks first, like IntelliJ. */
  private async discardPending(pending = 0): Promise<boolean> {
    if (pending === 0) {
      return true;
    }
    return confirm(this.windows, { title: t('Discard'), question: t('Discard {0} pending changes?', pending), detail: t('They have not been submitted.'), button: t('Discard'), irreversible: true });
  }

  /** Writes the table editor's pending changes in one transaction, then reloads the page. */
  private async submit(state: TabState, changes: readonly RowChange[]): Promise<void> {
    const edit = state.tab.edit;
    if (!edit || !state.info || !state.table || edit.readOnlyReason) {
      return;
    }
    state.tab.edit = { ...edit, submitting: true, submitError: undefined };
    this.post(state);
    try {
      const statements = changeStatements(state.table.schema, state.table.name, state.info, state.tab.rows, state.rowIds, changes, dialectOf(state.source));
      const changed = await this.connections.transaction(state.source, statements);
      vscode.window.setStatusBarMessage(t('{0} rows changed in {1}', changed, state.table.name), 4000);
      state.tab.edit = { ...state.tab.edit!, submitting: false };
      await this.execute(state).catch(() => undefined);
    } catch (error) {
      state.tab.edit = { ...state.tab.edit!, submitting: false, submitError: error instanceof Error ? error.message : String(error) };
      this.post(state);
    }
  }

  private html(webview: vscode.Webview): string {
    const nonce = randomBytes(16).toString('base64');
    const uri = (...segments: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, ...segments));
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; font-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${uri('media', 'product-icons.css')}">
<link rel="stylesheet" href="${uri('media', 'results.css')}">
</head>
<body data-lang="${language()}">
<div id="app"></div>
<script nonce="${nonce}" src="${uri('dist', 'webview', 'results.js')}"></script>
</body>
</html>`;
  }

  dispose(): void {
    [...this.tables.values()].forEach((s) => s.panel?.dispose());
    this.disposables.forEach((d) => d.dispose());
  }
}

/** The row id's columns, at the start of a table editor's SELECT. */
function rowIdSelection(source: DataSource): string {
  return dialectOf(source).rowId.map(({ column }) => `${column}, `).join('');
}

function firstLine(sql: string): string {
  const line = sql.replace(/--[^\n]*\n/g, '').trim().split('\n')[0];
  return line.length > 40 ? `${line.slice(0, 40)}…` : line;
}
