import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { language, t } from '../i18n/i18n';
import { Connections, DataSourceStore } from './connections';
import { DataSource, describeSource, inDatabase, shownDatabases, visibleSchemas } from './dataSourceLogic';
import { DragItem, FromDatabaseView, ToDatabaseView, TreeRow } from './databaseProtocol';
import { dialectOf } from './dialect';
import { folderContent, folderOf, FolderPath, formatFolder, moveFolder, moveSources, sourcesUnder } from './folderLogic';
import { rememberSideView } from '../appearance/sideView';

type Folder = 'tables' | 'views' | 'functions' | 'sequences' | 'keys' | 'indexes' | 'partitions';

/** Nodes under a database carry the source moved to that database (`inDatabase`). */
export type DbNode =
  /** A data source folder (IntelliJ's data source group); `path` from the top. */
  | { kind: 'group'; path: FolderPath }
  | { kind: 'source'; source: DataSource }
  | { kind: 'database'; source: DataSource }
  | { kind: 'schema'; source: DataSource; schema: string }
  | { kind: 'folder'; source: DataSource; schema: string; folder: Folder; table?: string }
  /** `bounds`: the values a partition holds. */
  | { kind: 'table'; source: DataSource; schema: string; name: string; view: boolean; partitioned?: boolean; bounds?: string }
  | { kind: 'leaf'; source: DataSource; label: string; description?: string; icon: string; tooltip?: string; schema?: string; name?: string }
  | { kind: 'error'; message: string };

const FOLDER_LABELS: Record<Folder, string> = { tables: 'tables', views: 'views', functions: 'routines', sequences: 'sequences', keys: 'keys', indexes: 'indexes', partitions: 'partitions' };

/** Stable identity of a node: also its tree item id (columns and routines: under their parent's). */
function ownKey(node: DbNode, parentKey: string): string {
  switch (node.kind) {
    case 'group':
      return `group:${JSON.stringify(node.path)}`;
    case 'source':
      return `source:${node.source.id}`;
    case 'database':
      return `database:${node.source.id}:${node.source.database}`;
    case 'schema':
      return `schema:${node.source.id}:${node.source.database}:${node.schema}`;
    case 'folder':
      return `folder:${node.source.id}:${node.source.database}:${node.schema}:${node.table ?? ''}:${node.folder}`;
    case 'table':
      return `table:${node.source.id}:${node.source.database}:${node.schema}:${node.name}`;
    case 'leaf':
      return `${parentKey}/${node.label}`;
    case 'error':
      return `${parentKey}/!error`;
  }
}

/** IntelliJ's Database tool window: folders › data source › database › schema › tables / views / routines / sequences › columns, keys, indexes. */
type Dragged = DragItem;

const EXPANDED_KEY = 'unintellij.database.expanded';
const EXPANDABLE: ReadonlySet<DbNode['kind']> = new Set(['group', 'source', 'database', 'schema', 'folder', 'table']);

/**
 * The tree is a webview, not a native tree: VS Code gives extension trees no search box of their
 * own (a typed search could only be shown as a line of text), and IntelliJ's speed search is typed
 * into a box at the top left.
 */
