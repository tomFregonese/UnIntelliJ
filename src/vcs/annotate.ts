import { spawn } from 'node:child_process';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { language, t } from '../i18n/i18n';
import { ages, AGES, annotations, BlamedCommit, editLines, LineCommits, parseBlame } from './annotateLogic';
import { showGitError } from './gitErrors';
import { VcsService } from './vcsService';

const CONTEXT = 'unintellij.annotated';
/** The bluer, the more recent, as in IntelliJ. */
const OPACITY = [0.04, 0.1, 0.17, 0.25, 0.34];

/** IntelliJ's Annotate: beside each line, the date and the author of its last commit. */
export class Annotate implements vscode.Disposable {
  /** Annotated documents, by URI, with the commit of each of their lines. */
  private readonly files = new Map<string, LineCommits>();
  private readonly disposables: vscode.Disposable[] = [];
  private readonly decoration = vscode.window.createTextEditorDecorationType({ rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed });
  private head: string | undefined;

  constructor(
    private readonly vcs: VcsService,
    private readonly log: vscode.LogOutputChannel,
  ) {
    this.head = vcs.repository?.state.HEAD?.commit;
    this.disposables.push(
      this.decoration,
      vscode.commands.registerCommand('unintellij.annotate', (at?: { uri?: vscode.Uri }) => this.toggle(at?.uri)),
      vscode.commands.registerCommand('unintellij.closeAnnotations', (at?: { uri?: vscode.Uri }) => this.toggle(at?.uri)),
      vscode.window.onDidChangeVisibleTextEditors((editors) => editors.forEach((e) => this.render(e))),
      vscode.window.onDidChangeActiveTextEditor(() => this.updateContext()),
      vscode.workspace.onDidChangeTextDocument((e) => this.onEdit(e)),
      vscode.workspace.onDidSaveTextDocument((d) => this.files.has(d.uri.toString()) && void this.refresh(d)),
      vscode.workspace.onDidCloseTextDocument((d) => this.files.delete(d.uri.toString())),
      vcs.onDidChange(() => this.onRepositoryChange()),
    );
  }

  /** The commit of each line of an annotated file (exported state for tests). */
  annotated(uri: vscode.Uri): LineCommits | undefined {
    return this.files.get(uri.toString());
  }

