import * as vscode from 'vscode';
import { anchorLine, Block, blockAt, changedBlocks } from './lineDiffLogic';
import { VcsService } from './vcsService';
import { changedWords, Span } from './wordDiffLogic';
import { t } from '../i18n/i18n';
import { CodeColors } from '../navigation/codeColors';
import type { Segment } from '../navigation/codeColorsLogic';

const COMMANDS = ['previous', 'next', 'rollback', 'showDiff', 'copyOriginal'] as const;
type Action = (typeof COMMANDS)[number];

const BUTTONS: Record<Action, [icon: string, title: string]> = {
  previous: ['arrow-up', 'Previous Change'],
  next: ['arrow-down', 'Next Change'],
  rollback: ['discard', 'Rollback'],
  showDiff: ['diff', 'Show Diff'],
  copyOriginal: ['copy', 'Copy Original Content'],
};

const CONTEXT = 'unintellij.changePopup';
/** What went and what came: translucent, to suit the dark and the light theme. */
const REMOVED = '#F8514940';
const ADDED = '#2EA04340';
/** Lines shown at most. */
const MAX_LINES = 300;

/** A file under Git compared with the last commit. */
interface Comparison {
  editor: vscode.TextEditor;
  before: vscode.TextDocument;
  blocks: Block[];
}

const lines = (document: vscode.TextDocument, start = 0, end = document.lineCount) => Array.from({ length: end - start }, (_, i) => document.lineAt(start + i).text);

/**
 * IntelliJ's popup on a changed block,: Previous, Next, Rollback, Show Diff and Copy, then what the last
 * commit has there, over the current lines. The words that differ are marked on both sides. It is an editor hover, the only thing VS Code lets an
 * extension float over the text.
 *
 * VS Code does not tell extensions about clicks on a change bar: it opens its own inline diff. That diff
 * shows up among the visible editors, where it is closed and replaced.
 */
