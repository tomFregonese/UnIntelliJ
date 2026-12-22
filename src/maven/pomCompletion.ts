import * as vscode from 'vscode';
import { mavenRepository, readRepository } from './localRepository';
import { Artifact, pomContext, suggest } from './pomCompletionLogic';

/** How long the list of artifacts is used before the repository is read again. */
const FRESH_MS = 60_000;

/** Completion of groupId, artifactId and version in a pom.xml, from the local repository only: no network. */
export class PomCompletion implements vscode.CompletionItemProvider {
  private artifacts: Promise<Artifact[]> | undefined;
  private readAt = 0;

  static register(): vscode.Disposable {
    return vscode.languages.registerCompletionItemProvider({ scheme: 'file', pattern: '**/pom.xml' }, new PomCompletion(), '>', '.', '-');
  }

  private repository(): Promise<Artifact[]> {
    if (!this.artifacts || Date.now() - this.readAt > FRESH_MS) {
      const reading = readRepository(mavenRepository());
      this.readAt = Date.now();
      // The former list answers while the repository is read again.
      const former = this.artifacts;
      this.artifacts = former ?? reading;
      void reading.then(() => (this.artifacts = reading));
    }
    return this.artifacts;
  }

  async provideCompletionItems(document: vscode.TextDocument, position: vscode.Position): Promise<vscode.CompletionItem[]> {
    const text = document.getText();
    const context = pomContext(text, document.offsetAt(position));
    if (!context) {
      return [];
    }
    const range = new vscode.Range(document.positionAt(context.start), document.positionAt(context.end));
    const tag = document.positionAt(context.tagStart);
    const eol = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
    const before = document.lineAt(tag.line).text.slice(0, tag.character);
    return suggest(context, await this.repository()).map((suggestion, i) => {
      const kind = context.element === 'version' ? vscode.CompletionItemKind.Value : vscode.CompletionItemKind.Module;
      const item = new vscode.CompletionItem({ label: suggestion.value, description: suggestion.detail }, kind);
      item.range = range;
      item.sortText = String(i).padStart(6, '0');
      if (suggestion.groupId) {
        item.additionalTextEdits = [vscode.TextEdit.insert(tag, `<groupId>${suggestion.groupId}</groupId>${before.trim() ? '' : eol + before}`)];
      }
      return item;
    });
  }
}
