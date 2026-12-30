/**
 * The merge of two versions of a file into a third one, block by block, as IntelliJ's merge tool does it: the result
 * starts from the base, and each block takes a side, both, or none. Pure: shared by the extension and the page.
 */
import { changedBlocks, type Block } from './lineDiffLogic';
import type { Side } from './operationLogic';

/** Lines `start` (0-based) to `end` (excluded): both the same when there is none, just before line `start`. */
export interface Range {
  start: number;
  end: number;
}

/** A place where at least one side is not like the base. Between two of them, the three versions have the same lines. */
export interface MergeBlock {
  base: Range;
  yours: Range;
  theirs: Range;
  /** The sides that changed it. */
  changed: Record<Side, boolean>;
  /** Both changed it, not in the same way. */
  conflict: boolean;
}

export interface Merge {
  /** What the result starts from. */
  base: string[];
  yours: string[];
  theirs: string[];
  blocks: MergeBlock[];
}

/** What was done with the change of a side: it was put in the result, or left out of it. */
export type Decision = 'open' | 'applied' | 'ignored';

/** Where a block is in the result, and what was decided. A side that changed nothing stays `open`. */
export interface BlockState extends Range {
  yours: Decision;
  theirs: Decision;
}

/** Lines of the result, in its state before the step, replaced by others. */
export interface LineEdit extends Range {
  lines: readonly string[];
}

export interface MergeStep {
  edits: LineEdit[];
  states: BlockState[];
}

export const SIDES: readonly Side[] = ['yours', 'theirs'];
export const otherSide = (side: Side): Side => (side === 'yours' ? 'theirs' : 'yours');

// --- Texts -----------------------------------------------------------------------------------------

export type Eol = '\n' | '\r\n';

export interface Versions {
  base: string[] | undefined;
  yours: string[];
  theirs: string[];
  eol: Eol;
  /** One of the versions has several kinds of line ends: its `\r` stay at the end of the lines. */
  mixed: boolean;
}

/** Undefined without any line end, `mixed` with several kinds. */
function eolOf(text: string): Eol | 'mixed' | undefined {
  const [all, crlf, cr] = [/\n/g, /\r\n/g, /\r/g].map((end) => text.match(end)?.length ?? 0);
  if (cr === 0) {
    return all > 0 ? '\n' : undefined;
  }
  return crlf === all && crlf === cr ? '\r\n' : 'mixed';
}

/** The lines of each version, and the line ends of the result: those that a side changed, else those of yours. */
export function splitVersions(base: string | undefined, yours: string, theirs: string): Versions {
  const eols = [base ?? '', yours, theirs].map(eolOf);
  const mixed = eols.includes('mixed');
  const split = (text: string) => text.split(mixed ? '\n' : /\r?\n/);
  const [ofBase, ofYours, ofTheirs] = eols as (Eol | undefined)[];
  const eol = mixed ? '\n' : ((ofYours === ofBase ? ofTheirs : ofYours) ?? ofYours ?? ofTheirs ?? ofBase ?? '\n');
  return { base: base === undefined ? undefined : split(base), yours: split(yours), theirs: split(theirs), eol, mixed };
}

/** The file to write, from the lines joined with `\n`. */
export const joinResult = (text: string, eol: Eol): string => (eol === '\r\n' ? text.replaceAll('\n', '\r\n') : text);

// --- Blocks ----------------------------------------------------------------------------------------

const sameLines = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((line, i) => line === b[i]);
export const linesOf = (lines: readonly string[], { start, end }: Range): string[] => lines.slice(start, end);

/** Without a base (both sides added the file), it is what they have in common, and all the rest is in conflict. */
export function buildMerge({ base: known, yours, theirs }: Pick<Versions, 'base' | 'yours' | 'theirs'>): Merge {
  let base = known;
  if (!base) {
    const own = changedBlocks(yours, theirs);
    base = yours.filter((_, line) => !own.some((b) => line >= b.oldStart && line < b.oldEnd));
  }
  const changes: Record<Side, Block[]> = { yours: changedBlocks(base, yours), theirs: changedBlocks(base, theirs) };
  const next: Record<Side, number> = { yours: 0, theirs: 0 };
  /** How far a side is from the base, after its blocks so far. */
  const shift: Record<Side, number> = { yours: 0, theirs: 0 };
  const blocks: MergeBlock[] = [];
  for (;;) {
    const first = SIDES.map((side) => changes[side][next[side]]).filter(Boolean);
    if (first.length === 0) {
      return { base, yours, theirs, blocks };
    }
    const start = Math.min(...first.map((b) => b.oldStart));
    let end = start;
    const before = { ...shift };
    // Blocks that touch are one: nothing tells which of the two changes comes first.
    for (let grown = true; grown; ) {
      grown = false;
      for (const side of SIDES) {
        const change = changes[side][next[side]];
        if (change && change.oldStart <= end) {
          end = Math.max(end, change.oldEnd);
          shift[side] += change.newEnd - change.newStart - (change.oldEnd - change.oldStart);
          next[side]++;
          grown = true;
        }
      }
    }
    const range = (side: Side): Range => ({ start: start + before[side], end: end + shift[side] });
    const block = { base: { start, end }, yours: range('yours'), theirs: range('theirs') };
    const of = { base: linesOf(base, block.base), yours: linesOf(yours, block.yours), theirs: linesOf(theirs, block.theirs) };
    const changed = { yours: !sameLines(of.base, of.yours), theirs: !sameLines(of.base, of.theirs) };
    blocks.push({ ...block, changed, conflict: !known || (changed.yours && changed.theirs && !sameLines(of.yours, of.theirs)) });
  }
}

