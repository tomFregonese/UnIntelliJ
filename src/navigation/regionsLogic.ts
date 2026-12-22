/** Regions written in comments: `//region Name`, `#region Name`, `<!-- region Name -->`, `<editor-fold desc="Name">`. Pure. */

export interface Region {
  name: string;
  line: number;
  /** Last line; the end of the file when nothing closes the region. */
  end: number;
  depth: number;
}

const START = /^\s*(?:(?:\/\/|\/\*+|<!--|--|#)\s*#?|#(?:pragma\s+)?)region\b:?\s*(.*?)\s*(?:\*\/|-->)?\s*$/;
const END = /^\s*(?:(?:\/\/|\/\*+|<!--|--|#)\s*#?|#(?:pragma\s+)?)end\s?region\b/;
const FOLD_START = /^\s*(?:\/\/|\/\*+|<!--|--|#)\s*<editor-fold\b(?:.*?\bdesc="([^"]*)")?/;
const FOLD_END = /^\s*(?:\/\/|\/\*+|<!--|--|#)\s*<\/editor-fold>/;

export function regions(lines: readonly string[]): Region[] {
  const found: Region[] = [];
  const open: Region[] = [];
  lines.forEach((text, line) => {
    if (END.test(text) || FOLD_END.test(text)) {
      const region = open.pop();
      if (region) {
        region.end = line;
      }
      return;
    }
    const match = START.exec(text) ?? FOLD_START.exec(text);
    if (match) {
      const region = { name: match[1] ?? '', line, end: lines.length - 1, depth: open.length };
      found.push(region);
      open.push(region);
    }
  });
  return found;
}
