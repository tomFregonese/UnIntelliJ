/** Messages between a menu and its page, and what the page finds in it. Pure: no `vscode` import. */

/** A small square with letters in it, in one of the colors `.avatar-1` to `.avatar-9`. */
export interface Avatar {
  text: string;
  color: number;
}

/** At the end of a row, seen when the row is selected or under the mouse. */
export interface RowButton {
  /** Name of a product icon. */
  icon: string;
  label: string;
  /** The key that presses it on the selected row (`KeyboardEvent.key`). */
  key?: string;
}

export interface MenuRow {
  label: string;
  /** Name of a product icon. */
  icon?: string;
  /** Takes the place of the icon, except in a Quick Pick. */
  avatar?: Avatar;
  /** The same, for an icon in colors: the end of its class `.image-…`. */
  image?: string;
  /** Short texts after the label, each in a color of the theme. */
  badges?: { text: string; color: string }[];
  /** Dimmed, on the right: a shortcut, a location. */
  detail?: string;
  /** Null leaves the place empty: a button is in the same column on every row. */
  buttons?: (RowButton | null)[];
  /** Opens a menu of its own. */
  hasSubmenu?: boolean;
  /** Has rows below it, asked for the first time that it opens. */
  hasChildren?: boolean;
  /** Its rows show when the menu opens. */
  open?: boolean;
  /** With a check box: choosing the row checks it or not, and the menu stays open. */
  checked?: boolean;
  /** Does nothing: only there to be read. */
  inert?: boolean;
  /** The one to start from, when the menu opens. */
  selected?: boolean;
}

export interface RowGroup {
  /** With a title, the group can be folded. Without, a line separates it from the one above. */
  label?: string;
  folded?: boolean;
  rows: MenuRow[];
}

/** Rows are named by their rank in the whole menu, all groups counted; those that come later follow the others. */
export type ToMenuPage =
  | { type: 'menu'; placeholder: string; groups: RowGroup[] }
  /** The answer to a button: the rows are new, the search and the selection stay. */
  | { type: 'update'; groups: RowGroup[] }
  | { type: 'submenu'; row: number; groups: RowGroup[] }
  /** The rows below a row, the first one named `first`; or why there are none. */
  | { type: 'children'; row: number; first: number; rows: MenuRow[]; error?: string }
  /** The rows that are checked, after a change: the others are not. */
  | { type: 'checked'; rows: number[] };

export type FromMenuPage =
  | { type: 'submenu'; row: number }
  | { type: 'children'; row: number }
  | { type: 'check'; row: number }
  | { type: 'run'; row: number; /** In the submenu of the row. */ sub?: number }
  | { type: 'button'; row: number; button: number }
  | { type: 'fold'; label: string; folded: boolean };

/** Where the words typed are in the text, as [start, end] ranges in order; undefined when one is missing. */
export function findWords(query: string, text: string): [number, number][] | undefined {
  const lower = text.toLowerCase();
  const found: [number, number][] = [];
  for (const word of query.toLowerCase().split(/\s+/).filter(Boolean)) {
    const at = lower.indexOf(word);
    if (at < 0) {
      return undefined;
    }
    found.push([at, at + word.length]);
  }
  found.sort((a, b) => a[0] - b[0]);
  // Words that overlap make one range.
  return found.reduce<[number, number][]>((merged, [start, end]) => {
    const last = merged.at(-1);
    if (last && start <= last[1]) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
    return merged;
  }, []);
}

/** Which of the labels to select for what is typed: the same text, else the first that starts with it, else the first. */
export function bestLabel(query: string, labels: readonly string[]): number {
  const typed = query.trim().toLowerCase();
  const rank = (label: string): number => (label.toLowerCase() === typed ? 0 : label.toLowerCase().startsWith(typed) ? 1 : 2);
  const ranks = labels.map(rank);
  return Math.max(0, ranks.indexOf(Math.min(...ranks)));
}
