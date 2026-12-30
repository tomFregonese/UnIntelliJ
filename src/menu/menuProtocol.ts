/** Messages between a menu and its page, and what the page finds in it. Pure: no `vscode` import. */

export interface MenuRow {
  label: string;
  /** Name of a product icon. */
  icon?: string;
  /** Short texts after the label, each in a color of the theme. */
  badges?: { text: string; color: string }[];
  /** Dimmed, on the right: a shortcut, a location. */
  detail?: string;
  /** Opens a menu of its own. */
  hasSubmenu?: boolean;
  /** Does nothing: only there to be read. */
  inert?: boolean;
}

export interface RowGroup {
  /** With a title, the group can be folded. Without, a line separates it from the one above. */
  label?: string;
  folded?: boolean;
  rows: MenuRow[];
}

/** Rows are named by their rank in the whole menu, all groups counted. */
export type ToMenuPage = { type: 'menu'; placeholder: string; groups: RowGroup[] } | { type: 'submenu'; row: number; groups: RowGroup[] };

export type FromMenuPage = { type: 'submenu'; row: number } | { type: 'run'; row: number; /** In the submenu of the row. */ sub?: number } | { type: 'fold'; label: string; folded: boolean };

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
