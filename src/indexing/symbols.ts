/** Declarations found in a file. Pure: no `vscode` import (runs in the indexing worker). */

/** `vscode.SymbolKind` values (the worker cannot import `vscode`). */
export const SK = {
  Module: 1,
  Namespace: 2,
  Package: 3,
  Class: 4,
  Method: 5,
  Property: 6,
  Field: 7,
  Constructor: 8,
  Enum: 9,
  Interface: 10,
  Function: 11,
  Variable: 12,
  Constant: 13,
  EnumMember: 21,
  Struct: 22,
  Event: 23,
} as const;

/** Kinds listed by Go to Class (IntelliJ's Classes tab), like the language servers' answers. */
export const CLASS_KINDS: ReadonlySet<number> = new Set([SK.Class, SK.Interface, SK.Enum, SK.Struct]);

export interface IndexedSymbol {
  name: string;
  kind: number;
  /** Position of the name, 0-based. */
  line: number;
  character: number;
  /** Enclosing type (`Outer.Inner`) for members; package or namespace for top-level types. */
  container?: string;
}

export type Language = 'java' | 'kotlin' | 'typescript' | 'javascript' | 'csharp' | 'go' | 'swift' | 'python';

const EXTENSIONS: Record<string, Language> = {
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  ts: 'typescript',
  tsx: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  cs: 'csharp',
  go: 'go',
  swift: 'swift',
  py: 'python',
  pyi: 'python',
};

/** Language whose declarations the index extracts, from the file name; undefined for others. */
export function languageOf(fileName: string): Language | undefined {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.min.js') || lower.endsWith('.bundle.js')) {
    return undefined;
  }
  const dot = lower.lastIndexOf('.');
  return dot < 0 ? undefined : EXTENSIONS[lower.slice(dot + 1)];
}
