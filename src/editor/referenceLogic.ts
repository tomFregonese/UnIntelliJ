import { extractSymbols } from '../indexing/extract';
import { CLASS_KINDS } from '../indexing/symbols';

/**
 * IntelliJ's reference to the declaration whose name is at this position: `com.acme.UserService#save`
 * in Java and Kotlin, `src/user.service.ts:UserService.save` elsewhere. Undefined when no name is declared there.
 */
export function referenceAt(relativePath: string, text: string, line: number, character: number): string | undefined {
  const symbols = extractSymbols(relativePath, text) ?? [];
  const symbol = symbols.find((s) => s.line === line && character >= s.character && character <= s.character + s.name.length);
  if (!symbol) {
    return undefined;
  }
  if (!/\.(java|kt)$/.test(relativePath)) {
    return `${relativePath}:${symbol.container ? `${symbol.container}.` : ''}${symbol.name}`;
  }
  const pack = /^\s*package\s+([\w.]+)/m.exec(text)?.[1];
  const container = symbol.container === pack ? undefined : symbol.container;
  const isType = CLASS_KINDS.has(symbol.kind);
  const owner = [pack, container].filter(Boolean).join('.');
  return owner ? `${owner}${isType ? '.' : '#'}${symbol.name}` : symbol.name;
}
