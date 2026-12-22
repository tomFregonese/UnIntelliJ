/**
 * Tokenizer shared by the declaration extractors. Pure: no `vscode` import (runs in the indexing worker).
 *
 * Keeps only what declarations need: identifiers, punctuation, and string/number tokens whose
 * contents are skipped (string interpolations included, so a `}` or a quote inside never confuses
 * the brace depth). Comments disappear. Positions are 0-based lines and UTF-16 columns, like VS Code.
 *
 * Built to recover: a broken single-line string stops at the end of its line.
 */

export type Lexer = 'java' | 'kotlin' | 'ts' | 'csharp' | 'go' | 'swift' | 'python';

export interface Token {
  /** id: identifier or keyword; p: punctuation; s: string or char literal; n: number. */
  k: 'id' | 'p' | 's' | 'n';
  t: string;
  line: number;
  col: number;
  /** A line break comes before this token (statement ends for languages without semicolons). */
  nl: boolean;
}

export interface PlacedToken extends Token {
  /** Offset in the text, just after the token. */
  end: number;
}

/** Multi-character punctuation kept together; `>>` is not, so generics close one `>` at a time. */
const MULTI = ['===', '!==', '...', '=>', '->', '::', '?.', '==', '!=', '<=', '&&', '||', '..', '?:', ':='];

/** After these words a `/` starts a regular expression (JavaScript). */
const REGEX_AFTER_WORDS = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);

const PY_PREFIX = /^(?:r|u|b|f|br|rb|fr|rf)$/i;

