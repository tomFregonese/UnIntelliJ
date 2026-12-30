import * as vscode from 'vscode';
import type { Lexer } from '../indexing/lexer';
import { moveStatement } from './moveStatementLogic';
import { adjacentMethodLine, toggleCase } from './textLogic';

const METHOD_KINDS = new Set([vscode.SymbolKind.Method, vscode.SymbolKind.Function, vscode.SymbolKind.Constructor]);

async function methodLines(document: vscode.TextDocument): Promise<number[]> {
  const symbols = await vscode.commands.executeCommand<(vscode.DocumentSymbol | vscode.SymbolInformation)[] | undefined>(
    'vscode.executeDocumentSymbolProvider',
    document.uri,
  );
  const lines: number[] = [];
  const visit = (items: readonly (vscode.DocumentSymbol | vscode.SymbolInformation)[]): void => {
    for (const symbol of items) {
      if (METHOD_KINDS.has(symbol.kind)) {
        lines.push('range' in symbol ? symbol.selectionRange.start.line : symbol.location.range.start.line);
      }
      if ('children' in symbol) {
        visit(symbol.children);
      }
    }
  };
  visit(symbols ?? []);
  return lines;
}

async function moveToMethod(direction: 'next' | 'previous'): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return;
  }
  const target = adjacentMethodLine(await methodLines(editor.document), editor.selection.active.line, direction);
  if (target === undefined) {
    return;
  }
  const position = new vscode.Position(target, editor.document.lineAt(target).firstNonWhitespaceCharacterIndex);
  editor.selection = new vscode.Selection(position, position);
  editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
}

async function toggleCaseCommand(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return;
  }
  const ranges = editor.selections.map((selection) =>
    selection.isEmpty ? editor.document.getWordRangeAtPosition(selection.active) : selection,
  );
  await editor.edit((edit) => {
    for (const range of ranges) {
      if (range) {
        edit.replace(range, toggleCase(editor.document.getText(range)));
      }
    }
  });
}

const LEXERS: Readonly<Record<string, Lexer>> = { java: 'java', csharp: 'csharp', typescript: 'ts', typescriptreact: 'ts', javascript: 'ts', javascriptreact: 'ts' };

/** Move Statement; plain Move Line in other languages, and where there is no whole statement to move. */
async function moveStatementCommand(direction: 'up' | 'down'): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const lexer = editor && LEXERS[editor.document.languageId];
  const { selection, document } = editor ?? {};
  if (editor && lexer && selection && document && editor.selections.length === 1) {
    // A selection that ends at the start of a line does not include it.
    const last = selection.end.line > selection.start.line && selection.end.character === 0 ? selection.end.line - 1 : selection.end.line;
    const result = moveStatement(document.getText().replace(/\r\n/g, '\n'), selection.start.line, last, direction, lexer);
    if (result) {
      const eol = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
      const range = new vscode.Range(result.start, 0, result.end, document.lineAt(result.end).text.length);
      const moved = (p: vscode.Position) => new vscode.Position(p.line + result.movedTo - result.movedFrom, Math.max(0, p.character + (p.character > 0 ? result.indentDelta : 0)));
      await editor.edit((edit) => edit.replace(range, result.lines.join(eol)));
      editor.selection = new vscode.Selection(moved(selection.anchor), moved(selection.active));
      editor.revealRange(editor.selection);
      return;
    }
  }
  await vscode.commands.executeCommand(direction === 'up' ? 'editor.action.moveLinesUpAction' : 'editor.action.moveLinesDownAction');
}

export function registerEditorCommands(): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand('unintellij.nextMethod', () => moveToMethod('next')),
    vscode.commands.registerCommand('unintellij.moveStatementUp', () => moveStatementCommand('up')),
    vscode.commands.registerCommand('unintellij.moveStatementDown', () => moveStatementCommand('down')),
    vscode.commands.registerCommand('unintellij.previousMethod', () => moveToMethod('previous')),
    vscode.commands.registerCommand('unintellij.toggleCase', toggleCaseCommand),
  ];
}
