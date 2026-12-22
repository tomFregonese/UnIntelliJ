import * as vscode from 'vscode';
import type { Lexer } from '../indexing/lexer';
import { moveAttribute, moveElement } from './moveElementLogic';

const LEXERS: Readonly<Record<string, Lexer>> = {
  java: 'java',
  kotlin: 'kotlin',
  csharp: 'csharp',
  go: 'go',
  swift: 'swift',
  python: 'python',
  typescript: 'ts',
  typescriptreact: 'ts',
  javascript: 'ts',
  javascriptreact: 'ts',
  json: 'ts',
  jsonc: 'ts',
};
const TAGS = new Set(['html', 'vue', 'xml']);

/** Move Element Left / Right: does nothing where there is no list, or no neighbour on this side. */
async function move(direction: 'left' | 'right'): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return;
  }
  const { document, selection } = editor;
  const range: [number, number] = [document.offsetAt(selection.start), document.offsetAt(selection.end)];
  const lexer = LEXERS[document.languageId];
  const result = lexer
    ? moveElement(document.getText(), range, direction, lexer)
    : TAGS.has(document.languageId)
      ? moveAttribute(document.getText(), range, direction)
      : undefined;
  if (!result) {
    return;
  }
  const [anchor, active] = [selection.anchor, selection.active].map((p) => document.offsetAt(p) + result.shift);
  await editor.edit((edit) => edit.replace(new vscode.Range(document.positionAt(result.start), document.positionAt(result.end)), result.text));
  editor.selection = new vscode.Selection(document.positionAt(anchor), document.positionAt(active));
  editor.revealRange(editor.selection);
}

export function registerMoveElement(): vscode.Disposable {
  return vscode.Disposable.from(
    vscode.commands.registerCommand('unintellij.moveElementLeft', () => move('left')),
    vscode.commands.registerCommand('unintellij.moveElementRight', () => move('right')),
  );
}
