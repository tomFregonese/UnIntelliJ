/** Words, strings and signs of a Java or Kotlin file, comments left out. Pure: no `vscode` import. */

export interface Token {
  kind: 'word' | 'string' | 'sign';
  text: string;
  offset: number;
}

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', '\\': '\\', '"': '"', "'": "'", $: '$' };

export function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const pattern = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"""([\s\S]*?)"""|"((?:\\.|[^"\\\n])*)"|'(?:\\.|[^'\\\n])'|([\p{L}_$][\p{L}\p{N}_$]*)|([^\s])/gu;
  for (const match of source.matchAll(pattern)) {
    const text = match[1] ?? match[2]?.replace(/\\(.)/g, (_, c: string) => ESCAPES[c] ?? c);
    if (text !== undefined) {
      tokens.push({ kind: 'string', text, offset: match.index });
    } else if (match[3] !== undefined) {
      tokens.push({ kind: 'word', text: match[3], offset: match.index });
    } else if (match[4] !== undefined) {
      tokens.push({ kind: 'sign', text: match[4], offset: match.index });
    }
  }
  return tokens;
}

/** Index of the bracket closing the one at `open`. */
export function closing(tokens: readonly Token[], open: number): number {
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    if (tokens[i].kind === 'sign') {
      if ('([{'.includes(tokens[i].text)) {
        depth++;
      } else if (')]}'.includes(tokens[i].text) && --depth === 0) {
        return i;
      }
    }
  }
  return tokens.length;
}

/** Offset → 0-based line and character. */
export function positions(source: string): (offset: number) => { line: number; character: number } {
  const starts = [0];
  for (let i = source.indexOf('\n'); i >= 0; i = source.indexOf('\n', i + 1)) {
    starts.push(i + 1);
  }
  return (offset) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (starts[middle] <= offset) {
        low = middle;
      } else {
        high = middle - 1;
      }
    }
    return { line: low, character: offset - starts[low] };
  };
}
