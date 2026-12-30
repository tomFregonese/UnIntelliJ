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
import { DataSource, shownDatabases, visibleSchemas, withDatabases, withSchemas } from './dataSourceLogic';
import { allFolders, folderOf, FolderPath, formatFolder, moveFolder, moveSources, parseFolder, removeFolder, renameFolder, samePath } from './folderLogic';

/** PostgreSQL and H2 support (IntelliJ's Database tool window, data sources, SQL consoles, results). */
export function registerDatabase(context: vscode.ExtensionContext, windows: ModalWindows): { scripts: SqlScripts; disposables: vscode.Disposable[] } {
  const store = new DataSourceStore(context.globalState, context.secrets);
  const h2 = new H2Drivers(context.extensionUri, windows);
  const connections = new Connections(store, h2);
  const panel = new DataSourcesPanel(context.extensionUri, store, connections, h2);
  const view = new DatabaseView(context.extensionUri, store, connections, context.workspaceState);
  const results = new ResultsView(context.extensionUri, connections, windows);
  const sql = new SqlEditor(context.workspaceState, store, connections, results, windows);
  const replace = async (updated: DataSource): Promise<void> => {
    await store.save(
      store.all.map((s) => (s.id === updated.id ? updated : s)),
      {},
    );
  };
  const failed = (source: DataSource, error: unknown) =>
    void vscode.window.showErrorMessage(t('Cannot connect to {0}: {1}', source.name, error instanceof Error ? error.message : String(error)));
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
      let all: string[];
      try {
        all = await view.databases(source);
      } catch (error) {
        failed(source, error);
        return;
      }
      const shown = shownDatabases(source);
      pickLive(
        all.map((d) => ({ label: d, description: d === source.database ? t('connection database') : undefined, picked: shown.includes(d) })),
        t('Databases shown for {0}', source.name),
        t('Check the databases to show'),
        async (chosen) => {
          const current = store.get(source.id);
          if (current) {
            await replace(withDatabases(current, chosen));
          }
        },
      );
    }),
    onNode('unintellij.database.chooseSchemas', async (node) => {
      if (node?.kind !== 'database') {
        return;
      }
      const base = store.get(node.source.id);
      if (!base) {
        return;
      }
      let all: string[];
      try {
        all = await view.schemas(node.source);
      } catch (error) {
        failed(node.source, error);
        return;
      }
      const shown = visibleSchemas(base, node.source.database);
      const database = node.source.database;
      pickLive(
        all.map((s) => ({ label: s, picked: !shown || shown.includes(s) })),
        t('Schemas shown for {0}', `${base.name} › ${database}`),
        t('Check the schemas to show'),
        async (chosen) => {
          const current = store.get(base.id);
          if (current) {
            await replace(withSchemas(current, database, chosen, all));
          }
        },
      );
    }),
    onNode('unintellij.database.openTable', async (node) => {
      if (node?.kind === 'table') {
        await results.openTable(node.source, node.schema, node.name, view.icon(node.view ? 'view' : 'table'));
      }
    }),
    // Data source folders (IntelliJ's groups), any depth: also by drag and drop in the tree.
    onNode('unintellij.database.newFolder', async (node) => {
      const parent = node?.kind === 'group' ? node.path : [];
      const path = await askFolderName(windows, parent);
      if (!path) {
        return;
      }
      const preselected = node && 'source' in node ? node.source.id : undefined;
      const picked = await vscode.window.showQuickPick(
        store.all.map((s) => ({ label: s.name, description: formatFolder(folderOf(s)), id: s.id, picked: s.id === preselected })),
        { canPickMany: true, title: t('New folder {0}', formatFolder(path)), placeHolder: t('Check the data sources to put in it (a folder holds at least one)') },
      );
      if (picked?.length) {
        await store.save(moveSources(store.all, picked.map((p) => p.id), path), {});
      }
    }),
    onNode('unintellij.database.moveToFolder', async (node) => {
      const moved = node ?? view.selected;
      if (moved?.kind !== 'group' && moved?.kind !== 'source') {
        return;
      }
      const current = moved.kind === 'group' ? moved.path.slice(0, -1) : folderOf(store.get(moved.source.id) ?? moved.source);
      const apply = (destination: FolderPath) => (moved.kind === 'group' ? moveFolder(store.all, moved.path, destination) : moveSources(store.all, [moved.source.id], destination));
      type Choice = vscode.QuickPickItem & { path?: FolderPath };
      const choices: Choice[] = [
        ...(current.length > 0 ? [{ label: `$(root-folder) ${t('No Folder')}`, path: [] }] : []),
        ...allFolders(store.all)
          .filter((f) => !samePath(f, current) && apply(f) !== undefined)
          .map((f): Choice => ({ label: `$(folder) ${f[f.length - 1]}`, description: f.length > 1 ? formatFolder(f.slice(0, -1)) : undefined, path: f })),
        { label: `$(new-folder) ${t('New Folder…')}` },
      ];
      const choice = await vscode.window.showQuickPick(choices, { title: t('Move {0} to', moved.kind === 'group' ? formatFolder(moved.path) : moved.source.name), matchOnDescription: true });
      const destination = choice && (choice.path ?? (await askFolderName(windows, [])));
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

/** Asks a folder name (`a/b` for sub-folders), created under `parent`. */
async function askFolderName(windows: ModalWindows, parent: FolderPath): Promise<string[] | undefined> {
  const answer = await askText(windows, {
    title: parent.length ? t('New folder in {0}', formatFolder(parent)) : t('New Folder'),
    label: t('Folder name; a/b creates a folder b in a folder a'),
    validate: (value) => (parseFolder(value).length ? undefined : t('Enter a folder name')),
    button: t('Create'),
  });
  const path = answer ? parseFolder(answer.text) : [];
  return path.length ? [...parent, ...path] : undefined;
}

/**
 * Checkbox list applied as soon as a box is checked or unchecked, like IntelliJ's popups: no OK
 * needed, clicking outside (or Escape) closes it with the changes kept. Saves run one at a time.
 */
function pickLive(items: (vscode.QuickPickItem & { picked: boolean })[], title: string, placeholder: string, save: (chosen: string[]) => Promise<void>): void {
  const pick = vscode.window.createQuickPick<vscode.QuickPickItem>();
  pick.canSelectMany = true;
  pick.title = title;
  pick.placeholder = placeholder;
  pick.items = items;
  pick.selectedItems = items.filter((i) => i.picked);
  let last = JSON.stringify(pick.selectedItems.map((i) => i.label));
  let queue = Promise.resolve();
  pick.onDidChangeSelection((selected) => {
    const chosen = selected.map((i) => i.label);
    const key = JSON.stringify(chosen);
    if (key === last) {
      return;
    }
    last = key;
    queue = queue.then(() => save(chosen)).catch((error: unknown) => void vscode.window.showErrorMessage(error instanceof Error ? error.message : String(error)));
  });
  pick.onDidAccept(() => pick.hide());
  pick.onDidHide(() => pick.dispose());
  pick.show();
}
