import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { isTestPath } from '../navigation/usagesLogic';
import { Place, TestMethod, testMethodAt } from './testMethodLogic';

const LANGUAGES = ['java', 'typescript', 'javascript', 'typescriptreact', 'javascriptreact'];
const KIND = vscode.CodeActionKind.Source.append('generate.testMethod');

const position = ({ line, col }: Place): vscode.Position => new vscode.Position(line, col);

function testMethod(document: vscode.TextDocument, caret: vscode.Position): TestMethod | undefined {
  const options = vscode.window.activeTextEditor?.options;
  const unit = options?.insertSpaces === false ? '\t' : ' '.repeat(Number(options?.indentSize) || 4);
  return LANGUAGES.includes(document.languageId) && isTestPath(document.uri.path)
    ? testMethodAt(document.getText(), document.languageId === 'java' ? 'java' : 'script', { line: caret.line, col: caret.character }, unit)
    : undefined;
}

async function generateTestMethod(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const test = editor && testMethod(editor.document, editor.selection.active);
  if (!test) {
    void vscode.window.showInformationMessage(t('Place the caret in a test class or a test file.'));
    return;
  }
  const inserted = test.import;
  if (inserted) {
    await editor.edit((edit) => edit.insert(new vscode.Position(inserted.line, 0), inserted.text), { undoStopBefore: true, undoStopAfter: false });
  }
  const added = inserted ? inserted.text.split('\n').length - 1 : 0;
  const range = new vscode.Range(position(test.start).translate(added), position(test.end).translate(added));
  // The indentation is already in the snippet.
  await editor.insertSnippet(new vscode.SnippetString(test.snippet), range, { undoStopBefore: !inserted, undoStopAfter: true, keepWhitespace: true });
}

/** Generate › Test Method (Alt+Insert, in test files), among the source actions of the language. */
export function registerTestMethod(): vscode.Disposable {
  return vscode.Disposable.from(
    vscode.commands.registerCommand('unintellij.generateTestMethod', generateTestMethod),
    vscode.languages.registerCodeActionsProvider(
      LANGUAGES,
      {
        provideCodeActions: (document, range, context) => {
          // Only for the Generate menu, not at each move of the caret.
          if (!context.only?.intersects(KIND) || !testMethod(document, range.start)) {
            return [];
          }
          const action = new vscode.CodeAction(t('Test Method'), KIND);
          action.command = { command: 'unintellij.generateTestMethod', title: action.title };
          return [action];
        },
      },
      { providedCodeActionKinds: [KIND] },
    ),
  );
}
