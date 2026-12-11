import * as vscode from 'vscode';
import { commentSyntax, findTodos } from './todoLogic';

/** Bigger files are left alone (scanned on every change). */
const MAX_LENGTH = 2_000_000;

/** IntelliJ's TODO highlighting: TODO and FIXME comments in the TODO color, italic, marked in the scrollbar. */
export function registerTodoHighlight(): vscode.Disposable[] {
  const decoration = vscode.window.createTextEditorDecorationType({
    color: new vscode.ThemeColor('unintellij.todoForeground'),
    fontStyle: 'italic',
    overviewRulerColor: new vscode.ThemeColor('unintellij.todoStripe'),
    overviewRulerLane: vscode.OverviewRulerLane.Right,
  });
  const timers = new Map<vscode.TextDocument, ReturnType<typeof setTimeout>>();

  const paint = (editor: vscode.TextEditor) => {
    const document = editor.document;
    const syntax = commentSyntax(document.languageId);
    const text = syntax ? document.getText() : '';
    const ranges =
      syntax && text.length <= MAX_LENGTH ? findTodos(text, syntax).map(([start, end]) => new vscode.Range(document.positionAt(start), document.positionAt(end))) : [];
    editor.setDecorations(decoration, ranges);
  };
  const paintDocument = (document: vscode.TextDocument) => vscode.window.visibleTextEditors.filter((e) => e.document === document).forEach(paint);

  vscode.window.visibleTextEditors.forEach(paint);
  return [
    decoration,
    vscode.window.onDidChangeVisibleTextEditors((editors) => editors.forEach(paint)),
    // The language is known later than the editor for some files (or changed by the user).
    vscode.workspace.onDidOpenTextDocument(paintDocument),
    vscode.workspace.onDidChangeTextDocument((event) => {
      clearTimeout(timers.get(event.document));
      timers.set(
        event.document,
        setTimeout(() => {
          timers.delete(event.document);
          paintDocument(event.document);
        }, 150),
      );
    }),
    { dispose: () => timers.forEach((t) => clearTimeout(t)) },
  ];
}
