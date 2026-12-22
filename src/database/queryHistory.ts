import * as vscode from 'vscode';
import { language, t } from '../i18n/i18n';
import type { DataSource } from './dataSourceLogic';
import { oneLine, PastQuery, withQuery } from './queryHistoryLogic';

const KEY = 'database.queryHistory';

/** IntelliJ's Browse Query History (Ctrl+Alt+E), kept with the state of the workspace on this machine. */
export class QueryHistory {
  constructor(private readonly state: vscode.Memento) {}

  private all(): Record<string, PastQuery[]> {
    return this.state.get<Record<string, PastQuery[]>>(KEY, {});
  }

  add(source: DataSource, sql: string): void {
    const all = this.all();
    void this.state.update(KEY, { ...all, [source.id]: withQuery(all[source.id] ?? [], sql, Date.now()) });
  }

  /** Shows the statements run on `source`; the chosen one is written at the caret. */
  browse(editor: vscode.TextEditor, source: DataSource): void {
    const queries = this.all()[source.id] ?? [];
    if (queries.length === 0) {
      vscode.window.setStatusBarMessage(t('No statement has been run on {0} yet.', source.name), 3000);
      return;
    }
    const time = new Intl.DateTimeFormat(language(), { dateStyle: 'short', timeStyle: 'short' });
    const pick = vscode.window.createQuickPick<vscode.QuickPickItem & { sql: string }>();
    pick.title = t('Query History of {0}', source.name);
    pick.placeholder = t('Choose a statement to insert at the caret');
    pick.items = queries.map((q) => ({ label: oneLine(q.sql), description: time.format(q.at), sql: q.sql }));
    pick.buttons = [{ iconPath: new vscode.ThemeIcon('trash'), tooltip: t('Clear History') }];
    pick.onDidTriggerButton(() => {
      void this.state.update(KEY, { ...this.all(), [source.id]: [] });
      pick.hide();
    });
    pick.onDidAccept(() => {
      const chosen = pick.selectedItems[0];
      pick.hide();
      if (chosen) {
        void editor.edit((edit) => edit.replace(editor.selection, `${chosen.sql};`));
      }
    });
    pick.onDidHide(() => pick.dispose());
    pick.show();
  }
}
