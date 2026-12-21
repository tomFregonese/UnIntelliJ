import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { javaScope } from './javaScope';
import { importEdit, LiveTemplate, templatesAt } from './javaTemplates';

interface Applicable {
  template: LiveTemplate;
  body: string;
  range: vscode.Range;
  imports: vscode.TextEdit[];
}

function applicable(document: vscode.TextDocument, position: vscode.Position): Applicable[] {
  // `else-if` is the only name with a dash.
  const word = document.getWordRangeAtPosition(position, /else-\w*|[\w$]+/);
  const range = new vscode.Range(word?.start ?? position, position);
  const scope = javaScope(document.getText(new vscode.Range(new vscode.Position(0, 0), range.start)));
  const text = document.getText();
  return templatesAt(scope).map((template) => ({
    template,
    body: template.body(scope),
    range,
    imports: (template.imports ?? []).flatMap((name) => {
      const edit = importEdit(text, name);
      return edit ? [vscode.TextEdit.insert(document.positionAt(edit.offset), document.eol === vscode.EndOfLine.CRLF ? edit.text.replace(/\n/g, '\r\n') : edit.text)] : [];
    }),
  }));
}

/** IntelliJ's live templates for Java: `sout`, `iter`, `psvm`… in completion and Insert Live Template. */
export function registerLiveTemplates(): vscode.Disposable[] {
  return [
    vscode.languages.registerCompletionItemProvider({ language: 'java' }, {
      provideCompletionItems: (document, position) =>
        applicable(document, position).map(({ template, body, range, imports }) => {
          const item = new vscode.CompletionItem({ label: template.name, description: t(template.description) }, vscode.CompletionItemKind.Snippet);
          item.insertText = new vscode.SnippetString(body);
          item.range = range;
          item.additionalTextEdits = imports;
          item.documentation = new vscode.MarkdownString().appendCodeblock(preview(body), 'java');
          return item;
        }),
    }),
    vscode.commands.registerCommand('unintellij.insertLiveTemplate', insertLiveTemplate),
  ];
}

/** The body as it will be inserted, without the marks of its fields. */
function preview(body: string): string {
  const defaults = new Map<string, string>();
  const filled = body.replace(/\$\{(\d+):((?:\\.|[^}\\])*)\}/g, (_, index: string, text: string) => (defaults.set(index, text), text));
  return filled.replace(/(?<!\\)\$(\d+)/g, (_, index: string) => defaults.get(index) ?? '').replace(/\\([\\$}])/g, '$1');
}

/** Ctrl+J: the templates that fit at the caret; VS Code's own snippets stay one entry away. */
async function insertLiveTemplate(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  const templates = editor?.document.languageId === 'java' ? applicable(editor.document, editor.selection.active) : [];
  if (!editor || templates.length === 0) {
    await vscode.commands.executeCommand('editor.action.showSnippets');
    return;
  }
  const others: vscode.QuickPickItem = { label: t('Other Snippets…'), alwaysShow: true };
  const items = templates.map((a) => ({ label: a.template.name, description: t(a.template.description), a }));
  const picked = await vscode.window.showQuickPick<vscode.QuickPickItem & { a?: Applicable }>([...items, others], { placeHolder: t('Insert Live Template…'), matchOnDescription: true });
  if (!picked) {
    return;
  }
  if (!picked.a) {
    await vscode.commands.executeCommand('editor.action.showSnippets');
    return;
  }
  const { body, range, imports } = picked.a;
  const before = editor.document.lineCount;
  if (imports.length > 0) {
    await editor.edit((edit) => imports.forEach((i) => edit.insert(i.range.start, i.newText)));
  }
  const added = editor.document.lineCount - before;
  await editor.insertSnippet(new vscode.SnippetString(body), range.with(range.start.translate(added), range.end.translate(added)));
}
