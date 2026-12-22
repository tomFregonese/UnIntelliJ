/**
 * IntelliJ's TODO highlighting: in comments, from `TODO` or `FIXME` (whole word, any case, IntelliJ's
 * default patterns `\btodo\b.*` and `\bfixme\b.*`) to the end of the comment's line. Pure.
 */

export interface CommentSyntax {
  line: string[];
  block: [string, string][];
  /** String delimiters: comment markers inside strings are text. */
  quotes: string[];
  /** Line comments only where a line starts (after spaces): `.properties`. */
  lineAtStart?: boolean;
  /** `#` comments only after a space or at line start (YAML, shell: `a#b` is not a comment). */
  lineAfterSpace?: boolean;
}

const C_LIKE: CommentSyntax = { line: ['//'], block: [['/*', '*/']], quotes: ['"', "'"] };
const JS_LIKE: CommentSyntax = { line: ['//'], block: [['/*', '*/']], quotes: ['"', "'", '`'] };
const HASH: CommentSyntax = { line: ['#'], block: [], quotes: ['"', "'"], lineAfterSpace: true };
const MARKUP: CommentSyntax = { line: [], block: [['<!--', '-->']], quotes: [] };

const SYNTAX: Record<string, CommentSyntax> = {
  java: C_LIKE,
  kotlin: C_LIKE,
  groovy: C_LIKE,
  scala: C_LIKE,
  c: C_LIKE,
  cpp: C_LIKE,
  csharp: C_LIKE,
  go: { ...C_LIKE, quotes: ['"', "'", '`'] },
  rust: C_LIKE,
  swift: C_LIKE,
  dart: C_LIKE,
  php: { ...C_LIKE, line: ['//', '#'] },
  javascript: JS_LIKE,
  javascriptreact: JS_LIKE,
  typescript: JS_LIKE,
  typescriptreact: JS_LIKE,
  jsonc: C_LIKE,
  json5: C_LIKE,
  css: { line: [], block: [['/*', '*/']], quotes: ['"', "'"] },
  scss: C_LIKE,
  less: C_LIKE,
  sql: { line: ['--'], block: [['/*', '*/']], quotes: ["'", '"'] },
  python: { line: ['#'], block: [], quotes: ['"', "'"] },
  shellscript: HASH,
  yaml: HASH,
  dockerfile: HASH,
  makefile: HASH,
  ruby: HASH,
  perl: HASH,
  r: HASH,
  toml: HASH,
  ini: { line: [';', '#'], block: [], quotes: [], lineAtStart: true },
  properties: { line: ['#', '!'], block: [], quotes: [], lineAtStart: true },
  'spring-boot-properties': { line: ['#', '!'], block: [], quotes: [], lineAtStart: true },
  powershell: { line: ['#'], block: [['<#', '#>']], quotes: ['"', "'"] },
  bat: { line: ['REM ', 'rem ', '::'], block: [], quotes: [], lineAtStart: true },
  html: MARKUP,
  xml: MARKUP,
  vue: { ...MARKUP, line: ['//'], block: [['<!--', '-->'], ['/*', '*/']] },
  svelte: { ...MARKUP, line: ['//'], block: [['<!--', '-->'], ['/*', '*/']] },
  markdown: MARKUP,
};

export function commentSyntax(languageId: string): CommentSyntax | undefined {
  return SYNTAX[languageId];
}

/** Languages of {@link SYNTAX} by file extension (or whole name), for files that are not open. */
const FILES: Record<string, string[]> = {
  java: ['java'],
  kotlin: ['kt', 'kts'],
  groovy: ['groovy', 'gradle'],
  scala: ['scala'],
  c: ['c', 'h'],
  cpp: ['cpp', 'cc', 'cxx', 'hpp'],
  csharp: ['cs'],
  go: ['go'],
  rust: ['rs'],
  swift: ['swift'],
  dart: ['dart'],
  php: ['php'],
  javascript: ['js', 'mjs', 'cjs'],
  javascriptreact: ['jsx'],
  typescript: ['ts', 'mts', 'cts'],
  typescriptreact: ['tsx'],
  jsonc: ['jsonc'],
  json5: ['json5'],
  css: ['css'],
  scss: ['scss'],
  less: ['less'],
  sql: ['sql'],
  python: ['py'],
  shellscript: ['sh', 'bash', 'zsh'],
  yaml: ['yaml', 'yml'],
  dockerfile: ['dockerfile'],
  makefile: ['makefile'],
  ruby: ['rb'],
  perl: ['pl'],
  r: ['r'],
  toml: ['toml'],
  ini: ['ini'],
  properties: ['properties'],
  powershell: ['ps1'],
  bat: ['bat', 'cmd'],
  html: ['html', 'htm'],
  xml: ['xml'],
  vue: ['vue'],
  svelte: ['svelte'],
  markdown: ['md'],
};
const LANGUAGES = new Map(Object.entries(FILES).flatMap(([language, names]) => names.map((name) => [name, language])));

/** The language of a file whose comments can hold TODOs, from its name. */
export function languageOfFile(path: string): string | undefined {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  return LANGUAGES.get(name.slice(name.lastIndexOf('.') + 1));
}

const TODO = /\b(?:todo|fixme)\b/i;

/** Offsets [start, end) of the TODO texts of `text`. */
export function findTodos(text: string, syntax: CommentSyntax): [number, number][] {
  const found: [number, number][] = [];
  /** A comment's text from `from` to `to`, one line at a time. */
  const inComment = (from: number, to: number) => {
    let lineStart = from;
    while (lineStart < to) {
      const newline = text.indexOf('\n', lineStart);
      const lineEnd = newline < 0 || newline > to ? to : newline;
      const match = TODO.exec(text.slice(lineStart, lineEnd));
      if (match) {
        const end = text.slice(lineStart, lineEnd).trimEnd().length + lineStart;
        found.push([lineStart + match.index, end]);
      }
      lineStart = lineEnd + 1;
    }
  };
  let i = 0;
  let quote: string | undefined;
  let lineStart = 0;
  while (i < text.length) {
    const c = text[i];
    if (c === '\n') {
      // Strings end with their line (a missing quote must not hide the rest of the file).
      quote = undefined;
      lineStart = i + 1;
      i++;
      continue;
    }
    if (quote) {
      if (c === '\\') {
        i += 2;
        continue;
      }
      if (text.startsWith(quote, i)) {
        quote = undefined;
      }
      i++;
      continue;
    }
    const block = syntax.block.find(([open]) => text.startsWith(open, i));
    if (block) {
      const close = text.indexOf(block[1], i + block[0].length);
      const end = close < 0 ? text.length : close;
      inComment(i + block[0].length, end);
      i = close < 0 ? text.length : close + block[1].length;
      continue;
    }
    const line = syntax.line.find((marker) => text.startsWith(marker, i));
    if (line) {
      const before = text.slice(lineStart, i);
      const allowed = syntax.lineAtStart ? before.trim() === '' : syntax.lineAfterSpace ? before === '' || /\s$/.test(before) : true;
      if (allowed) {
        const newline = text.indexOf('\n', i);
        const end = newline < 0 ? text.length : newline;
        inComment(i + line.length, end);
        i = end;
        continue;
      }
    }
    const q = syntax.quotes.find((x) => x === c);
    if (q) {
      quote = q;
    }
    i++;
  }
  return found;
}
