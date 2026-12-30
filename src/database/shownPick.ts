import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { chooseInMenu, type MenuItem } from '../menu/menu';
import type { ModalWindows } from '../window/modalWindows';
import { connectionError, DataSource, inDatabase, shownDatabases, visibleSchemas, withDatabases, withSchemas } from './dataSourceLogic';
import { dialectOf } from './dialect';
import { orConnectionError } from './sourcePick';

/** The server of a data source, and what is kept of it. */
export interface ShownServer {
  source: DataSource;
  databases(source: DataSource): Promise<string[]>;
  schemas(source: DataSource): Promise<string[]>;
  /** Changes the source as it is now: other windows may have changed it too. */
  change(change: (current: DataSource) => DataSource): Promise<void>;
}

/** Names with a check box each. */
interface Checklist {
  names: string[];
  chosen: Set<string>;
  save: () => void;
}

const chosenOf = ({ names, chosen }: Checklist): string[] => names.filter((name) => chosen.has(name));

/** A row for each name, under one that checks them all. */
function boxes(list: Checklist, all: string, row: (name: string) => Omit<MenuItem, 'label'>, toggled: (name: string) => void = () => undefined): MenuItem[] {
  const { names, chosen, save } = list;
  const set = (name: string, on: boolean) => (on ? chosen.add(name) : chosen.delete(name));
  const allChecked = () => names.every((name) => chosen.has(name));
  const toggleAll = () => {
    const on = !allChecked();
    names.forEach((name) => set(name, on));
    save();
  };
  return [
    ...(names.length > 1 ? [{ label: all, box: { checked: allChecked, toggle: toggleAll } }] : []),
    ...names.map((name) => ({
      ...row(name),
      label: name,
      box: {
        checked: () => chosen.has(name),
        toggle: () => {
          set(name, !chosen.has(name));
          toggled(name);
          save();
        },
      },
    })),
  ];
}

/** Saves run one at a time, in the order of the clicks. */
function saver(server: ShownServer): ShownServer['change'] {
  let queue = Promise.resolve();
  return (change) => (queue = queue.then(() => server.change(change)).catch((error: unknown) => void vscode.window.showErrorMessage(connectionError(error))));
}

async function schemaList(server: ShownServer, database: string, change: ShownServer['change']): Promise<Checklist> {
  const names = await orConnectionError(server.schemas(inDatabase(server.source, database)));
  const list: Checklist = { names, chosen: new Set(visibleSchemas(server.source, database) ?? names), save: () => undefined };
  list.save = () => {
    const chosen = chosenOf(list);
    void change((current) => withSchemas(current, database, chosen, names));
  };
  return list;
}

async function databaseList(server: ShownServer, change: ShownServer['change']): Promise<Checklist> {
  const names = await orConnectionError(server.databases(server.source));
  const list: Checklist = { names, chosen: new Set(shownDatabases(server.source)), save: () => undefined };
  list.save = () => {
    const chosen = chosenOf(list);
    void change((current) => withDatabases(current, chosen));
  };
  return list;
}

const schemaRow = (source: DataSource) => (name: string) => ({ icon: 'symbol-namespace', image: 'schema', selected: name === dialectOf(source).defaultSchema });
const databaseRow = { icon: 'database', image: 'database' };

/** The databases that the Database tool window shows, and their schemas: a tree with check boxes, applied at once. */
export async function chooseDatabases(windows: ModalWindows, server: ShownServer): Promise<void> {
  const { source } = server;
  const change = saver(server);
  const question = { title: t('Databases shown for {0}', source.name), placeholder: t('Check the databases to show') };
  const detail = (name: string) => (name === source.database ? t('connection database') : undefined);
  const children = async (): Promise<MenuItem[]> => {
    const databases = await databaseList(server, change);
    const schemas = async (database: string): Promise<MenuItem[]> =>
      boxes(await schemaList(server, database, change), t('All schemas'), schemaRow(source), () => {
        // Its schemas do not show without it.
        if (!databases.chosen.has(database)) {
          databases.chosen.add(database);
          databases.save();
        }
      });
    return boxes(databases, t('All databases'), (name) => ({ ...databaseRow, detail: detail(name), selected: name === source.database, children: () => schemas(name) }));
  };
  await chooseInMenu(windows, {
    ...question,
    groups: [{ items: [{ label: source.name, ...databaseRow, open: true, selected: true, children }] }],
    fallback: () => pickLive(source, databaseList(server, change), question, detail),
  });
}

/** The same for the schemas of one database. */
export async function chooseSchemas(windows: ModalWindows, server: ShownServer, database: string): Promise<void> {
  const { source } = server;
  const change = saver(server);
  const question = { title: t('Schemas shown for {0}', `${source.name} › ${database}`), placeholder: t('Check the schemas to show') };
  const list = () => schemaList(server, database, change);
  await chooseInMenu(windows, {
    ...question,
    groups: [{ items: [{ label: database, ...databaseRow, open: true, selected: true, children: async () => boxes(await list(), t('All schemas'), schemaRow(source)) }] }],
    fallback: () => pickLive(source, list(), question),
  });
}

/**
 * The same in VS Code's list, applied as soon as a box is checked or unchecked: no OK needed, clicking outside (or
 * Escape) closes it with the changes kept.
 */
async function pickLive(source: DataSource, loading: Promise<Checklist>, question: { title: string; placeholder: string }, detail?: (name: string) => string | undefined): Promise<undefined> {
  let list: Checklist;
  try {
    list = await loading;
  } catch (error) {
    void vscode.window.showErrorMessage(t('Cannot connect to {0}: {1}', source.name, connectionError(error)));
    return;
  }
  const pick = vscode.window.createQuickPick<vscode.QuickPickItem>();
  Object.assign(pick, question, { canSelectMany: true });
  pick.items = list.names.map((label) => ({ label, description: detail?.(label) }));
  pick.selectedItems = pick.items.filter(({ label }) => list.chosen.has(label));
  let last = JSON.stringify(chosenOf(list));
  pick.onDidChangeSelection((selected) => {
    list.chosen.clear();
    selected.forEach(({ label }) => list.chosen.add(label));
    const chosen = JSON.stringify(chosenOf(list));
    if (chosen !== last) {
      last = chosen;
      list.save();
    }
  });
  pick.onDidAccept(() => pick.hide());
  pick.onDidHide(() => pick.dispose());
  pick.show();
}
