/** The result of a merge, in the editor: where each block is, through edits by hand, undo and redo. */
import { invertedEffects, isolateHistory } from '@codemirror/commands';
import { type ChangeSpec, type Extension, StateEffect, StateField, type Text, type Transaction, type TransactionSpec } from '@codemirror/state';
import { type BlockState, type LineEdit, type MergeStep, moveStates, type Range } from '../../vcs/mergeLogic';

export const setStates = StateEffect.define<BlockState[]>();

/** The lines that a change replaces, and by how many. */
export function linesChanged(doc: Text, from: number, to: number, inserted: Text): Range & { count: number } {
  const [first, last] = [doc.lineAt(from), doc.lineAt(to)];
  // Whole lines, with their line ends: the line below stays as it is.
  if (from !== to && from === first.from && to === last.from && inserted.line(inserted.lines).length === 0) {
    return { start: first.number - 1, end: last.number - 1, count: inserted.lines - 1 };
  }
  return { start: first.number - 1, end: last.number, count: inserted.lines };
}

function moveWith({ startState, changes }: Transaction, states: BlockState[]): BlockState[] {
  const edits: (Range & { count: number })[] = [];
  changes.iterChanges((from, to, _from, _to, inserted) => edits.push(linesChanged(startState.doc, from, to, inserted)));
  // From the bottom: the lines above are still where the change says.
  const moved = edits.reduceRight((all, edit) => moveStates(all, edit), states);
  return moved.every((state, i) => state === states[i]) ? states : moved;
}

export const blockStates = StateField.define<BlockState[]>({
  create: () => [],
  update(states, transaction) {
    const set = transaction.effects.filter((effect) => effect.is(setStates)).at(-1);
    return set ? set.value : transaction.docChanged ? moveWith(transaction, states) : states;
  },
});

/** Undo brings the blocks back with the text. */
export const undoBlocks: Extension = invertedEffects.of(({ startState, state }) => {
  const before = startState.field(blockStates);
  return before === state.field(blockStates) ? [] : [setStates.of(before)];
});

/** The same edit in characters. */
export function changeOf(doc: Text, { start, end, lines }: LineEdit): ChangeSpec {
  const text = lines.join('\n');
  if (start === end) {
    return start < doc.lines ? { from: doc.line(start + 1).from, insert: lines.map((line) => `${line}\n`).join('') } : { from: doc.length, insert: lines.map((line) => `\n${line}`).join('') };
  }
  const [from, to] = [doc.line(start + 1).from, doc.line(end).to];
  if (lines.length > 0) {
    return { from, to, insert: text };
  }
  // With one of the line ends around them.
  return end < doc.lines ? { from, to: to + 1 } : { from: Math.max(0, from - 1), to };
}

/** A decision, undone on its own. */
export function transactionOf(doc: Text, { edits, states }: MergeStep): TransactionSpec {
  return { changes: edits.map((edit) => changeOf(doc, edit)), effects: setStates.of(states), annotations: isolateHistory.of('full') };
}
