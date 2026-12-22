/** What Safe Delete takes away with a declaration, and what it refuses to cut. Pure. */

export interface Position {
  line: number;
  character: number;
}
export interface Range {
  start: Position;
  end: Position;
}

const MODIFIERS = /^\s*(?:(?:export|default|declare|abstract|async|const|let|var|public|private|protected|static|readonly|final)\s+)*$/;

/**
 * The whole lines of a declaration, with the comments right above and one of the blank lines around;
 * undefined when these lines hold something else, such as `int a, b;`.
 */
export function deletedLines(lines: readonly string[], { start, end }: Range, others: readonly Range[]): { first: number; last: number } | undefined {
  const before = lines[start.line].slice(0, start.character);
  const after = lines[end.line].slice(end.character);
  if (!MODIFIERS.test(before) || !/^\s*[;,]?\s*(?:\/\/.*)?$/.test(after) || others.some((o) => o.start.line <= end.line && o.end.line >= start.line)) {
    return undefined;
  }
  let first = start.line;
  // One of several in a list that ends or starts on another line: `const a = 1,⏎ b = 2;`.
  const above = lines.slice(0, first).filter((l) => l.trim() !== '').at(-1);
  if (after.trim().startsWith(',') ? /\b(?:const|let|var)\s+$/.test(before) : above?.trimEnd().endsWith(',') && (after.trim().startsWith(';') || nextText(lines, end.line)?.startsWith(';'))) {
    return undefined;
  }
  while (first > 0) {
    const line = lines[first - 1].trim();
    if (line.startsWith('//') && !/^\/\/\s*#?(?:end)?region\b/.test(line)) {
      first--;
    } else if (line.endsWith('*/')) {
      let open = first - 1;
      while (open > 0 && !lines[open].includes('/*')) {
        open--;
      }
      if (!lines[open].trim().startsWith('/*')) {
        break; // The end of a line of code.
      }
      first = open;
    } else {
      break;
    }
  }
  let last = end.line;
  const blank = (line: number): boolean => lines[line]?.trim() === '';
  if (last + 1 < lines.length - 1 && blank(last + 1) && (first === 0 || blank(first - 1) || lines[first - 1].trimEnd().endsWith('{'))) {
    last++;
  } else if (first > 0 && blank(first - 1) && lines[last + 1]?.trim().startsWith('}')) {
    first--;
  }
  return { first, last };
}

const nextText = (lines: readonly string[], line: number): string | undefined => lines.slice(line + 1).find((l) => l.trim() !== '')?.trim();

export const contains = ({ start, end }: Range, { line, character }: Position): boolean =>
  (line > start.line || (line === start.line && character >= start.character)) && (line < end.line || (line === end.line && character <= end.character));
