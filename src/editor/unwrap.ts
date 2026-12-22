import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import type { Lexer } from '../indexing/lexer';
import { Span, unwrapCode, UnwrapOption, unwrapTags } from './unwrapLogic';

const LEXERS: Readonly<Record<string, Lexer>> = { java: 'java', csharp: 'csharp', typescript: 'ts', typescriptreact: 'ts', javascript: 'ts', javascriptreact: 'ts' };
const TAGS: Readonly<Record<string, 'html' | 'xml'>> = { html: 'html', vue: 'html', xml: 'xml' };

/** Unwrap/Remove: the actions possible at the caret, each showing what it is about. */
export function registerUnwrap(): vscode.Disposable {
  const highlight = vscode.window.createTextEditorDecorationType({ backgroundColor: new vscode.ThemeColor('editor.selectionHighlightBackground') });
  return vscode.Disposable.from(
    highlight,
    vscode.commands.registerCommand('unintellij.unwrap', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        return;
      }
      const { document } = editor;
      const options = optionsAt(editor);
      if (options.length === 0) {
        void vscode.window.setStatusBarMessage(t('Nothing to unwrap here'), 3000);
        return;
      }
      const { version } = document;
      const visible = editor.visibleRanges[0];
      const chosen = await vscode.window.showQuickPick(
        options.map((option) => ({ label: option.label, description: document.lineAt(option.target.start.line).text.trim(), option })),
        {
          title: t('Choose the Statement to Unwrap/Remove'),
          onDidSelectItem: (item) => {
            const range = rangeOf((item as unknown as { option: UnwrapOption }).option.target);
            editor.setDecorations(highlight, [range]);
            editor.revealRange(new vscode.Range(range.start, range.start));
          },
        },
      );
      editor.setDecorations(highlight, []);
      if (!chosen || document.version !== version) {
        editor.revealRange(visible, vscode.TextEditorRevealType.AtTop);
        return;
      }
      const { range, text, caret } = chosen.option;
      const eol = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
      await editor.edit((edit) => edit.replace(rangeOf(range), text.replace(/\n/g, eol)));
      const position = new vscode.Position(caret.line, caret.col);
      editor.selection = new vscode.Selection(position, position);
      editor.revealRange(editor.selection);
    }),
  );
}

function optionsAt({ document, selection }: vscode.TextEditor): UnwrapOption[] {
  const text = document.getText().replace(/\r\n/g, '\n');
  const caret = { line: selection.active.line, col: selection.active.character };
  const lexer = LEXERS[document.languageId];
  const tags = TAGS[document.languageId];
  return lexer ? unwrapCode(text, caret, lexer) : tags ? unwrapTags(text, caret, tags) : [];
}

const rangeOf = ({ start, end }: Span): vscode.Range => new vscode.Range(start.line, start.col, end.line, end.col);
