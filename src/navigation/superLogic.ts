import { tokenize } from '../indexing/lexer';

export interface SuperType {
  name: string;
  line: number;
  character: number;
}

/**
 * What the class or interface declared at `line` extends and implements, in TypeScript or JavaScript.
 * The positions are those of the names, to ask the language server where they are declared.
 */
export function superTypes(text: string, line: number): SuperType[] {
  const tokens = tokenize(text, 'ts');
  let i = tokens.findIndex((token) => token.line >= line && token.k === 'id' && (token.t === 'class' || token.t === 'interface'));
  const result: SuperType[] = [];
  let depth = 0;
  let expected = false;
  for (i++; i > 0 && i < tokens.length; i++) {
    const { k, t } = tokens[i];
    if (k === 'p' && '<([{'.includes(t)) {
      if (t === '{' && depth === 0) {
        break;
      }
      depth++;
    } else if (k === 'p' && '>)]}'.includes(t)) {
      depth--;
    } else if (depth === 0 && k === 'id' && (t === 'extends' || t === 'implements')) {
      expected = true;
    } else if (depth === 0 && t === ',') {
      expected = true;
    } else if (expected && k === 'id' && tokens[i + 1]?.t !== '.') {
      // `ns.Base`: the last name.
      result.push({ name: t, line: tokens[i].line, character: tokens[i].col });
      expected = false;
    }
  }
  return result;
}
