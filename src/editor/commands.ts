import * as vscode from 'vscode';
import type { Lexer } from '../indexing/lexer';
import { completeStatement } from './completeStatementLogic';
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

/** Languages whose statements end with a semicolon and whose blocks have braces. */
const STATEMENT_LEXERS: Readonly<Record<string, Lexer>> = { java: 'java', csharp: 'csharp', typescript: 'ts', typescriptreact: 'ts', javascript: 'ts', javascriptreact: 'ts' };

/** IntelliJ's Complete Current Statement; on a line that is complete already, a new line. */
async function completeStatementCommand(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const lexer = editor && STATEMENT_LEXERS[editor.document.languageId];
  if (editor && lexer) {
    const { document, options } = editor;
    const line = editor.selection.active.line;
    const unit = options.insertSpaces ? ' '.repeat(Number(options.indentSize ?? options.tabSize)) : '\t';
    const completion = completeStatement(document.getText().replace(/\r\n/g, '\n'), line, lexer, unit);
    if (completion) {
      const at = new vscode.Position(line, completion.column);
      await editor.edit((edit) => edit.insert(at, completion.text));
      // Counted in lines and columns: the document may use CRLF.
      const before = completion.text.slice(0, completion.caret).split('\n');
      const past = completion.caret - completion.text.length; // After the semicolon that was there.
      const caret = new vscode.Position(line + before.length - 1, (before.length === 1 ? at.character : 0) + before.at(-1)!.length + Math.max(0, past));
      editor.selection = new vscode.Selection(caret, caret);
      return;
    }
  }
  await vscode.commands.executeCommand('editor.action.insertLineAfter');
}

/** VS Code hides its Breakpoints view while there is none: the Debug tool window opens in any case. */
async function viewBreakpoints(): Promise<void> {
  await vscode.commands.executeCommand('workbench.view.debug');
  await vscode.commands.executeCommand('workbench.debug.action.focusBreakpointsView');
}

/** Edits the breakpoint of the caret's line; without one, shows them all. */
async function editBreakpoint(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const onLine = vscode.debug.breakpoints.some(
    (b) =>
      b instanceof vscode.SourceBreakpoint &&
      b.location.uri.toString() === editor?.document.uri.toString() &&
      b.location.range.start.line === editor.selection.active.line,
  );
  await (onLine ? vscode.commands.executeCommand('editor.debug.action.editBreakpoint') : viewBreakpoints());
}

export function registerEditorCommands(): vscode.Disposable[] {
  return [
    vscode.commands.registerCommand('unintellij.nextMethod', () => moveToMethod('next')),
    vscode.commands.registerCommand('unintellij.previousMethod', () => moveToMethod('previous')),
    vscode.commands.registerCommand('unintellij.completeStatement', completeStatementCommand),
    vscode.commands.registerCommand('unintellij.toggleCase', toggleCaseCommand),
    vscode.commands.registerCommand('unintellij.viewBreakpoints', viewBreakpoints),
    vscode.commands.registerCommand('unintellij.editBreakpoint', editBreakpoint),
  ];
}
