/** Scratch files: their names and languages. Pure: no `vscode` import. */

export interface Language {
  id: string;
  name: string;
  /** With its dot: `.java`. */
  extension: string;
}

interface Contribution {
  id: string;
  aliases?: string[];
  extensions?: string[];
}

/** The languages a file can be created in, by name, from what the installed extensions declare. */
export function scratchLanguages(contributions: readonly Contribution[]): Language[] {
  // VS Code declares plain text itself, not through an extension.
  const languages = new Map<string, Language>([['plaintext', { id: 'plaintext', name: 'Plain Text', extension: '.txt' }]]);
  for (const { id, aliases, extensions } of contributions) {
    const extension = extensions?.find((e) => /^\.[\w-]+$/.test(e));
    // Several extensions may add to a language; those without a name are internal.
    if (extension && aliases?.[0] && !languages.has(id)) {
      languages.set(id, { id, name: aliases[0], extension });
    }
  }
  return [...languages.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** `scratch.java`, then `scratch_1.java`…, as IntelliJ. */
export function scratchName(existing: readonly string[], extension: string): string {
  const taken = new Set(existing.map((name) => name.toLowerCase()));
  for (let i = 0; ; i++) {
    const name = `scratch${i ? `_${i}` : ''}${extension}`;
    if (!taken.has(name.toLowerCase())) {
      return name;
    }
  }
}
