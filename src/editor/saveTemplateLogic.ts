import { applyEdits, modify, parse, ParseError } from 'jsonc-parser';

/** Save as Live Template: a selection as a snippet, and the user's snippets file with it. Pure: no `vscode` import. */

/**
 * The lines of the snippet: without the indentation they share, the rest of it as tabs (VS Code
 * indents them as the file they are inserted in), and nothing taken for a variable. `firstIndent`
 * is the indentation of the line where the text starts, when the text starts after it.
 */
export function templateBody(text: string, firstIndent: string, tabSize: number): string[] {
  const width = (blank: string) => [...blank].reduce((w, char) => (char === '\t' ? w + tabSize - (w % tabSize) : w + 1), 0);
  const indent = (line: string) => /^[ \t]*/.exec(line)![0];
  const lines = text.replace(/\s+$/, '').split(/\r?\n/);
  const widths = lines.map((line, i) => width((i === 0 ? firstIndent : '') + indent(line)));
  const shared = Math.min(...widths.filter((_, i) => lines[i].trim()));
  return lines.map((line, i) => {
    const code = line.slice(indent(line).length).replace(/[\\$]/g, '\\$&');
    const left = widths[i] - shared;
    return code && '\t'.repeat(Math.floor(left / tabSize)) + ' '.repeat(left % tabSize) + code;
  });
}

export interface Template {
  prefix: string;
  body: string[];
  description?: string;
}

/** The names already in a snippets file, or undefined when it cannot be read (then it must not be changed). */
export function templateNames(file: string): string[] | undefined {
  if (!file.trim()) {
    return [];
  }
  const errors: ParseError[] = [];
  const content: unknown = parse(file, errors, { allowTrailingComma: true });
  return errors.length === 0 && content && typeof content === 'object' && !Array.isArray(content) ? Object.keys(content) : undefined;
}

/** The file with the template added, or replaced when it has one of this name; the rest, comments included, is kept. */
export function withTemplate(file: string, template: Template): string {
  const text = file.trim() ? file : '{}\n';
  return applyEdits(text, modify(text, [template.prefix], template, { formattingOptions: { insertSpaces: false, tabSize: 4, eol: text.includes('\r\n') ? '\r\n' : '\n' } }));
}