export class DatabaseView implements vscode.WebviewViewProvider, vscode.Disposable {
  static readonly viewId = 'unintellij.database';
  private view: vscode.WebviewView | undefined;
  private readonly disposables: vscode.Disposable[] = [];
  /** Children loaded per parent key ('' for the data sources). */
  private readonly cache = new Map<string, DbNode[]>();
  private readonly nodes = new Map<string, DbNode>();
  private readonly keys = new WeakMap<DbNode, string>();
  private readonly expanded: Set<string>;
  private readonly loading = new Set<string>();
  private readonly inflight = new Map<string, Promise<void>>();
  private selectedKey: string | undefined;
  /** Bumped by each refresh: loads of older generations are dropped. */
  private generation = 0;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly store: DataSourceStore,
    private readonly connections: Connections,
    private readonly state: vscode.Memento,
  ) {
    this.expanded = new Set(state.get<string[]>(EXPANDED_KEY, []));
    this.disposables.push(
      vscode.window.registerWebviewViewProvider(DatabaseView.viewId, this, { webviewOptions: { retainContextWhenHidden: true } }),
      store.onDidChange(() => this.refresh()),
      connections.onDidChangeState(() => this.refresh()),
    );
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    this.disposables.push(rememberSideView(this.state, DatabaseView.viewId, view));
    const roots = ['dist', 'media', 'icons'].map((d) => vscode.Uri.joinPath(this.extensionUri, d));
    view.webview.options = { enableScripts: true, localResourceRoots: roots };
    view.webview.html = this.html(view.webview);
    view.webview.onDidReceiveMessage((m: FromDatabaseView) => void this.onMessage(m));
    view.onDidDispose(() => (this.view = undefined));
  }

  private async onMessage(message: FromDatabaseView): Promise<void> {
    switch (message.type) {
      case 'ready':
        this.refresh();
        break;
      case 'select':
        this.selectedKey = message.key;
        break;
      case 'toggle':
        await this.toggle(message.key);
        break;
      case 'open': {
        const node = this.nodes.get(message.key);
        if (node?.kind === 'table') {
          await vscode.commands.executeCommand('unintellij.database.openTable', node);
        }
        break;
      }
      case 'action': {
        const node = this.nodes.get(message.key);
        if (node) {
          await vscode.commands.executeCommand(`unintellij.database.${message.action}`, node);
        }
        break;
      }
      case 'drop':
        await this.drop(message.target, message.items);
        break;
    }
  }

  /** The node a command was given: the node itself, or the context of a row's menu (`key`). */
  resolve(arg: unknown): DbNode | undefined {
    if (arg && typeof arg === 'object') {
      if ('kind' in arg) {
        return arg as DbNode;
      }
      if ('key' in arg && typeof arg.key === 'string') {
        return this.nodes.get(arg.key);
      }
    }
    return undefined;
  }

  /** The node selected in the tree. */
  get selected(): DbNode | undefined {
    return this.selectedKey ? this.nodes.get(this.selectedKey) : undefined;
  }

  /** Dropped on a folder: into it; on a data source (or anything under it): into its folder; on empty space: to the top. */
  private async drop(targetKey: string | undefined, dragged: readonly Dragged[]): Promise<void> {
    const target = targetKey ? this.nodes.get(targetKey) : undefined;
    const owner = target && 'source' in target ? this.store.get(target.source.id) : undefined;
    const destination = !target ? [] : target.kind === 'group' ? target.path : owner ? folderOf(owner) : undefined;
    if (!destination) {
      return;
    }
    const before = this.store.all;
    let sources = before;
    for (const item of dragged) {
      sources = 'source' in item ? moveSources(sources, [item.source], destination) : (moveFolder(sources, item.folder, destination) ?? sources);
    }
    if (JSON.stringify(sources) !== JSON.stringify(before)) {
      await this.store.save(sources, {});
    }
  }

  /** Reloads everything shown from the databases (the old rows stay until the new ones arrive). */
  refresh(): void {
    const generation = ++this.generation;
    this.inflight.clear();
    void this.loadTree(undefined, '', generation, true);
  }

  private keyOf(node: DbNode): string {
    return this.keys.get(node) ?? ownKey(node, '');
  }

  private async toggle(key: string): Promise<void> {
    const node = this.nodes.get(key);
    if (!node) {
      return;
    }
    if (this.expanded.delete(key)) {
      this.post();
    } else {
      this.expanded.add(key);
      // A failed read is tried again.
      if (this.cache.get(key)?.[0]?.kind === 'error') {
        this.cache.delete(key);
      }
      await this.loadTree(node, key, this.generation, false);
    }
    await this.state.update(EXPANDED_KEY, [...this.expanded]);
  }

  /** Loads the children of a node (when missing, or `force`), then those of its expanded children. */
  private async loadTree(node: DbNode | undefined, key: string, generation: number, force: boolean): Promise<void> {
    if (force || !this.cache.has(key)) {
      const running = this.inflight.get(key) ?? this.fetch(node, key).finally(() => this.inflight.delete(key));
      this.inflight.set(key, running);
      if (!this.cache.has(key)) {
        this.loading.add(key);
        this.post();
      }
      await running;
      this.loading.delete(key);
      if (generation !== this.generation) {
        return;
      }
    }
    this.post();
    await Promise.all(
      (this.cache.get(key) ?? [])
        .filter((child) => EXPANDABLE.has(child.kind) && this.expanded.has(this.keyOf(child)))
        .map((child) => this.loadTree(child, this.keyOf(child), generation, force)),
    );
  }

  private async fetch(node: DbNode | undefined, parentKey: string): Promise<void> {
    let children: DbNode[];
    try {
      children = node ? await this.children(node) : this.folderNodes([]);
    } catch (error) {
      children = [{ kind: 'error', message: error instanceof Error ? error.message : String(error) }];
    }
    for (const child of children) {
      const key = ownKey(child, parentKey);
      this.keys.set(child, key);
      this.nodes.set(key, child);
    }
    this.cache.set(parentKey, children);
  }

  private post(): void {
    const rows: TreeRow[] = [];
    const walk = (parentKey: string, depth: number) => {
      for (const child of this.cache.get(parentKey) ?? []) {
        const key = this.keyOf(child);
        const open = EXPANDABLE.has(child.kind) && this.expanded.has(key);
        rows.push(this.row(child, key, depth, open));
        if (open) {
          walk(key, depth + 1);
        }
      }
    };
    walk('', 0);
    void this.view?.webview.postMessage({ type: 'rows', rows, empty: this.cache.has('') ? t('No data sources. Add one with + above.') : undefined } satisfies ToDatabaseView);
  }

  icon(name: string): { light: vscode.Uri; dark: vscode.Uri } {
    const file = (theme: string) => vscode.Uri.joinPath(this.extensionUri, 'media', 'database', `${name}-${theme}.svg`);
    return { light: file('light'), dark: file('dark') };
  }

  private row(node: DbNode, key: string, depth: number, expanded: boolean): TreeRow {
    const base = { key, depth, expandable: EXPANDABLE.has(node.kind), expanded, loading: expanded && this.loading.has(key) };
    switch (node.kind) {
      case 'group': {
        const count = sourcesUnder(this.store.all, node.path).length;
        return { ...base, label: node.path[node.path.length - 1], description: count === 1 ? t('1 data source') : t('{0} data sources', count), icon: 'folder', tooltip: formatFolder(node.path), section: 'group', drag: { folder: node.path }, dropTarget: true };
      }
      case 'source': {
        const color = node.source.color !== 'none' ? `\n■ ${t(node.source.color)}` : '';
        return {
          ...base,
          label: node.source.name,
          description: describeSource(node.source) + (node.source.readOnly ? ` · ${t('read-only')}` : ''),
          icon: 'database',
          tooltip: `${node.source.name}\n${describeSource(node.source)}${color}`,
          section: this.connections.isConnected(node.source.id) ? 'source connected' : 'source',
          drag: { source: node.source.id },
          dropTarget: true,
          action: 'chooseDatabases',
        };
      }
      case 'database': {
        const filter = visibleSchemas(node.source);
        return { ...base, label: node.source.database, description: filter ? (filter.length === 1 ? t('1 schema') : t('{0} schemas', filter.length)) : undefined, icon: 'database', tooltip: t('Right-click › Choose Schemas… to pick the schemas shown'), section: 'database', action: 'chooseSchemas' };
      }
      case 'schema':
        return { ...base, label: node.schema, icon: 'dataSchema', section: 'schema' };
      case 'folder':
        return { ...base, label: t(FOLDER_LABELS[node.folder]), icon: node.folder === 'functions' ? 'function' : node.folder === 'sequences' ? 'sequence' : node.folder === 'keys' ? 'key' : node.folder === 'indexes' ? 'index' : 'dataTables', section: 'folder' };
      case 'table':
        return { ...base, label: node.name, description: node.bounds, icon: node.view ? 'view' : 'table', tooltip: node.bounds && `${node.name}\n${node.bounds}`, section: 'table' };
      case 'leaf':
        return { ...base, label: node.label, description: node.description, icon: node.icon, tooltip: node.tooltip, section: node.icon };
      case 'error':
        return { ...base, label: node.message, icon: 'error', error: true };
    }
  }

  private html(webview: vscode.Webview): string {
    const nonce = randomBytes(16).toString('base64');
    const uri = (...segments: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, ...segments));
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource}; font-src ${webview.cspSource}; img-src ${webview.cspSource}; script-src 'nonce-${nonce}';">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${uri('media', 'product-icons.css')}">
<link rel="stylesheet" href="${uri('media', 'database-tree.css')}">
</head>
<body data-vscode-context='{"preventDefaultContextMenuItems": true}' data-lang="${language()}" data-media="${uri('media', 'database')}" data-icons="${uri('icons', 'files')}">
<div id="app"></div>
<script nonce="${nonce}" src="${uri('dist', 'webview', 'database.js')}"></script>
</body>
</html>`;
  }

  private async rows(source: DataSource, sql: string, values: unknown[] = []): Promise<unknown[][]> {
    return (await this.connections.query(source, sql, undefined, values)).rows;
  }

  /** Non-system schemas of the source's database, public first. */
  async schemas(source: DataSource): Promise<string[]> {
    const rows = await this.rows(source, dialectOf(source).schemasSql);
    return rows.map((r) => String(r[0]));
  }

  /** Databases of the server that accept connections (templates excluded). */
  async databases(source: DataSource): Promise<string[]> {
    const sql = dialectOf(source).databasesSql;
    // H2: a connection has its own database only.
    return sql ? (await this.rows(source, sql)).map((r) => String(r[0])) : [source.database];
  }

  /** Sub-folders then data sources of a folder (`[]`: the top of the tree). */
  private folderNodes(path: FolderPath): DbNode[] {
    const content = folderContent(this.store.all, path);
    return [...content.folders.map((name): DbNode => ({ kind: 'group', path: [...path, name] })), ...content.sources.map((source): DbNode => ({ kind: 'source', source }))];
  }

  private async children(node: DbNode): Promise<DbNode[]> {
    switch (node.kind) {
      case 'group':
        return this.folderNodes(node.path);
      case 'source':
        return shownDatabases(node.source).map((database) => ({ kind: 'database', source: inDatabase(node.source, database) }));
      case 'database': {
        const filter = visibleSchemas(node.source);
        const schemas = await this.schemas(node.source);
        return schemas.filter((s) => !filter || filter.includes(s)).map((schema) => ({ kind: 'schema', source: node.source, schema }));
      }
      case 'schema':
        return (['tables', 'views', 'functions', 'sequences'] as const).map((folder) => ({ kind: 'folder', source: node.source, schema: node.schema, folder }));
      case 'folder':
        return this.folderChildren(node);
      case 'table': {
        const columns = await this.rows(node.source, dialectOf(node.source).treeColumnsSql, [node.schema, node.name]);
        const leaves: DbNode[] = columns.map((r) => ({
          kind: 'leaf',
          source: node.source,
          label: String(r[0]),
          description: `${String(r[1])}${r[2] === 'NO' ? ` ${t('not null')}` : ''}${r[3] ? ` = ${String(r[3])}` : ''}`,
          icon: r[4] ? 'key' : 'dataColumn',
        }));
        if (!node.view) {
          leaves.push({ kind: 'folder', source: node.source, schema: node.schema, folder: 'keys', table: node.name }, { kind: 'folder', source: node.source, schema: node.schema, folder: 'indexes', table: node.name });
        }
        if (node.partitioned) {
          leaves.push({ kind: 'folder', source: node.source, schema: node.schema, folder: 'partitions', table: node.name });
        }
        return leaves;
      }
      default:
        return [];
    }
  }

  private async folderChildren(node: Extract<DbNode, { kind: 'folder' }>): Promise<DbNode[]> {
    const { source, schema } = node;
    switch (node.folder) {
      case 'tables':
      case 'views': {
        const dialect = dialectOf(source);
        const rows = await this.rows(source, dialect.tablesSql(node.folder === 'views'), [schema]);
        const matviews = node.folder === 'views' && dialect.materializedViewsSql ? await this.rows(source, dialect.materializedViewsSql, [schema]) : [];
        return [...rows, ...matviews].map((r) => ({ kind: 'table', source, schema, name: String(r[0]), view: node.folder === 'views', partitioned: Boolean(r[1]) }));
      }
      case 'functions': {
        const rows = await this.rows(source, dialectOf(source).routinesSql, [schema]);
        return rows.map((r) => ({ kind: 'leaf', source, label: `${String(r[0])}(${String(r[1])})`, description: r[2] ? `: ${String(r[2])}` : t('procedure'), icon: 'function' }));
      }
      case 'sequences': {
        const rows = await this.rows(source, dialectOf(source).sequencesSql, [schema]);
        return rows.map((r) => ({ kind: 'leaf', source, label: String(r[0]), description: String(r[1]), icon: 'sequence' }));
      }
      case 'keys': {
        const rows = await this.rows(source, dialectOf(source).keysSql, [schema, node.table]);
        return rows.map((r) => ({ kind: 'leaf', source, label: String(r[0]), description: String(r[1]), icon: 'key', tooltip: String(r[1]) }));
      }
      case 'indexes': {
        const rows = await this.rows(source, dialectOf(source).indexesSql, [schema, node.table]);
        return rows.map((r) => ({ kind: 'leaf', source, label: String(r[0]), description: String(r[1]).replace(/^CREATE (UNIQUE )?INDEX \S+ ON (?:ONLY )?\S+ USING /, '$1'), icon: 'index', tooltip: String(r[1]) }));
      }
      case 'partitions': {
        const rows = await this.rows(source, dialectOf(source).partitionsSql!, [schema, node.table]);
        // By name, `p2` before `p10`. A partition can be in another schema than its table.
        return rows
          .map((r): DbNode & { kind: 'table' } => ({ kind: 'table', source, schema: String(r[0]), name: String(r[1]), view: false, partitioned: Boolean(r[3]), bounds: String(r[2]).replace(/^FOR VALUES /, '') }))
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
      }
    }
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
