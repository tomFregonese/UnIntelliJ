/** Declarations of a file, by language. Pure: no `vscode` import (runs in the indexing worker). */

import { braceDeclarations } from './declarations';
import { pythonDeclarations } from './python';
import { IndexedSymbol, languageOf, SK } from './symbols';

/** Bumped when extraction changes: files indexed by an older version are read again. */
export const EXTRACTOR_VERSION = 1;

/** Larger files are listed but their declarations are not read (generated code, bundles). */
export const MAX_PARSED_BYTES = 1_500_000;
/** Most declarations kept per file. */
const MAX_SYMBOLS = 5_000;

/** Declarations of `text`, or undefined when the language is not indexed. */
export function extractSymbols(fileName: string, text: string): IndexedSymbol[] | undefined {
  const language = languageOf(fileName);
  if (!language) {
    return undefined;
  }
  if (minified(text)) {
    return [];
  }
  let symbols: IndexedSymbol[];
  switch (language) {
    case 'python':
      symbols = pythonDeclarations(text);
      break;
    case 'javascript':
      symbols = braceDeclarations(text, 'typescript');
      break;
    default:
      symbols = braceDeclarations(text, language);
  }
  // Constructors repeat their class (`constructor`, `__init__` in other languages): Go to Class finds them.
  const kept = symbols.filter((s) => s.kind !== SK.Constructor);
  return kept.length > MAX_SYMBOLS ? kept.slice(0, MAX_SYMBOLS) : kept;
}

/** Minified or generated on a few huge lines: nothing a person declared there. */
function minified(text: string): boolean {
  if (text.length < 20_000) {
    return false;
  }
  let lines = 1;
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) {
    lines++;
  }
  return text.length / lines > 400;
}
