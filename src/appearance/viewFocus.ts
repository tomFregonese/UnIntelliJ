import * as vscode from 'vscode';
import { FOCUSED_VIEW } from '../commands/contributions';
import type { ViewFocus } from './viewFocusProtocol';

let focused = '';

function setFocused(id: string): void {
  focused = id;
  void vscode.commands.executeCommand('setContext', FOCUSED_VIEW, id);
}

/**
 * Keeps the `unintellij.focusedView` context: VS Code's own `sideBarFocus`, `panelFocus` and `focusedView`
 * are false while the page of a view has the focus.
 */
export function followFocus(id: string, view: vscode.WebviewView): vscode.Disposable {
  // Views report in any order: the one losing the focus must not erase the one that just got it.
  const lost = () => focused === id && setFocused('');
  return vscode.Disposable.from(
    view.webview.onDidReceiveMessage((message: ViewFocus) => {
      if (message.type === 'viewFocus') {
        if (message.focused) {
          setFocused(id);
        } else {
          lost();
        }
      }
    }),
    view.onDidChangeVisibility(() => !view.visible && lost()),
    view.onDidDispose(lost),
  );
}
