import * as vscode from 'vscode';
import { sideViewAfter, viewToReopen } from './sideViewLogic';

const KEY = 'sideBar.view';

/** Follows a view of the side bar, to open it again at the next start. */
export function rememberSideView(state: vscode.Memento, id: string, view: { visible: boolean; onDidChangeVisibility: vscode.Event<unknown> }): vscode.Disposable {
  const record = () => void state.update(KEY, sideViewAfter(state.get<string>(KEY), id, view.visible));
  if (view.visible) {
    record();
  }
  return view.onDidChangeVisibility(record);
}

/** `ready` holds what a view must wait for before VS Code can open it. */
export async function reopenSideView(state: vscode.Memento, ready: Record<string, () => Promise<unknown>>): Promise<void> {
  const id = viewToReopen(state.get<string>(KEY));
  if (id && vscode.workspace.workspaceFolders?.length) {
    await ready[id]?.();
    await vscode.commands.executeCommand(`${id}.focus`, { preserveFocus: true });
  }
}