export class ChangePopup implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[];
  private readonly colors: CodeColors;
  private readonly added = vscode.window.createTextEditorDecorationType({ backgroundColor: ADDED });
  /** Where the popup was opened: what is new is marked in the editor until it closes. */
  private shown: { editor: vscode.TextEditor; position: vscode.Position } | undefined;
  /** The content of the hover being opened; the hovers of the mouse get nothing. */
  private pending: { uri: string; position: vscode.Position; content: vscode.MarkdownString } | undefined;

  constructor(
    private readonly vcs: VcsService,
    extensionUri: vscode.Uri,
  ) {
    this.colors = new CodeColors(extensionUri);
    this.disposables = [
      this.colors,
      this.added,
      vscode.window.onDidChangeTextEditorSelection((e) => this.shown && !e.selections[0].active.isEqual(this.shown.position) && this.clear()),
      vscode.window.onDidChangeTextEditorVisibleRanges((e) => this.shown?.editor === e.textEditor && this.clear()),
      vscode.window.onDidChangeActiveTextEditor(() => this.clear()),
      vscode.workspace.onDidChangeTextDocument((e) => this.shown?.editor.document === e.document && e.contentChanges.length > 0 && this.clear()),
      vscode.commands.registerCommand('unintellij.change.close', () => this.close()),
      vscode.languages.registerHoverProvider({ scheme: 'file' }, { provideHover: (document, position) => this.hover(document, position) }),
      vscode.window.onDidChangeVisibleTextEditors((editors) => void this.replaceNativeDiff(editors)),
      ...COMMANDS.map((action) => vscode.commands.registerCommand(`unintellij.change.${action}`, (line?: number) => this.run(action, line))),
    ];
  }

  private hover(document: vscode.TextDocument, position: vscode.Position): vscode.Hover | undefined {
    const pending = this.pending;
    if (!pending || pending.uri !== document.uri.toString() || !pending.position.isEqual(position)) {
      return undefined;
    }
    this.pending = undefined;
    return new vscode.Hover(pending.content, new vscode.Range(position, position));
  }

  /** VS Code's inline diff is an editor on the committed version, in no column, over an editor on the file. */
  private async replaceNativeDiff(editors: readonly vscode.TextEditor[]): Promise<void> {
    const inline = editors.find((e) => e.viewColumn === undefined && e.document.uri.scheme === 'git');
    const editor = inline && editors.find((e) => e.viewColumn !== undefined && e.document.uri.scheme === 'file' && committedPath(inline.document.uri) === e.document.uri.path);
    if (editor) {
      await vscode.commands.executeCommand('closeQuickDiff');
      await this.run('open', editor.selection.active.line);
    }
  }

  private async compare(): Promise<Comparison | undefined> {
    const editor = vscode.window.activeTextEditor;
    const api = this.vcs.gitApi;
    if (!editor || !api || editor.document.uri.scheme !== 'file' || !api.getRepository(editor.document.uri)) {
      return undefined;
    }
    try {
      const before = await vscode.workspace.openTextDocument(api.toGitUri(editor.document.uri, 'HEAD'));
      return { editor, before, blocks: changedBlocks(lines(before), lines(editor.document)) };
    } catch {
      return undefined; // not in the last commit
    }
  }

  /** Runs an action on the block at `line` (at the caret without one). */
  private async run(action: Action | 'open', line?: number): Promise<void> {
    const found = await this.compare();
    const from = line ?? found?.editor.selection.active.line ?? 0;
    const index = found && blockAt(found.blocks, from);
    if (!found || index === undefined) {
      return;
    }
    const { editor, before, blocks } = found;
    const block = blocks[index];
    switch (action) {
      case 'open':
        return this.show(found, index);
      case 'next':
        return this.show(found, line === undefined ? wrap(blocks.findIndex((b) => anchorLine(b) > from), 0) : (index + 1) % blocks.length);
      case 'previous':
        return this.show(found, line === undefined ? wrap(blocks.filter((b) => anchorLine(b) < from).length - 1, blocks.length - 1) : (index + blocks.length - 1) % blocks.length);
      case 'rollback':
        await this.close();
        await editor.edit((edit) => replaceBlock(edit, editor.document, block, lines(before, block.oldStart, block.oldEnd)));
        return;
      case 'copyOriginal':
        await vscode.env.clipboard.writeText(lines(before, block.oldStart, block.oldEnd).join('\n'));
        void vscode.window.setStatusBarMessage(t('Original content copied'), 2000);
        return;
      case 'showDiff': {
        const uri = editor.document.uri;
        const commit = this.vcs.gitApi?.getRepository(uri)?.state.HEAD?.commit;
        const at = new vscode.Position(anchorLine(block), 0);
        await vscode.commands.executeCommand('vscode.diff', before.uri, uri, `${uri.path.split('/').pop()} (${commit ? `HEAD ${commit.slice(0, 8)}` : 'HEAD'} ↔ ${t('Your version')})`, {
          selection: new vscode.Range(at, at),
        } satisfies vscode.TextDocumentShowOptions);
      }
    }
  }

  private async show({ editor, before, blocks }: Comparison, index: number): Promise<void> {
    const block = blocks[index];
    const position = new vscode.Position(anchorLine(block), 0);
    const content = new vscode.MarkdownString('', true);
    content.isTrusted = { enabledCommands: COMMANDS.map((action) => `unintellij.change.${action}`) };
    const added = block.oldStart === block.oldEnd;
    const words = changedWords(lines(before, block.oldStart, block.oldEnd), lines(editor.document, block.newStart, block.newEnd));
    content.appendMarkdown(
      COMMANDS.filter((action) => !(added && action === 'copyOriginal'))
        .map((action) => {
          const [icon, title] = BUTTONS[action];
          return `[$(${icon})](command:unintellij.change.${action}?${encodeURIComponent(JSON.stringify([position.line]))} "${t(title)}")`;
        })
        .join('&nbsp;&nbsp;&nbsp;'),
    );
    if (!added) {
      content.supportHtml = true;
      content.appendMarkdown(`\n\n---\n\n${await this.toHtml(before, block, words.removed, editor)}`);
    }
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    this.clear();
    await vscode.commands.executeCommand('setContext', CONTEXT, true);
    this.shown = { editor, position };
    editor.setDecorations(
      this.added,
      words.added.flatMap((spans, i) => spans.map(([start, end]) => new vscode.Range(block.newStart + i, start, block.newStart + i, end))),
    );
    this.pending = { uri: editor.document.uri.toString(), position, content };
    await vscode.commands.executeCommand('editor.action.showHover', { focus: 'noAutoFocus' });
  }

  private async close(): Promise<void> {
    this.clear();
    await vscode.commands.executeCommand('editor.action.hideHover');
  }

  private clear(): void {
    if (this.shown) {
      this.shown.editor.setDecorations(this.added, []);
      this.shown = undefined;
      void vscode.commands.executeCommand('setContext', CONTEXT, false);
    }
  }

  /** The original lines in the editor's colors, `removed` marked. */
  private async toHtml(before: vscode.TextDocument, block: Block, removed: readonly Span[][], editor: vscode.TextEditor): Promise<string> {
    const numbers = Array.from({ length: Math.min(block.oldEnd - block.oldStart, MAX_LINES) }, (_, i) => block.oldStart + i);
    const uri = before.uri.toString();
    const colored = await this.colors.colorize(new Map([[uri, { uri: before.uri, lines: new Set(numbers) }]]));
    const tab = ' '.repeat(Number(editor.options.tabSize) || 4);
    const html = numbers.map((line, i) => {
      const { indent, segments } = colored.get(`${uri}#${line}`) ?? { indent: 0, segments: [{ text: before.lineAt(line).text }] };
      return `${before.lineAt(line).text.slice(0, indent).replace(/\t/g, tab)}${segmentsHtml(segments, indent, removed[i])}`;
    });
    return `<pre>${html.join('\n').replace(/\n$/, '\n ')}${numbers.length < block.oldEnd - block.oldStart ? '\n…' : ''}</pre>`;
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

/** The path in the working tree of a `git:` document: its own may end with an extra `.git`. */
const committedPath = (uri: vscode.Uri) => uri.path.replace(/\.git$/, '');

/** A line of code from character `at`, the characters of `marks` on red. VS Code lets no other style than colors through. */
function segmentsHtml(segments: readonly Segment[], at: number, marks: readonly Span[]): string {
  const escape = (text: string) => text.replace(/[&<>$]/g, (c) => `&#${c.charCodeAt(0)};`); // $: not the start of an icon
  let html = '';
  for (const { text, color, bold, italic } of segments) {
    const end = at + text.length;
    const cuts = [at, ...marks.flat().filter((cut) => cut > at && cut < end), end];
    for (let i = 0; i + 1 < cuts.length; i++) {
      const marked = marks.some(([from, to]) => from <= cuts[i] && cuts[i] < to);
      let piece = escape(text.slice(cuts[i] - at, cuts[i + 1] - at));
      piece = italic ? `<em>${piece}</em>` : piece;
      piece = bold ? `<strong>${piece}</strong>` : piece;
      html += `<span style="${color ? `color:${color};` : ''}${marked ? `background-color:${REMOVED};` : ''}">${piece}</span>`;
    }
    at = end;
  }
  return html;
}

const wrap = (index: number, otherwise: number) => (index === -1 ? otherwise : index);

/** Puts the original lines back in place of a block, line breaks included. */
function replaceBlock(edit: vscode.TextEditorEdit, document: vscode.TextDocument, block: Block, original: readonly string[]): void {
  const eol = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
  const text = original.join(eol);
  if (block.newStart === block.newEnd) {
    // Lines were removed here.
    if (block.newStart < document.lineCount) {
      edit.insert(new vscode.Position(block.newStart, 0), text + eol);
    } else {
      edit.insert(document.lineAt(document.lineCount - 1).range.end, eol + text);
    }
  } else if (original.length > 0) {
    edit.replace(new vscode.Range(new vscode.Position(block.newStart, 0), document.lineAt(block.newEnd - 1).range.end), text);
  } else if (block.newEnd < document.lineCount) {
    edit.delete(new vscode.Range(block.newStart, 0, block.newEnd, 0));
  } else {
    const start = block.newStart > 0 ? document.lineAt(block.newStart - 1).range.end : new vscode.Position(0, 0);
    edit.delete(new vscode.Range(start, document.lineAt(document.lineCount - 1).range.end));
  }
}
