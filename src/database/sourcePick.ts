import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { DataSource, describeSource, inDatabase, shownDatabases } from './dataSourceLogic';

/** Asks for a data source, then for one of its shown databases when there are several. */
export async function pickSource(sources: readonly DataSource[], title: string, current?: DataSource): Promise<DataSource | undefined> {
  if (sources.length === 0) {
    const add = t('Add Data Source…');
    if ((await vscode.window.showInformationMessage(t('No data source yet.'), add)) === add) {
      await vscode.commands.executeCommand('unintellij.database.addSource');
    }
    return undefined;
  }
  const picked = await vscode.window.showQuickPick(
    sources.map((s) => ({ label: `$(database) ${s.name}`, description: describeSource(s), picked: s.id === current?.id, source: s })),
    { title, placeHolder: t('Choose the data source') },
  );
  if (!picked) {
    return undefined;
  }
  // Databases chosen in the Database tool window (right-click › Choose Databases).
  const databases = shownDatabases(picked.source);
  if (databases.length === 1) {
    return inDatabase(picked.source, databases[0]);
  }
  const choice = await vscode.window.showQuickPick(
    databases.map((d) => ({ label: d, picked: d === current?.database })),
    { title: t('Database'), placeHolder: t('Choose the database') },
  );
  return choice && inDatabase(picked.source, choice.label);
}
