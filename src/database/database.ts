import * as vscode from 'vscode';
import { askText } from '../dialog/dialog';
import { t } from '../i18n/i18n';
import type { ModalWindows } from '../window/modalWindows';
import { Connections, DataSourceStore } from './connections';
import { DataSourcesPanel } from './dataSourcesPanel';
import { H2Drivers } from './h2Driver';
import { DatabaseView, DbNode } from './databaseView';
import { ResultsView } from './resultsView';
import { SqlScripts } from './sqlScript';
import { SqlEditor } from './sqlEditor';
import { quoteIdent } from './sqlLogic';
import type { DataSource } from './dataSourceLogic';
import { askDestination, askNewFolder } from './folderDialogs';
import { allFolders, folderOf, type FolderPath, formatFolder, moveFolder, moveSources, removeFolder, renameFolder, samePath } from './folderLogic';
import { chooseDatabases, chooseSchemas, type ShownServer } from './shownPick';

/** PostgreSQL and H2 support (IntelliJ's Database tool window, data sources, SQL consoles, results). */
export function registerDatabase(context: vscode.ExtensionContext, windows: ModalWindows): { scripts: SqlScripts; disposables: vscode.Disposable[] } {
  const store = new DataSourceStore(context.globalState, context.secrets);
  const h2 = new H2Drivers(context.extensionUri, windows);
  const connections = new Connections(store, h2);
  const panel = new DataSourcesPanel(context.extensionUri, store, connections, h2);
  const view = new DatabaseView(context.extensionUri, store, connections, context.workspaceState);
  const results = new ResultsView(context.extensionUri, connections, windows);
  const sql = new SqlEditor(context.workspaceState, store, connections, results, windows);
  /** The server of a source as it is stored, for what is shown of it. */
  const server = (source: DataSource): ShownServer => ({
    source,
    databases: (s) => view.databases(s),
    schemas: (s) => view.schemas(s),
    change: async (change) => store.save(store.all.map((s) => (s.id === source.id ? change(s) : s)), {}),
  });
  const selectedSource = (node?: DbNode) => {
    const chosen = node ?? view.selected;
    return chosen && 'source' in chosen ? chosen.source : undefined;
  };
  // Commands get the node itself, or the context of the clicked row (native context menu).
  const onNode = (command: string, run: (node?: DbNode) => unknown) => vscode.commands.registerCommand(command, (arg?: unknown) => run(view.resolve(arg)));
  const disposables = [
    store,
    connections,
    h2,
    panel,
    view,
    results,
    sql,
    vscode.commands.registerCommand('unintellij.database.addSource', () => panel.show(undefined, true)),
    onNode('unintellij.database.editSources', (node) => panel.show(selectedSource(node)?.id)),
    vscode.commands.registerCommand('unintellij.database.refresh', () => view.refresh()),
    onNode('unintellij.database.disconnect', async (node) => {
      const source = selectedSource(node);
      if (source) {
        await connections.disconnect(source.id);
      } else {
        await Promise.all(store.all.map((s) => connections.disconnect(s.id)));
      }
    }),
    onNode('unintellij.database.newConsole', async (node) => {
      const source = selectedSource(node) ?? (store.all.length === 1 ? store.all[0] : undefined);
      if (!source) {
        void vscode.window.showInformationMessage(t('Select a data source in the Database tool window first.'));
        return;
      }
      await sql.newConsole(source, node && 'schema' in node ? node.schema : undefined);
    }),
    // IntelliJ: data source › "N of M" databases, database › "N of M" schemas, chosen with checkboxes.
    onNode('unintellij.database.chooseDatabases', async (node) => {
      const source = node?.kind === 'source' ? node.source : selectedSource(node) && store.get(selectedSource(node)!.id);
      if (!source) {
        return;
      }
      await chooseDatabases(windows, server(source));
    }),
    onNode('unintellij.database.chooseSchemas', async (node) => {
      if (node?.kind !== 'database') {
        return;
      }
      const base = store.get(node.source.id);
      if (!base) {
        return;
      }
      await chooseSchemas(windows, server(base), node.source.database);
    }),
    onNode('unintellij.database.openTable', async (node) => {
      if (node?.kind === 'table') {
        await results.openTable(node.source, node.schema, node.name, view.icon(node.view ? 'view' : 'table'));
      }
    }),
    // Data source folders (IntelliJ's groups), any depth: also by drag and drop in the tree.
    onNode('unintellij.database.newFolder', async (node) => {
      const folder = await askNewFolder(windows, store.all, node?.kind === 'group' ? node.path : [], node && 'source' in node ? node.source.id : undefined);
      if (folder) {
        await store.save(moveSources(store.all, folder.ids, folder.path), {});
      }
    }),
    onNode('unintellij.database.moveToFolder', async (node) => {
      const moved = node ?? view.selected;
      if (moved?.kind !== 'group' && moved?.kind !== 'source') {
        return;
      }
      const current = moved.kind === 'group' ? moved.path.slice(0, -1) : folderOf(store.get(moved.source.id) ?? moved.source);
      const apply = (path: FolderPath) => (moved.kind === 'group' ? moveFolder(store.all, moved.path, path) : moveSources(store.all, [moved.source.id], path));
      const folders = allFolders(store.all).filter((path) => !samePath(path, current) && apply(path) !== undefined);
      const destination = await askDestination(windows, moved.kind === 'group' ? formatFolder(moved.path) : moved.source.name, current, folders);
      const sources = destination && apply(destination);
      if (sources) {
        await store.save(sources, {});
      }
    }),
    onNode('unintellij.database.renameFolder', async (node) => {
      if (node?.kind !== 'group') {
        return;
      }
      const answer = await askText(windows, {
        title: t('Rename Folder'),
        label: t('New name'),
        value: node.path[node.path.length - 1],
        validate: (value) => (renameFolder(store.all, node.path, value) ? undefined : t('Enter a name without /')),
        button: t('Rename'),
      });
      const sources = answer && renameFolder(store.all, node.path, answer.text);
      if (sources) {
        await store.save(sources, {});
      }
    }),
    onNode('unintellij.database.removeFolder', async (node) => {
      if (node?.kind === 'group') {
        await store.save(removeFolder(store.all, node.path), {});
      }
    }),
    onNode('unintellij.database.copyName', async (node) => {
      const name = node?.kind === 'table' ? `${quoteIdent(node.schema)}.${quoteIdent(node.name)}` : node?.kind === 'schema' ? quoteIdent(node.schema) : node?.kind === 'leaf' ? node.label : undefined;
      if (name) {
        await vscode.env.clipboard.writeText(name);
      }
    }),
  ];
  return { scripts: new SqlScripts(store, connections, results, windows), disposables };
}
