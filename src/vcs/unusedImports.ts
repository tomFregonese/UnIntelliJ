import * as path from 'path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { VcsService } from './vcsService';
import { importDeclarations, isUnusedImport, summarize } from './unusedImportsLogic';

/**
 * Status bar indicator of the unused imports in the files changed in Git (the ones about to be committed),
 * with a click that cleans them. It reads what the language servers already found, so nothing is analyzed here:
 * the Java server reports the whole project, the TypeScript and Angular servers the open files only.
 * The click is the only moment the servers work for it, and nothing is cleaned without the user's choice.
 */
export class UnusedImports implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private readonly disposables: vscode.Disposable[] = [];
  /** Unused imports per changed file (full path), kept up to date from the diagnostics that change. */
  private readonly counts = new Map<string, number>();
  private timer: NodeJS.Timeout | undefined;
  private pending = new Set<string>();

  constructor(
    private readonly vcs: VcsService,
    private readonly log: vscode.LogOutputChannel,
  ) {
    this.item = vscode.window.createStatusBarItem('unintellij.unusedImports', vscode.StatusBarAlignment.Left, 104);
    this.item.name = t('Unused Imports');
    this.item.command = 'unintellij.unusedImports.clean';
    this.disposables.push(
      this.item,
      vscode.commands.registerCommand('unintellij.unusedImports.clean', () => this.clean()),
      vscode.languages.onDidChangeDiagnostics((e) => this.schedule(e.uris.map((u) => u.fsPath))),
      vcs.onDidChange(() => this.schedule(undefined)),
      { dispose: () => clearTimeout(this.timer) },
    );
    this.schedule(undefined);
  }

  /** Diagnostics change in bursts while typing: one pass for all of them. `undefined`: every changed file. */
  private schedule(paths: string[] | undefined): void {
    if (paths === undefined) {
      this.pending.add('*');
    } else {
      paths.forEach((p) => this.pending.add(p));
    }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.refresh(), 400);
  }

  private refresh(): void {
    const all = this.pending.has('*');
    const touched = this.pending;
    this.pending = new Set();
    const changed = new Set(this.vcs.changes().filter((c) => c.status !== 'D').map((c) => c.path));
    for (const known of this.counts.keys()) {
      if (!changed.has(known)) {
        this.counts.delete(known);
      }
    }
    for (const file of changed) {
      if (all || touched.has(file)) {
        this.counts.set(file, this.countIn(vscode.Uri.file(file)));
      }
    }
    this.render();
  }

  private countIn(uri: vscode.Uri): number {
    return this.unusedImportsOf(uri, vscode.workspace.textDocuments.find((d) => d.uri.fsPath === uri.fsPath)).length;
  }

  /** The unused-import diagnostics of a file. TypeScript reports an unused import like an unused variable: its place in the text tells them apart. */
  private unusedImportsOf(uri: vscode.Uri, doc: vscode.TextDocument | undefined): vscode.Diagnostic[] {
    const unused = vscode.languages.getDiagnostics(uri).filter((d) => d.tags?.includes(vscode.DiagnosticTag.Unnecessary));
    if (unused.length === 0) {
      return [];
    }
    const imports = doc ? importDeclarations(doc.getText()) : undefined;
    return unused.filter((d) => isUnusedImport({ source: d.source ?? '', code: codeOf(d), offset: doc?.offsetAt(d.range.start) }, imports));
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }

  private render(): void {
    const { files, total } = summarize(this.counts);
    if (total === 0) {
      this.item.hide();
      return;
    }
    this.item.text = `$(warning) ${total === 1 ? t('1 unused import') : t('{0} unused imports', total)}`;
    this.item.tooltip = t('Unused imports in {0} changed file{1}. Click to clean them.', files.length, files.length === 1 ? '' : 's');
    this.item.show();
  }

  /** The list of files with unused imports, all checked: the ones left checked are cleaned. */
  private async clean(): Promise<void> {
    const { files } = summarize(this.counts);
    if (files.length === 0) {
      return;
    }
    const root = this.vcs.repository?.rootUri.fsPath ?? '';
    const picks = await vscode.window.showQuickPick(
      files.map((f) => ({ label: path.basename(f.path), description: path.relative(root, path.dirname(f.path)), detail: f.count === 1 ? t('1 unused import') : t('{0} unused imports', f.count), picked: true, file: f.path })),
      { canPickMany: true, title: t('Clean Unused Imports'), placeHolder: t('Files to clean'), matchOnDescription: true },
    );
    if (!picks || picks.length === 0) {
      return;
    }
    let cleaned = 0;
    const failed: string[] = [];
    for (const pick of picks) {
      if (await this.cleanFile(vscode.Uri.file(pick.file))) {
        cleaned++;
      } else {
        failed.push(path.basename(pick.file));
      }
    }
    if (cleaned > 0) {
      void vscode.window.setStatusBarMessage(t('$(check) Unused imports removed in {0} file{1}', cleaned, cleaned === 1 ? '' : 's'), 5000);
    }
    if (failed.length > 0) {
      void vscode.window.showWarningMessage(t('Unused imports could not be removed in: {0}', failed.join(', ')));
    }
  }

  /**
   * Removes the unused imports of a file with the language server's own quick fixes, and only those that
   * just delete: nothing is sorted or rewritten, so the rest of the file stays as it is. A fix is found by what
   * it does, not by its title, which is in the user's language. Whether the file was cleaned.
   */
  private async cleanFile(uri: vscode.Uri): Promise<boolean> {
    const doc = await vscode.workspace.openTextDocument(uri);
    const wasDirty = doc.isDirty;
    const edit = new vscode.WorkspaceEdit();
    const taken: vscode.Range[] = [];
    for (const diagnostic of this.unusedImportsOf(uri, doc)) {
      if (taken.some((r) => r.contains(diagnostic.range))) {
        continue;
      }
      const deletion = await this.deletionFor(uri, diagnostic);
      if (!deletion) {
        this.log.warn(`Unused imports: no fix that only deletes for "${diagnostic.message}" in ${uri.fsPath}`);
        continue;
      }
      for (const e of deletion) {
        // Two deletions that only touch (one line ends where the next begins) do not overlap.
        if (!taken.some((r) => r.intersection(e.range)?.isEmpty === false)) {
          edit.delete(uri, e.range);
          taken.push(e.range);
        }
      }
    }
    if (taken.length === 0 || !(await vscode.workspace.applyEdit(edit))) {
      return false;
    }
    // A file the user had unsaved changes in keeps them unsaved: saving it would save what they did not.
    if (!wasDirty) {
      await doc.save();
    }
    return true;
  }

  /** The edits of the first quick fix for a diagnostic that only deletes text and covers the diagnostic. */
  private async deletionFor(uri: vscode.Uri, diagnostic: vscode.Diagnostic): Promise<vscode.TextEdit[] | undefined> {
    // The last argument resolves the first fixes: the Java server only fills in what a fix does when asked.
    const actions = (await vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider', uri, diagnostic.range, vscode.CodeActionKind.QuickFix.value, 5)) ?? [];
    for (const action of actions) {
      const edits = action.edit?.get(uri) ?? [];
      if (edits.length > 0 && edits.every((e) => e.newText === '') && edits.some((e) => e.range.contains(diagnostic.range))) {
        return edits;
      }
    }
    return undefined;
  }
}

function codeOf(d: vscode.Diagnostic): string {
  const code = typeof d.code === 'object' ? d.code.value : d.code;
  return code === undefined ? '' : String(code);
}
