import { promises as fs } from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { Located, pickLocations } from '../navigation/usages';
import { openLocation } from '../search/searchEverywhere';
import { BEAN_PATTERN, BeanGraph, FilePlace, JavaFile, javaFile, Link } from './beansLogic';
import { sourceFiles } from './javaFiles';

const LINES_CONTEXT = 'unintellij.springLines';
/** Links listed when hovering a name; the command lists them all. */
const MAX_HOVER = 10;

const isJava = (document: vscode.TextDocument): boolean => document.uri.scheme === 'file' && document.uri.fsPath.endsWith('.java');

const located = (place: FilePlace): Located => {
  const uri = vscode.Uri.file(place.file);
  return { uri, path: uri.toString(), start: { line: place.line, character: place.character }, end: { line: place.line, character: place.character + place.name.length } };
};

/**
 * IntelliJ Ultimate's gutter icons between a Spring bean and the places it is injected into. VS Code
 * gives no click on a gutter icon to extensions: the links are in the hover of the name, in the menu
 * of the line number and in the Go to Bean or Injection Points command.
 */
export class SpringBeans implements vscode.Disposable {
  private readonly files = new Map<string, { modified: number; java: JavaFile }>();
  private graph = new BeanGraph(new Map());
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private again = false;
  private readonly icons: Record<Link['kind'], vscode.TextEditorDecorationType>;
  private readonly disposables: vscode.Disposable[];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly log: vscode.LogOutputChannel,
  ) {
    const icon = (name: string) => vscode.window.createTextEditorDecorationType({ gutterIconPath: vscode.Uri.joinPath(extensionUri, 'media', 'spring', `${name}.svg`), gutterIconSize: 'contain' });
    this.icons = { bean: icon('bean'), injection: icon('injection') };
    const watcher = vscode.workspace.createFileSystemWatcher('**/*.java');
    this.disposables = [
      this.icons.bean,
      this.icons.injection,
      watcher,
      watcher.onDidCreate(() => this.refreshSoon()),
      watcher.onDidChange(() => this.refreshSoon()),
      watcher.onDidDelete(() => this.refreshSoon()),
      vscode.window.onDidChangeVisibleTextEditors(() => (this.files.size > 0 ? this.show() : this.refreshSoon(0))),
      vscode.window.onDidChangeActiveTextEditor(() => this.setLines()),
      vscode.workspace.onDidChangeTextDocument((e) => isJava(e.document) && e.contentChanges.length > 0 && this.refreshSoon()),
      vscode.commands.registerCommand('unintellij.gotoBean', (line?: { lineNumber: number }) => this.goto(line?.lineNumber)),
    ];
    this.refreshSoon(0);
  }

  private refreshSoon(delay = 800): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh(), delay);
  }

  /** Reads what changed since the last time. Only while a Java file is on screen; one read at a time. */
  private async refresh(): Promise<void> {
    if (!vscode.window.visibleTextEditors.some((e) => isJava(e.document))) {
      return;
    }
    if (this.running) {
      this.again = true;
      return;
    }
    this.running = this.read().catch((error: unknown) => this.log.warn(`Spring beans: ${String(error)}`));
    await this.running;
    this.running = undefined;
    if (this.again) {
      this.again = false;
      this.refreshSoon();
    }
  }

  private async read(): Promise<void> {
    const found = new Set(await sourceFiles(['java'], BEAN_PATTERN));
    if (found.size === 0) {
      this.files.clear();
      this.graph = new BeanGraph(new Map());
      this.show();
      return;
    }
    const all = new Map<string, string[]>();
    for (const file of await sourceFiles(['java'])) {
      const name = path.basename(file, '.java');
      all.set(name, [...(all.get(name) ?? []), file]);
    }
    const files = new Map<string, JavaFile>();
    // The files of the beans, then those of their parents, which may have parents too.
    for (let wanted = [...found]; wanted.length > 0; ) {
      const read = await Promise.all(wanted.map(async (file) => [file, await this.parse(file)] as const));
      read.forEach(([file, java]) => files.set(file, java));
      this.graph = new BeanGraph(files);
      wanted = [...this.graph.missing()].flatMap((name) => all.get(name) ?? []).filter((file) => !files.has(file));
    }
    for (const file of this.files.keys()) {
      if (!files.has(file)) {
        this.files.delete(file);
      }
    }
    this.show();
  }

  private async parse(file: string): Promise<JavaFile> {
    const open = vscode.workspace.textDocuments.find((d) => d.isDirty && d.uri.scheme === 'file' && d.uri.fsPath === file);
    if (open) {
      return javaFile(open.getText());
    }
    try {
      const modified = (await fs.stat(file)).mtimeMs;
      const known = this.files.get(file);
      if (known?.modified === modified) {
        return known.java;
      }
      const java = javaFile(await fs.readFile(file, 'utf8'));
      this.files.set(file, { modified, java });
      return java;
    } catch {
      return javaFile(''); // Deleted meanwhile.
    }
  }

  private linksOf(document: vscode.TextDocument): Link[] {
    return isJava(document) ? (this.graph.links.get(document.uri.fsPath) ?? []).filter((link) => link.targets.length > 0) : [];
  }

  private show(): void {
    for (const editor of vscode.window.visibleTextEditors) {
      const links = this.linksOf(editor.document);
      for (const kind of ['bean', 'injection'] as const) {
        editor.setDecorations(
          this.icons[kind],
          links.filter((link) => link.kind === kind).map((link) => ({ range: new vscode.Range(link.line, link.character, link.line, link.character + link.name.length), hoverMessage: this.hover(link) })),
        );
      }
    }
    this.setLines();
  }

  /** The lines whose number has Go to Bean or Injection Points in its menu (1-based, like the menu's own line). */
  private setLines(): void {
    const editor = vscode.window.activeTextEditor;
    void vscode.commands.executeCommand('setContext', LINES_CONTEXT, editor ? this.linksOf(editor.document).map((link) => link.line + 1) : []);
  }

  private hover(link: Link): vscode.MarkdownString {
    const text = new vscode.MarkdownString(link.kind === 'bean' ? t('Injected into:') : t('Spring bean:'));
    for (const place of link.targets.slice(0, MAX_HOVER)) {
      text.appendMarkdown(`\n- [${path.basename(place.file, '.java')}.${place.name}](${vscode.Uri.file(place.file).toString()}#L${place.line + 1},${place.character + 1})`);
    }
    if (link.targets.length > MAX_HOVER) {
      text.appendMarkdown(`\n- ${t('{0} more', link.targets.length - MAX_HOVER)}`);
    }
    return text;
  }

  /** `lineNumber`: the 1-based line of the menu; the caret's otherwise. */
  private async goto(lineNumber?: number): Promise<void> {
    const editor = vscode.window.activeTextEditor;
    const line = lineNumber === undefined ? editor?.selection.active.line : lineNumber - 1;
    const links = editor ? this.linksOf(editor.document).filter((link) => link.line === line) : [];
    const spots = links.flatMap((link) => link.targets).map(located);
    if (spots.length === 0) {
      void vscode.window.showInformationMessage(t('No Spring bean or injection point on this line.'));
    } else if (spots.length === 1) {
      const [{ uri, start, end }] = spots;
      await openLocation(uri, false, new vscode.Position(start.line, start.character), end.character - start.character);
    } else {
      await pickLocations(this.extensionUri, spots, links[0].kind === 'bean' ? t('Injection points of {0}', links[0].name) : t('Spring beans for {0}', links.map((link) => link.name).join(', ')));
    }
  }

  dispose(): void {
    clearTimeout(this.timer);
    this.disposables.forEach((d) => d.dispose());
  }
}
