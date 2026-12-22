import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { regions } from './regionsLogic';

/** IntelliJ's Custom Folding: the regions of the file, shown in the editor while going through the list. */
export async function goToRegion(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return;
  }
  const { document } = editor;
  const found = regions(document.getText().split(/\r?\n/));
  if (found.length === 0) {
    void vscode.window.showInformationMessage(t('There are no custom folding regions in this file.'));
    return;
  }
  const before = editor.visibleRanges[0];
  const show = (line: number): void => editor.revealRange(new vscode.Range(line, 0, line, 0), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  type Item = vscode.QuickPickItem & { line: number };
  const quickPick = vscode.window.createQuickPick<Item>();
  (quickPick as unknown as { sortByLabel: boolean }).sortByLabel = false;
  quickPick.title = t('Custom Folding Regions');
  quickPick.items = found.map(({ name, line, depth }) => ({ label: `${' '.repeat(depth)}${name || t('(no name)')}`, description: `${line + 1}`, line }));
  // The innermost region around the caret.
  const caret = editor.selection.active.line;
  const inside = found.map((r) => r.line <= caret && caret <= r.end).lastIndexOf(true);
  if (inside >= 0) {
    quickPick.activeItems = [quickPick.items[inside]];
  }
  quickPick.onDidChangeActive(([item]) => item && show(item.line));
  let accepted = false;
  quickPick.onDidAccept(() => {
    const item = quickPick.activeItems[0];
    if (item) {
      accepted = true;
      const start = document.lineAt(item.line).range.start.translate(0, document.lineAt(item.line).firstNonWhitespaceCharacterIndex);
      editor.selection = new vscode.Selection(start, start);
      show(item.line);
      quickPick.hide();
    }
  });
  quickPick.onDidHide(() => {
    if (!accepted) {
      editor.revealRange(before, vscode.TextEditorRevealType.AtTop);
    }
    quickPick.dispose();
  });
  quickPick.show();
}
