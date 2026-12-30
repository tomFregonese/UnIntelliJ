import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { INTEGRATIONS } from '../integrations';
import { importDeclarations, isUnusedImport, javaImportDeletions, unusedImportDeletions } from './unusedImportsLogic';

/**
 * IntelliJ's "Optimize imports" before a commit: the language servers tell which imports are unused, and only
 * these are deleted. Nothing is sorted or rewritten, so the rest of the file stays as it is.
 */

const JAVA = /\.java$/i;
const SCRIPT = /\.[cm]?[jt]sx?$/i;
const REMOVE_UNUSED_IMPORTS = 'source.removeUnusedImports';
const JAVA_UNUSED_IMPORT_OPTION = 'org.eclipse.jdt.core.compiler.problem.unusedImport';
/** How long a server may take for one file (the first one waits for the project to load) before the commit goes on without it. */
const SERVER_TIMEOUT_MS = 15_000;
const RETRY_MS = 250;
/** File names shown in a warning. */
const NAMES_SHOWN = 5;

/** Why the imports of a file stay as they are, in the user's language. */
class NotCleaned extends Error {}

/** Removes the unused imports of the files and saves them. The ones that could not be are named in a warning for each reason: never throws. */
export async function removeUnusedImports(paths: readonly string[], log: vscode.LogOutputChannel): Promise<void> {
  const failed = new Map<string, string[]>();
  const cleanAll = async (files: string[], deletionsIn: (doc: vscode.TextDocument) => Promise<vscode.Range[]>): Promise<void> => {
    let unanswered: NotCleaned | undefined;
    for (const file of files) {
      try {
        if (unanswered) {
          throw unanswered;
        }
        await cleanFile(vscode.Uri.file(file), (doc) =>
          within(SERVER_TIMEOUT_MS, deletionsIn(doc), () => (unanswered = new NotCleaned(t('the language server does not answer')))),
        );
      } catch (error) {
        log.warn(`Optimize imports: ${file}: ${String(error)}`);
        const reason = error instanceof NotCleaned ? error.message : t('see the log');
        failed.set(reason, [...(failed.get(reason) ?? []), path.basename(file)]);
      }
    }
  };
  // Two servers: one that is not ready does not keep the files of the other waiting.
  await Promise.all([cleanAll(paths.filter((p) => JAVA.test(p)), unusedInJava), cleanAll(paths.filter((p) => SCRIPT.test(p)), unusedInScript)]);
  for (const [reason, names] of failed) {
    const more = names.length > NAMES_SHOWN ? ` +${names.length - NAMES_SHOWN}` : '';
    void vscode.window.showWarningMessage(t('Imports not optimized, {0}: {1}', reason, names.slice(0, NAMES_SHOWN).join(', ') + more));
  }
}

/** Whether a diagnostic is an unused import. TypeScript reports it like an unused variable: its place in the text tells them apart. */
export function isUnusedImportIn(uri: vscode.Uri): (d: vscode.Diagnostic) => boolean {
  const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
  const imports = doc && importDeclarations(doc.getText());
  return (d) => (d.tags?.includes(vscode.DiagnosticTag.Unnecessary) ?? false) && isUnusedImport({ source: d.source ?? '', code: codeOf(d), offset: doc?.offsetAt(d.range.start) }, imports);
}

async function cleanFile(uri: vscode.Uri, deletionsIn: (doc: vscode.TextDocument) => Promise<vscode.Range[]>): Promise<void> {
  const doc = await vscode.workspace.openTextDocument(uri);
  if (!/^\s*import\b/m.test(doc.getText())) {
    return;
  }
  const { version } = doc;
  const deletions = await deletionsIn(doc);
  if (deletions.length === 0) {
    return;
  }
  // Saving the file would also commit what the user has not saved.
  if (doc.isDirty) {
    throw new NotCleaned(t('unsaved changes'));
  }
  if (doc.version !== version) {
    throw new NotCleaned(t('changed in the meantime'));
  }
  const edit = new vscode.WorkspaceEdit();
  deletions.forEach((range) => edit.delete(uri, range));
  if (!(await vscode.workspace.applyEdit(edit))) {
    throw new Error('the edit was refused');
  }
  // With auto save the file may be saved already: only its state counts.
  await doc.save();
  if (doc.isDirty) {
    throw new Error('the file could not be saved');
  }
}

/** TypeScript only reports the unused imports of the files open in a tab: its own action, which reads any file, tells which they are. */
async function unusedInScript(doc: vscode.TextDocument): Promise<vscode.Range[]> {
  const start = Date.now();
  let action: vscode.CodeAction | undefined;
  // No action until the server has started. Once it has answered, the action has a command, and an edit if something is unused.
  while (!action?.edit && !action?.command) {
    const actions = await vscode.commands.executeCommand<vscode.CodeAction[]>('vscode.executeCodeActionProvider', doc.uri, new vscode.Range(0, 0, 0, 0), REMOVE_UNUSED_IMPORTS, 1);
    action = actions?.find((a) => a.kind?.value === REMOVE_UNUSED_IMPORTS);
    if (!action?.edit && !action?.command) {
      if (Date.now() - start > SERVER_TIMEOUT_MS) {
        return [];
      }
      await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
    }
  }
  const text = doc.getText();
  const cleaned = (action.edit?.get(doc.uri) ?? [])
    .map((e) => ({ start: doc.offsetAt(e.range.start), end: doc.offsetAt(e.range.end), newText: e.newText }))
    .sort((a, b) => a.start - b.start)
    .reduceRight((result, e) => result.slice(0, e.start) + e.newText + result.slice(e.end), text);
  return toRanges(doc, unusedImportDeletions(text, cleaned));
}

interface JavaApi {
  serverMode?: string;
  serverReady?(): Promise<boolean>;
  getProjectSettings?(uri: string, keys: string[]): Promise<Record<string, unknown>>;
}

/**
 * What the Java server reports, deleted here. Its quick fixes are never asked for: next to the one that removes an import
 * is one that turns the warning off in the whole project, and the server applies it as soon as its content is asked for.
 */
async function unusedInJava(doc: vscode.TextDocument): Promise<vscode.Range[]> {
  const java = vscode.extensions.getExtension<JavaApi>(INTEGRATIONS.java.extensionId)?.exports;
  if (java?.serverMode !== 'Standard') {
    throw new NotCleaned(t('the Java server is not ready'));
  }
  await java.serverReady?.();
  const uri = doc.uri.toString();
  if ((await java.getProjectSettings?.(uri, [JAVA_UNUSED_IMPORT_OPTION]))?.[JAVA_UNUSED_IMPORT_OPTION] === 'ignore') {
    throw new NotCleaned(t('the Java project ignores unused imports'));
  }
  // Answers once the latest text of the file is checked (last argument) and its diagnostics are sent.
  await vscode.commands.executeCommand('java.execute.workspaceCommand', 'java.project.refreshDiagnostics', uri, 'thisFile', false, true);
  const unused = vscode.languages.getDiagnostics(doc.uri).filter(isUnusedImportIn(doc.uri));
  return toRanges(doc, javaImportDeletions(doc.getText(), unused.map((d) => doc.offsetAt(d.range.start))));
}

function toRanges(doc: vscode.TextDocument, spans: [number, number][]): vscode.Range[] {
  return spans.map(([start, end]) => new vscode.Range(doc.positionAt(start), doc.positionAt(end)));
}

async function within<T>(ms: number, work: Promise<T>, late: () => Error): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(late()), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

function codeOf(d: vscode.Diagnostic): string {
  const code = typeof d.code === 'object' ? d.code.value : d.code;
  return code === undefined ? '' : String(code);
}