  private async toggle(uri?: vscode.Uri): Promise<void> {
    const document = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri?.toString()) ?? vscode.window.activeTextEditor?.document;
    if (!document) {
      return;
    }
    if (this.files.delete(document.uri.toString())) {
      this.show(document);
      return;
    }
    if (document.uri.scheme !== 'file') {
      void vscode.window.showInformationMessage(t('Only files of the project can be annotated.'));
      return;
    }
    try {
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: t('Annotating {0}', path.basename(document.fileName)) }, async () => {
        this.files.set(document.uri.toString(), await this.blame(document));
      });
      this.show(document);
    } catch (error) {
      void showGitError(error, this.log);
    }
  }

  /** `git blame` of the text as it is in the editor: git reads what is not saved yet from its input. */
  private blame(document: vscode.TextDocument): Promise<LineCommits> {
    const git = this.vcs.gitApi?.git.path;
    if (!git) {
      return Promise.reject(new Error(t('The built-in Git extension is disabled.')));
    }
    const { dir, base } = path.parse(document.fileName);
    const args = ['blame', '--porcelain', '-w', ...(document.isDirty ? ['--contents', '-'] : []), '--', base];
    return new Promise((resolve, reject) => {
      const child = spawn(git, args, { cwd: dir, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } });
      const out: Buffer[] = [];
      let errors = '';
      child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => (errors += chunk.toString()));
      child.on('error', reject);
      child.on('close', (code) => (code === 0 ? resolve(parseBlame(Buffer.concat(out).toString('utf8'))) : reject(new Error(errors.trim() || `git blame: ${code}`))));
      // Git may stop before reading its input (a file it does not know).
      child.stdin.on('error', () => undefined);
      child.stdin.end(document.isDirty ? document.getText() : '');
    });
  }

  private async refresh(document: vscode.TextDocument): Promise<void> {
    const { version } = document;
    try {
      const lines = await this.blame(document);
      // Closed or edited meanwhile: the next save blames again.
      if (this.files.has(document.uri.toString()) && document.version === version) {
        this.files.set(document.uri.toString(), lines);
        this.show(document);
      }
    } catch (error) {
      this.log.warn(`Annotate: ${String(error)}`);
    }
  }

  private onEdit({ document, contentChanges }: vscode.TextDocumentChangeEvent): void {
    const before = this.files.get(document.uri.toString());
    let lines = before;
    if (!before || !lines || contentChanges.length === 0) {
      return;
    }
    // From the end of the document to its start: the positions of the changes left stay right.
    for (const { range, text } of [...contentChanges].sort((a, b) => b.rangeOffset - a.rangeOffset)) {
      lines = editLines(lines, range.start.line, range.end.line, text);
    }
    const after = lines;
    // Typing on a line already changed: nothing to draw again.
    if (after.length !== before.length || after.some((commit, i) => commit !== before[i])) {
      this.files.set(document.uri.toString(), after);
      this.show(document);
    }
  }

  private onRepositoryChange(): void {
    const head = this.vcs.repository?.state.HEAD?.commit;
    if (head !== this.head) {
      this.head = head;
      vscode.workspace.textDocuments.filter((d) => this.files.has(d.uri.toString())).forEach((d) => void this.refresh(d));
    }
  }

  private show(document: vscode.TextDocument): void {
    vscode.window.visibleTextEditors.filter((e) => e.document === document).forEach((e) => this.render(e));
    this.updateContext();
  }

  private updateContext(): void {
    const uri = vscode.window.activeTextEditor?.document.uri.toString();
    void vscode.commands.executeCommand('setContext', CONTEXT, uri !== undefined && this.files.has(uri));
  }

  private render(editor: vscode.TextEditor): void {
    const lines = this.files.get(editor.document.uri.toString());
    if (!lines) {
      editor.setDecorations(this.decoration, []);
      return;
    }
    const format = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: '2-digit', day: '2-digit' });
    // The last line of a file ending with a line break is empty, and unknown to git.
    const all = [...lines, ...new Array<undefined>(Math.max(0, editor.document.lineCount - lines.length)).fill(undefined)];
    const { texts, width } = annotations(all, (seconds) => format.format(seconds * 1000));
    const age = ages(lines);
    editor.setDecorations(
      this.decoration,
      all.slice(0, editor.document.lineCount).map((commit, line) => {
        const background = (rgb: string) => commit && `rgba(${rgb}, ${OPACITY[age.get(commit.hash) ?? AGES - 1]})`;
        return {
          range: new vscode.Range(line, 0, line, 0),
          hoverMessage: commit && this.hover(commit),
          renderOptions: {
            before: { contentText: texts[line], width: `${width + 1}ch`, margin: '0 1ch 0 0', color: new vscode.ThemeColor('editorCodeLens.foreground') },
            dark: { before: { backgroundColor: background('84, 138, 247') } },
            light: { before: { backgroundColor: background('53, 116, 240') } },
          },
        };
      }),
    );
  }

  private hover(commit: BlamedCommit): vscode.MarkdownString {
    const text = new vscode.MarkdownString();
    text.isTrusted = { enabledCommands: ['unintellij.git.showCommit'] };
    text.appendText(commit.subject);
    text.appendMarkdown('\n\n');
    text.appendText(`${commit.author}, ${new Date(commit.date * 1000).toLocaleString(language())}`);
    text.appendMarkdown(`\n\n[${t('Show Commit in Git Log')} ${commit.hash.slice(0, 8)}](command:unintellij.git.showCommit?${encodeURIComponent(JSON.stringify([commit.hash]))})`);
    return text;
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
