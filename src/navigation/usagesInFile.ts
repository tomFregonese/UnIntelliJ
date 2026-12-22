import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { usagesOf } from './usagesLogic';

/**
 * IntelliJ's Find Usages in File (Ctrl+F7): the usages of the symbol in this file only, all marked in
 * the editor, which shows the chosen one while going through the list. The language's highlights
 * rather than its references: those search the whole project first.
 */
export async function findUsagesInFile(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return;
  }
  const { document } = editor;
  const position = editor.selection.active;
  const word = document.getText(document.getWordRangeAtPosition(position)) || t('symbol');
  const [definitions, highlights] = await Promise.all([
    vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', document.uri, position),
    vscode.commands.executeCommand<vscode.DocumentHighlight[]>('vscode.executeDocumentHighlights', document.uri, position),
  ]);
  const spot = (uri: vscode.Uri, range: vscode.Range) => ({ path: uri.toString(), start: range.start, end: range.end });
  const declarations = (definitions ?? []).map((d) => ('targetUri' in d ? spot(d.targetUri, d.targetSelectionRange ?? d.targetRange) : spot(d.uri, d.range)));
  const usages = usagesOf(
    (highlights ?? []).map((h) => ({ ...spot(document.uri, h.range), write: h.kind === vscode.DocumentHighlightKind.Write })),
    declarations,
  );
  if (usages.length === 0) {
    void vscode.window.showInformationMessage(t('No usages of {0} found in this file.', word));
    return;
  }

  const before = { selection: editor.selection, top: editor.visibleRanges[0] };
  const marks = vscode.window.createTextEditorDecorationType({
    backgroundColor: new vscode.ThemeColor('editor.wordHighlightBackground'),
    overviewRulerColor: new vscode.ThemeColor('editorOverviewRuler.wordHighlightForeground'),
  });
  editor.setDecorations(marks, usages.map((usage) => new vscode.Range(usage.start, usage.end)));
  type Item = vscode.QuickPickItem & { range: vscode.Range };
  const show = ({ range }: Item): void => {
    editor.selection = new vscode.Selection(range.start, range.end);
    editor.revealRange(range, vscode.TextEditorRevealType.InCenter);
  };
  const quickPick = vscode.window.createQuickPick<Item>();
  (quickPick as unknown as { sortByLabel: boolean }).sortByLabel = false;
  quickPick.title = t('Usages of {0} in {1} ({2})', word, path.posix.basename(document.uri.path), usages.length);
  quickPick.placeholder = t('Type to filter · Enter opens');
  quickPick.items = usages.map((usage) => ({
    label: document.lineAt(usage.start.line).text.trim().slice(0, 200),
    description: usage.write ? `${usage.start.line + 1} · ${t('write')}` : `${usage.start.line + 1}`,
    range: new vscode.Range(usage.start, usage.end),
  }));
  // The usage under the caret, else the next one.
  const next = quickPick.items.find(({ range }) => range.end.isAfterOrEqual(position));
  quickPick.activeItems = [next ?? quickPick.items[0]];
  quickPick.onDidChangeActive(([item]) => item && show(item));
  let accepted = false;
  quickPick.onDidAccept(() => {
    const item = quickPick.activeItems[0];
    if (item) {
      accepted = true;
      show(item);
      quickPick.hide();
    }
  });
  quickPick.onDidHide(() => {
    marks.dispose();
    if (!accepted) {
      editor.selection = before.selection;
      editor.revealRange(before.top, vscode.TextEditorRevealType.AtTop);
    }
    quickPick.dispose();
  });
  quickPick.show();
}