export type BlockKind = 'conflict' | 'inserted' | 'deleted' | 'modified';

/** What gives the block its color. */
export function blockKind(block: MergeBlock): BlockKind {
  const isEmpty = ({ start, end }: Range) => start === end;
  if (block.conflict) {
    return 'conflict';
  }
  if (isEmpty(block.base)) {
    return 'inserted';
  }
  return isEmpty(block[block.changed.yours ? 'yours' : 'theirs']) ? 'deleted' : 'modified';
}

// --- Decisions -------------------------------------------------------------------------------------

export const initialStates = ({ blocks }: Merge): BlockState[] => blocks.map(({ base }) => ({ ...base, yours: 'open', theirs: 'open' }));

/** Whether the change of a side still waits for a decision. */
export const isOpen = (block: MergeBlock, state: BlockState, side: Side): boolean => block.changed[side] && state[side] === 'open';

export const isResolved = (block: MergeBlock, state: BlockState): boolean => !SIDES.some((side) => isOpen(block, state, side));

export function remaining({ blocks }: Merge, states: readonly BlockState[]): { changes: number; conflicts: number } {
  const open = blocks.filter((block, i) => !isResolved(block, states[i]));
  const conflicts = open.filter((block) => block.conflict).length;
  return { changes: open.length - conflicts, conflicts };
}

/** A decision about a side; the same change made by both sides is decided once. */
function decide(block: MergeBlock, state: BlockState, side: Side, decision: Decision): BlockState {
  const other = otherSide(side);
  return { ...state, [side]: decision, ...(!block.conflict && block.changed[other] ? { [other]: decision } : {}) };
}

/** The sides taken together, from top to bottom: the lines below each one move with it. */
function take(merge: Merge, states: readonly BlockState[], sideOf: (block: MergeBlock, state: BlockState) => Side | undefined): MergeStep {
  const edits: LineEdit[] = [];
  let moved = 0;
  const after = states.map((state, i) => {
    const block = merge.blocks[i];
    const side = sideOf(block, state);
    const start = state.start + moved;
    if (!side) {
      return moved === 0 ? state : { ...state, start, end: state.end + moved };
    }
    const lines = linesOf(merge[side], block[side]);
    // The other side of a conflict is already there: this one goes below.
    const below = block.conflict && state[otherSide(side)] === 'applied';
    const edit = { start: below ? state.end : state.start, end: state.end, lines };
    edits.push(edit);
    moved += lines.length - (edit.end - edit.start);
    return { ...decide(block, state, side, 'applied'), start, end: state.end + moved };
  });
  return { edits, states: after };
}

/** Puts the version of a side in the result: in the place of what is there, or below the other side when it was taken. */
export function applySide(merge: Merge, states: readonly BlockState[], index: number, side: Side): MergeStep {
  return take(merge, states, (block, state) => (block === merge.blocks[index] && isOpen(block, state, side) ? side : undefined));
}

export function ignoreSide(merge: Merge, states: readonly BlockState[], index: number, side: Side): BlockState[] {
  return states.map((state, i) => (i === index && isOpen(merge.blocks[i], state, side) ? decide(merge.blocks[i], state, side, 'ignored') : state));
}

/**
 * Takes the changes that are not in conflict, of a side or of both. A block that was edited by hand is left as it is:
 * `result` gives the lines that it has now.
 */
export function applyNonConflicting(merge: Merge, states: readonly BlockState[], sides: readonly Side[], result: (range: Range) => string[]): MergeStep {
  return take(merge, states, (block, state) => (block.conflict || !sameLines(result(state), linesOf(merge.base, block.base)) ? undefined : sides.find((side) => isOpen(block, state, side))));
}

/**
 * Where the blocks are after an edit by hand. A line that the edit made of a part of a block and of what is around it
 * is no longer in the block: taking a side does not remove it.
 */
export function moveStates(states: readonly BlockState[], edit: Range & { count: number }): BlockState[] {
  const moved = edit.count - (edit.end - edit.start);
  return states.map((state) => {
    if (state.end <= edit.start) {
      return state;
    }
    if (state.start >= edit.end) {
      return moved === 0 ? state : { ...state, start: state.start + moved, end: state.end + moved };
    }
    if (edit.start >= state.start && edit.end <= state.end) {
      return moved === 0 ? state : { ...state, end: state.end + moved };
    }
    const below = edit.start + edit.count;
    return edit.start < state.start ? { ...state, start: below, end: Math.max(below, state.end + moved) } : { ...state, end: edit.start };
  });
}

/** The line of a version that is beside the line of another one, for the columns to scroll together; both may be between two lines. */
export function besideLine(line: number, from: readonly Range[], to: readonly Range[]): number {
  let [above, there] = [0, 0];
  for (let i = 0; i < from.length && from[i].start <= line; i++) {
    const [a, b] = [from[i], to[i]];
    if (line < a.end) {
      return b.start + ((line - a.start) / (a.end - a.start)) * (b.end - b.start);
    }
    [above, there] = [a.end, b.end];
  }
  return there + line - above;
}

// --- What Git wrote --------------------------------------------------------------------------------

/** A file with conflicts, whatever Git named the sides in its markers and whatever its line ends. */
export const withoutLabels = (text: string): string => text.replace(/\r\n/g, '\n').replace(/^(<{7}|\|{7}|>{7}) .*$/gm, '$1');

/** The names of the sides in the first markers: a branch, or a commit and its message. */
export function sideLabels(text: string): Partial<Record<Side, string>> {
  const label = (marker: string) => new RegExp(`^${marker}{7} (.+?)\\r?$`, 'm').exec(text)?.[1];
  return { yours: label('<'), theirs: label('>') };
}
