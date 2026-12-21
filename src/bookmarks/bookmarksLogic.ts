/** IntelliJ's line bookmarks, anonymous or with a mnemonic (a digit or a letter). Pure: no `vscode` import. */
export interface Bookmark {
  uri: string;
  /** Zero-based. */
  line: number;
  /** Text of the line, shown in the lists. */
  text: string;
  mnemonic?: string;
}

export const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];

/**
 * Adds a bookmark, removes the one on the line, or changes its mnemonic. A mnemonic belongs to one line: the
 * bookmark that had it goes away.
 */
export function toggleBookmark(bookmarks: readonly Bookmark[], uri: string, line: number, text: string, mnemonic?: string): Bookmark[] {
  const here = bookmarks.find((b) => b.uri === uri && b.line === line);
  if (here && (mnemonic === undefined || here.mnemonic === mnemonic)) {
    return bookmarks.filter((b) => b !== here);
  }
  const added = { uri, line, text: text.trim(), ...(mnemonic !== undefined && { mnemonic }) };
  const others = bookmarks.filter((b) => b === here || mnemonic === undefined || b.mnemonic !== mnemonic);
  return here ? others.map((b) => (b === here ? added : b)) : [...others, added];
}

export interface TextChange {
  start: { line: number; character: number };
  end: { line: number; character: number };
  text: string;
}

/** Where a bookmarked line is after an edit, or undefined when it was deleted. */
export function movedLine(line: number, { start, end, text }: TextChange): number | undefined {
  const added = text.split('\n').length - 1;
  if (line > end.line) {
    return line + added - (end.line - start.line);
  }
  if (line < start.line) {
    return line;
  }
  if (line === start.line) {
    const wholeLine = start.character === 0 && end.line > line && text === '';
    // A new line typed at the very start pushes the text of the line down.
    const pushed = start.character === 0 && end.line === line && end.character === 0 && text.endsWith('\n');
    return wholeLine ? undefined : pushed ? line + added : line;
  }
  if (line === end.line) {
    return start.line + added;
  }
  return line - start.line <= added ? line : undefined;
}
