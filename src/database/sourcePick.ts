import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { chooseInMenu, type MenuItem } from '../menu/menu';
import type { ModalWindows } from '../window/modalWindows';
import { connectionError, DataSource, describeSource, inDatabase, shownDatabases } from './dataSourceLogic';
import { dialectOf } from './dialect';

/** Where SQL runs. The source may be moved to another database of its server (see `inDatabase`). */
export interface Target {
  source: DataSource;
  schema?: string;
}

export interface TargetQuestion {
  title: string;
  /** Where the menu starts from. */
  current?: Target;
  /** Schemas to choose from; without it, the choice ends with the database. */
  schemas?: (source: DataSource) => Promise<string[]>;
}

/** With the reason to show when the server does not answer. */
export async function orConnectionError<T>(load: Promise<T>): Promise<T> {
  try {
    return await load;
  } catch (error) {
    throw new Error(connectionError(error), { cause: error });
  }
}

/** Asks for a data source, its database when it shows several, and its schema, in one tree. */
export async function pickTarget(windows: ModalWindows, sources: readonly DataSource[], { title, current, schemas }: TargetQuestion): Promise<Target | undefined> {
  if (sources.length === 0) {
    const add = t('Add Data Source…');
    if ((await vscode.window.showInformationMessage(t('No data source yet.'), add)) === add) {
      await vscode.commands.executeCommand('unintellij.database.addSource');
    }
    return undefined;
  }
  let target: Target | undefined;
  const choose = (chosen: Target) => () => (target = chosen);
  const start = current?.source ?? (sources.length === 1 ? sources[0] : undefined);

  const schemaItems = async (source: DataSource): Promise<MenuItem[]> => {
    const names = await orConnectionError(schemas!(source));
    return names.map((name) => ({ label: name, icon: 'symbol-namespace', image: 'schema', selected: name === (current?.schema ?? dialectOf(source).defaultSchema), run: choose({ source, schema: name }) }));
  };
  /** Can be chosen without its schemas: also when they cannot be read. */
  const databaseItem = (source: DataSource, row: Pick<MenuItem, 'label' | 'detail'>, isStart: boolean): MenuItem => ({
    ...row,
    icon: 'database',
    image: 'database',
    selected: isStart,
    open: isStart,
    run: choose({ source }),
    children: schemas && (() => schemaItems(source)),
  });
  const sourceItem = (source: DataSource): MenuItem => {
    const row = { label: source.name, detail: describeSource(source) };
    const databases = shownDatabases(source).map((name) => inDatabase(source, name));
    const isStart = source.id === start?.id;
    if (databases.length === 1) {
      return databaseItem(databases[0], row, isStart);
    }
    return {
      ...row,
      icon: 'database',
      image: 'database',
      selected: isStart,
      open: isStart,
      children: () => databases.map((database) => databaseItem(database, { label: database.database }, isStart && database.database === start.database)),
    };
  };
  const item = await chooseInMenu(windows, { title, placeholder: t('Choose the data source'), groups: [{ items: sources.map(sourceItem) }] });
  item?.run?.();
  return target;
}
