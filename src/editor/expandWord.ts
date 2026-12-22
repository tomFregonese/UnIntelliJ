import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { expansions, prefixBefore } from './expandWordLogic';

/** The expansion in progress: pressing again right away gives the next word, then the prefix again. */
interface Cycle {
  document: vscode.TextDocument;
  /** Changes with every edit, so typing or undoing ends the cycle. */
  version: number;
  start: vscode.Position;
  /** What was typed, then the words found. */
  words: string[];
  index: number;
}

/** Cyclic Expand Word (backwards from the caret) and its opposite direction. */
export function registerExpandWord(): vscode.Disposable {
  let cycle: Cycle | undefined;
  const expand = async (step: 1 | -1): Promise<void> => {
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      return;
    }
    const { document } = editor;
    const caret = editor.selection.active;
    if (cycle?.document !== document || cycle.version !== document.version || !caret.isEqual(cycle.start.translate(0, cycle.words[cycle.index].length))) {
      const text = document.getText();
      const offset = document.offsetAt(caret);
      const others = vscode.workspace.textDocuments.filter((d) => d !== document && ['file', 'untitled'].includes(d.uri.scheme)).map((d) => d.getText());
      const prefix = prefixBefore(text, offset);
      const words = expansions(text, offset, others, step === -1);
      if (words.length === 0) {
        vscode.window.setStatusBarMessage(t('No word to expand to'), 3000);
        return;
      }
      // The other direction starts from the end of the list.
      cycle = { document, version: document.version, start: caret.translate(0, -prefix.length), words: [prefix, ...(step === 1 ? words : words.reverse())], index: 0 };
    }
    const { words, start } = cycle;
    const index = (cycle.index + step + words.length) % words.length;
    const range = new vscode.Range(start, start.translate(0, words[cycle.index].length));
    if (await editor.edit((edit) => edit.replace(range, words[index]), { undoStopBefore: true, undoStopAfter: false })) {
      const end = start.translate(0, words[index].length);
      editor.selection = new vscode.Selection(end, end);
      cycle = { ...cycle, index, version: document.version };
    }
  };
  return vscode.Disposable.from(
    vscode.commands.registerCommand('unintellij.expandWord', () => expand(1)),
    vscode.commands.registerCommand('unintellij.expandWordBackward', () => expand(-1)),
  );
}
