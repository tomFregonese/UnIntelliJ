import * as vscode from 'vscode';
import { INTEGRATIONS } from '../integrations';
import { javaScope } from './javaScope';
import { importEdit } from './javaTemplates';
import { AppliedPostfix, PostfixLanguage, postfixTemplates } from './postfixLogic';

/** Those the Java extension offers under the same name, with types it knows better. */
const JAVA_EXTENSION = new Set(['assert', 'cast', 'else', 'for', 'format', 'if', 'not', 'null', 'opt', 'par', 'throw', 'var', 'while']);

function fromJavaExtension(document: vscode.TextDocument): boolean {
  return !!vscode.extensions.getExtension(INTEGRATIONS.java.extensionId)?.isActive && vscode.workspace.getConfiguration('java', document).get('completion.postfix.enabled', true);
}

function complete(document: vscode.TextDocument, position: vscode.Position, language: PostfixLanguage): vscode.CompletionItem[] {
  const typed = /(?<![.?])\.([\w$]*)$/.exec(document.lineAt(position).text.slice(0, position.character));
  if (!typed) {
    return [];
  }
  const word = new vscode.Range(position.translate(0, -typed[1].length), position);
  const dot = word.start.translate(0, -1);
  const text = document.getText();
  const before = text.slice(0, document.offsetAt(dot)).replace(/\r\n/g, '\n');
  const templates = postfixTemplates(before, language, language === 'java' ? (offset) => javaScope(before.slice(0, offset)) : undefined);
  const skipped = language === 'java' && fromJavaExtension(document) ? JAVA_EXTENSION : undefined;
  return templates.filter((a) => !skipped?.has(a.template.name)).map((applied) => item(document, applied, word, dot, text, before));
}

function item(document: vscode.TextDocument, { template, start, body }: AppliedPostfix, word: vscode.Range, dot: vscode.Position, text: string, before: string): vscode.CompletionItem {
  const item = new vscode.CompletionItem({ label: template.name, description: template.example }, vscode.CompletionItemKind.Snippet);
  item.insertText = new vscode.SnippetString(body);
  item.range = word;
  // After the members of the object, like in IntelliJ.
  item.sortText = `\uffff${template.name}`;
  const crlf = document.eol === vscode.EndOfLine.CRLF;
  const lines = before.slice(0, start).split('\n');
  const from = new vscode.Position(lines.length - 1, lines.at(-1)!.length);
  item.additionalTextEdits = [
    vscode.TextEdit.delete(new vscode.Range(from, dot.translate(0, 1))),
    ...(template.imports ?? []).flatMap((name) => {
      const edit = importEdit(text, name);
      return edit ? [vscode.TextEdit.insert(document.positionAt(edit.offset), crlf ? edit.text.replace(/\n/g, '\r\n') : edit.text)] : [];
    }),
  ];
  return item;
}

/** IntelliJ's postfix completion for Java, TypeScript and JavaScript: `users.for`, `value.nn`, `call().const`… */
export function registerPostfixCompletion(): vscode.Disposable {
  const provider = (language: PostfixLanguage): vscode.CompletionItemProvider => ({ provideCompletionItems: (document, position) => complete(document, position, language) });
  return vscode.Disposable.from(
    vscode.languages.registerCompletionItemProvider({ language: 'java' }, provider('java'), '.'),
    vscode.languages.registerCompletionItemProvider(['typescript', 'typescriptreact', 'javascript', 'javascriptreact'], provider('ts'), '.'),
  );
}
