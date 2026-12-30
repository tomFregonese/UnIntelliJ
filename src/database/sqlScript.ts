import * as path from 'node:path';
import * as vscode from 'vscode';
import { confirm } from '../dialog/confirm';
import type { ModalWindows } from '../window/modalWindows';
import { t } from '../i18n/i18n';
import type { SqlConfigData } from '../run/runConfigLogic';
import { Connections, DataSourceStore, useSchema } from './connections';
import { DataSource, inDatabase, targetName } from './dataSourceLogic';
import type { ResultsView } from './resultsView';
import { pickTarget } from './sourcePick';
import { isDestructive, isModification, splitStatements } from './sqlLogic';

/** The file of a configuration: a relative path starts at the project's folder (the first one when there are several). */
export function scriptUri(file: string): vscode.Uri {
  const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  return vscode.Uri.file(folder ? path.resolve(folder, file) : file);
}

/** Runs the "Database Script" run configurations: a whole .sql file on a data source. */
export class SqlScripts {
  constructor(
    private readonly store: DataSourceStore,
    private readonly connections: Connections,
    private readonly results: ResultsView,
    private readonly windows: ModalWindows,
  ) {}

  /** Data sources a configuration can target. */
  get sources(): DataSource[] {
    return this.store.all;
  }

  /** Target chosen in the configuration; undefined when it asks at each run, or when the source is gone. */
  target(config: SqlConfigData): DataSource | undefined {
    const source = config.sourceId ? this.store.get(config.sourceId) : undefined;
    return source && inDatabase(source, config.database || source.database);
  }

  /** Resolves when the script is over, whatever its outcome: errors are shown here. `started`: nothing stops it from running any more. */
  async run(config: SqlConfigData, token: vscode.CancellationToken, started: () => void): Promise<void> {
    if (!config.file) {
      return this.misconfigured(t('{0}: no SQL file is chosen.', config.name));
    }
    let text: string;
    try {
      text = (await vscode.workspace.openTextDocument(scriptUri(config.file))).getText();
    } catch (error) {
      return this.misconfigured(t('{0}: {1} cannot be read ({2}).', config.name, config.file, error instanceof Error ? error.message : String(error)));
    }
    if (config.sourceId && !this.store.get(config.sourceId)) {
      return this.misconfigured(t('{0}: its data source no longer exists.', config.name));
    }
    const statements = splitStatements(text);
    if (statements.length === 0) {
      void vscode.window.showInformationMessage(t('{0} contains no SQL statement.', path.basename(config.file)));
      return;
    }
    const source = this.target(config) ?? (await pickTarget(this.windows, this.store.all, { title: t('Run \'{0}\' on', config.name) }))?.source;
    if (!source) {
      return;
    }
    if (source.readOnly && statements.some((s) => isModification(s.text))) {
      void vscode.window.showErrorMessage(t('{0} is read-only: this script modifies data.', source.name));
      return;
    }
    // One question for the whole script: a wipe has one such statement per table.
    const destructive = statements.filter((s) => isDestructive(s.text)).length;
    if (destructive > 0) {
      const confirmed = await confirm(this.windows, {
        title: t('Execute'),
        question: t('Run \'{0}\' on {1}?', config.name, targetName(source)),
        detail: t('{0} of its {1} statements empty or drop whole tables, or change all their rows.', destructive, statements.length),
        button: t('Execute'),
        irreversible: true,
      });
      if (!confirmed) {
        return;
      }
    }
    if (token.isCancellationRequested) {
      return;
    }
    started();
    const schema = config.schema.trim();
    await this.results.runScript({
      key: config.id,
      title: config.name,
      file: path.basename(config.file),
      text,
      statements,
      source,
      // Its own connection: neither the schema nor the open transaction of a console applies to the script.
      open: async () => {
        const session = await this.connections.dedicated(source);
        if (schema) {
          await useSchema(session, source, schema);
        }
        return { query: (sql) => session.query(sql, undefined, true), cancel: () => session.cancel(), close: () => session.close() };
      },
      rerun: () => void vscode.commands.executeCommand('unintellij.run.rerun', config.id),
      token,
    });
  }

  /** Not waited for: the run is over, whenever the message is closed. */
  private misconfigured(message: string): void {
    const edit = t('Edit Configurations…');
    void vscode.window.showErrorMessage(message, edit).then((answer) => answer === edit && vscode.commands.executeCommand('unintellij.run.editConfigurations'));
  }
}