function isIdStart(c: number): boolean {
  return (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || c === 95 || c === 36 || (c > 127 && /\p{L}/u.test(String.fromCharCode(c)));
}

function isIdPart(c: number): boolean {
  return isIdStart(c) || (c >= 48 && c <= 57) || (c > 127 && /[\p{L}\p{N}\p{Mn}\p{Mc}]/u.test(String.fromCharCode(c)));
}

function isDigit(c: number): boolean {
  return c >= 48 && c <= 57;
}

export function tokenize(text: string, lexer: Lexer): PlacedToken[] {
  return new Tokenizer(text, lexer).run();
}

class Tokenizer {
  private pos = 0;
  private line = 0;
  private lineStart = 0;
  private sawNewline = true;
  private readonly tokens: PlacedToken[] = [];
  /** Tokens inside string interpolations are skipped, not kept. */
  private quiet = 0;
  private last: Token | undefined;
  private emitted = 0;

  constructor(
    private readonly text: string,
    private readonly lexer: Lexer,
  ) {}

  run(): PlacedToken[] {
    while (this.pos < this.text.length) {
      this.scanToken();
    }
    return this.tokens;
  }

  /** Moves to `to`, counting the line breaks on the way. */
  private advance(to: number): void {
    const end = Math.min(to, this.text.length);
    let nl = this.text.indexOf('\n', this.pos);
    while (nl >= 0 && nl < end) {
      this.line++;
      this.lineStart = nl + 1;
      this.sawNewline = true;
      nl = this.text.indexOf('\n', nl + 1);
    }
    this.pos = end;
  }

  private emit(k: Token['k'], startLine: number, startCol: number, t: string): void {
    const token: PlacedToken = { k, t, line: startLine, col: startCol, nl: this.sawNewline, end: this.pos };
    this.sawNewline = false;
    this.last = token;
    this.emitted++;
    if (this.quiet === 0) {
      this.tokens.push(token);
    }
  }

  /** Skips spaces and comments; scans one token. */
  private scanToken(): void {
    const text = this.text;
    const c = text.charCodeAt(this.pos);
    // Spaces and line breaks.
    if (c === 10) {
      this.advance(this.pos + 1);
      return;
    }
    if (c === 32 || c === 9 || c === 13 || c === 12 || c === 11 || c === 0xfeff) {
      this.pos++;
      return;
    }
    // A backslash before a line break joins the lines (Python, C macros).
    if (c === 92 && (text[this.pos + 1] === '\n' || (text[this.pos + 1] === '\r' && text[this.pos + 2] === '\n'))) {
      const keep = this.sawNewline;
      this.advance(this.pos + (text[this.pos + 1] === '\r' ? 3 : 2));
      this.sawNewline = keep;
      return;
    }
    const startLine = this.line;
    const startCol = this.pos - this.lineStart;
    const start = this.pos;

    // Comments.
    if (this.lexer === 'python') {
      if (c === 35) {
        this.skipLine();
        return;
      }
    } else if (c === 47 && text[this.pos + 1] === '/') {
      this.skipLine();
      return;
    } else if (c === 47 && text[this.pos + 1] === '*') {
      this.skipBlockComment();
      return;
    } else if (c === 35 && (this.lexer === 'csharp' || this.lexer === 'swift') && this.atLineStart() && /^#\s*[a-z]/.test(text.slice(this.pos, this.pos + 20))) {
      // Preprocessor lines (#region, #if DEBUG): not code to index.
      this.skipLine();
      return;
    }

    // Strings, possibly with a prefix (C# @"" $"", Swift #"", Python r"" f"").
    if (this.scanString(c, startLine, startCol)) {
      return;
    }

    if (isIdStart(c) || (c === 64 && this.lexer === 'csharp' && isIdStart(text.charCodeAt(this.pos + 1)))) {
      let end = this.pos + 1;
      while (end < text.length && isIdPart(text.charCodeAt(end))) {
        end++;
      }
      const word = text.slice(this.pos, end);
      if (this.lexer === 'python' && PY_PREFIX.test(word) && (text[end] === '"' || text[end] === "'")) {
        this.pos = end;
        this.scanPythonString(startLine, startCol);
        return;
      }
      this.pos = end;
      this.emit('id', startLine, startCol, word[0] === '@' ? word.slice(1) : word);
      return;
    }
    if (isDigit(c) || (c === 46 && isDigit(text.charCodeAt(this.pos + 1)))) {
      let end = this.pos + 1;
      while (end < text.length && (isIdPart(text.charCodeAt(end)) || text[end] === '.' || ((text[end] === '+' || text[end] === '-') && /[eEpP]/.test(text[end - 1]) && !/^0[xX][0-9a-fA-F]*$/.test(text.slice(start, end - 1))))) {
        if (text[end] === '.' && (text[end + 1] === '.' || !isDigit(text.charCodeAt(end + 1)))) {
          break;
        }
        end++;
      }
      this.pos = end;
      this.emit('n', startLine, startCol, text.slice(start, end));
      return;
    }
    // Backtick identifiers (Kotlin, Swift).
    if (c === 96 && (this.lexer === 'kotlin' || this.lexer === 'swift')) {
      const end = text.indexOf('`', this.pos + 1);
      const nl = text.indexOf('\n', this.pos + 1);
      if (end > 0 && (nl < 0 || end < nl)) {
        this.pos = end + 1;
        this.emit('id', startLine, startCol, text.slice(start + 1, end));
        return;
      }
    }
    // Regular expressions (JavaScript).
    if (c === 47 && this.lexer === 'ts' && this.regexAllowed() && this.scanRegex()) {
      this.emit('s', startLine, startCol, '/re/');
      return;
    }
    for (const op of MULTI) {
      if (text.startsWith(op, this.pos)) {
        this.pos += op.length;
        this.emit('p', startLine, startCol, op);
        return;
      }
    }
    this.pos++;
    this.emit('p', startLine, startCol, text[start]);
  }

  private atLineStart(): boolean {
    for (let i = this.pos - 1; i >= this.lineStart; i--) {
      if (this.text[i] !== ' ' && this.text[i] !== '\t') {
        return false;
      }
    }
    return true;
  }

  private skipLine(): void {
    const nl = this.text.indexOf('\n', this.pos);
    this.pos = nl < 0 ? this.text.length : nl;
  }

  private skipBlockComment(): void {
    // Kotlin, Swift and Rust nest block comments; Java, C#, Go, TypeScript do not.
    const nested = this.lexer === 'kotlin' || this.lexer === 'swift';
    let depth = 0;
    let i = this.pos;
    while (i < this.text.length) {
      if (this.text[i] === '/' && this.text[i + 1] === '*' && (nested || depth === 0)) {
        depth++;
        i += 2;
      } else if (this.text[i] === '*' && this.text[i + 1] === '/') {
        depth--;
        i += 2;
        if (depth === 0) {
          break;
        }
      } else {
        i++;
      }
    }
    this.advance(i);
  }

  private regexAllowed(): boolean {
    const last = this.last;
    if (!last) {
      return true;
    }
    if (last.k === 'id') {
      return REGEX_AFTER_WORDS.has(last.t);
    }
    if (last.k === 'n' || last.k === 's') {
      return false;
    }
    return last.t !== ')' && last.t !== ']' && last.t !== '}';
  }

  /** A regular expression literal from `/`; false (nothing consumed) when the line ends first. */
  private scanRegex(): boolean {
    const text = this.text;
    let i = this.pos + 1;
    let inClass = false;
    while (i < text.length) {
      const ch = text[i];
      if (ch === '\n' || ch === '\r') {
        return false;
      }
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === '[') {
        inClass = true;
      } else if (ch === ']') {
        inClass = false;
      } else if (ch === '/' && !inClass) {
        i++;
        while (i < text.length && isIdPart(text.charCodeAt(i))) {
          i++;
        }
        this.pos = i;
        return true;
      }
      i++;
    }
    return false;
  }

  /** Scans a string literal starting at the current position; false when there is none here. */
  private scanString(c: number, startLine: number, startCol: number): boolean {
    const text = this.text;
    const done = (): true => {
      this.emit('s', startLine, startCol, '""');
      return true;
    };
    switch (this.lexer) {
      case 'python':
        if (c === 34 || c === 39) {
          this.scanPythonString(startLine, startCol);
          return true;
        }
        return false;
      case 'ts':
        if (c === 96) {
          this.scanInterpolated(this.pos + 1, '`', true, '${', '}');
          return done();
        }
        if (c === 34 || c === 39) {
          this.scanSimple(this.pos + 1, text[this.pos]);
          return done();
        }
        return false;
      case 'java':
        if (text.startsWith('"""', this.pos)) {
          this.scanInterpolated(this.pos + 3, '"""', true);
          return done();
        }
        if (c === 34 || c === 39) {
          this.scanSimple(this.pos + 1, text[this.pos]);
          return done();
        }
        return false;
      case 'kotlin':
        if (text.startsWith('"""', this.pos)) {
          this.scanInterpolated(this.pos + 3, '"""', false, '${', '}');
          return done();
        }
        if (c === 34) {
          this.scanInterpolated(this.pos + 1, '"', true, '${', '}');
          return done();
        }
        if (c === 39) {
          this.scanSimple(this.pos + 1, "'");
          return done();
        }
        return false;
      case 'go':
        if (c === 96) {
          const end = text.indexOf('`', this.pos + 1);
          this.advance(end < 0 ? text.length : end + 1);
          return done();
        }
        if (c === 34 || c === 39) {
          this.scanSimple(this.pos + 1, text[this.pos]);
          return done();
        }
        return false;
      case 'swift': {
        let hashes = 0;
        while (text[this.pos + hashes] === '#') {
          hashes++;
        }
        if (text[this.pos + hashes] !== '"') {
          return false;
        }
        const pounds = '#'.repeat(hashes);
        const triple = text.startsWith('"""', this.pos + hashes);
        const close = (triple ? '"""' : '"') + pounds;
        this.scanInterpolated(this.pos + hashes + (triple ? 3 : 1), close, hashes === 0, `\\${pounds}(`, ')', !triple);
        return done();
      }
      case 'csharp': {
        // $"..{x}..", @"..""..", $@"..", """raw""", $$"""..{{x}}..""".
        let i = this.pos;
        let dollars = 0;
        let verbatim = false;
        while (text[i] === '$' || text[i] === '@') {
          if (text[i] === '$') {
            dollars++;
          } else {
            verbatim = true;
          }
          i++;
        }
        if (text[i] === "'" && i === this.pos) {
          this.scanSimple(i + 1, "'");
          return done();
        }
        if (text[i] !== '"') {
          return false;
        }
        let quotes = 0;
        while (text[i + quotes] === '"') {
          quotes++;
        }
        // Raw strings (C# 11) cannot be verbatim: `@"""x""` is a verbatim string starting with a quote.
        if (quotes >= 3 && !verbatim) {
          const close = '"'.repeat(quotes);
          this.scanInterpolated(i + quotes, close, false, dollars > 0 ? '{'.repeat(dollars) : undefined, '}'.repeat(Math.max(1, dollars)));
        } else if (verbatim) {
          this.scanVerbatim(i + 1, dollars > 0);
        } else if (dollars > 0) {
          this.scanInterpolated(i + 1, '"', true, '{', '}', true, '{{');
        } else {
          this.scanSimple(i + 1, '"');
        }
        return done();
      }
    }
  }

  /** A one-line string with backslash escapes, ending at `quote` or at the end of the line. */
  private scanSimple(from: number, quote: string): void {
    const text = this.text;
    let i = from;
    while (i < text.length) {
      const ch = text[i];
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === quote) {
        this.advance(i + 1);
        return;
      }
      if (ch === '\n') {
        this.advance(i);
        return;
      }
      i++;
    }
    this.advance(text.length);
  }

  /** C# @"..." strings: no escapes, `""` is a quote, may span lines; `{{` escapes a brace when interpolated. */
  private scanVerbatim(from: number, interpolated: boolean): void {
    const text = this.text;
    let i = from;
    while (i < text.length) {
      if (text[i] === '"') {
        if (text[i + 1] === '"') {
          i += 2;
          continue;
        }
        this.advance(i + 1);
        return;
      }
      if (interpolated && text[i] === '{') {
        if (text[i + 1] === '{') {
          i += 2;
          continue;
        }
        this.advance(i + 1);
        this.skipCode('}');
        i = this.pos;
        continue;
      }
      i++;
    }
    this.advance(text.length);
  }

  /**
   * A string ending at `close`, with backslash escapes when `escapes`, and `open`…`closeExpr`
   * interpolations scanned as code. `singleLine` strings stop at the end of their line.
   */
  private scanInterpolated(from: number, close: string, escapes: boolean, open?: string, closeExpr = '}', singleLine = false, escapedOpen?: string): void {
    const text = this.text;
    let i = from;
    while (i < text.length) {
      const ch = text[i];
      if (open && text.startsWith(open, i) && !(escapedOpen && text.startsWith(escapedOpen, i))) {
        this.advance(i + open.length);
        this.skipCode(closeExpr);
        i = this.pos;
        continue;
      }
      if (escapedOpen && text.startsWith(escapedOpen, i)) {
        i += escapedOpen.length;
        continue;
      }
      if (escapes && ch === '\\') {
        i += 2;
        continue;
      }
      if (text.startsWith(close, i)) {
        this.advance(i + close.length);
        return;
      }
      if (singleLine && ch === '\n') {
        this.advance(i);
        return;
      }
      i++;
    }
    this.advance(text.length);
  }

  /** Code inside an interpolation, up to its closing `close` (brackets balanced); its tokens are not kept. */
  private skipCode(close: string): void {
    this.quiet++;
    const keepLast = this.last;
    let depth = 0;
    const closeChar = close[close.length - 1];
    const openChar = closeChar === ')' ? '(' : closeChar === ']' ? '[' : '{';
    while (this.pos < this.text.length) {
      if (depth === 0 && this.text.startsWith(close, this.pos)) {
        this.pos += close.length;
        break;
      }
      const count = this.emitted;
      this.scanToken();
      const token = this.last;
      if (token && this.emitted > count && token.k === 'p') {
        if (token.t === openChar) {
          depth++;
        } else if (token.t === closeChar) {
          depth--;
        }
      }
    }
    this.quiet--;
    this.last = keepLast;
  }

  /** Python strings; raw ones keep backslashes, but `\\"` still does not end them, so both scan alike. */
  private scanPythonString(startLine: number, startCol: number): void {
    const quote = this.text[this.pos];
    const triple = this.text.startsWith(quote.repeat(3), this.pos);
    const close = triple ? quote.repeat(3) : quote;
    this.scanInterpolated(this.pos + close.length, close, true, undefined, '}', !triple);
    this.emit('s', startLine, startCol, '""');
  }

}
