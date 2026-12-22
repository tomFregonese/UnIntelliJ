/** Text of patches, before `git apply` reads it. Pure: no `vscode` import. */

/** The patch held by a copied text, as git reads it; undefined when there is none. */
export function patchText(text: string): string | undefined {
  if (!/^(?:diff --git |--- \S)/m.test(text)) {
    return undefined;
  }
  // The headers never end with a carriage return: there, the whole text was converted on its way (mail, chat, Windows clipboard).
  const converted = /^(?:diff --git |--- |\+\+\+ ).*\r$/m.test(text);
  const patch = converted ? text.replace(/\r\n/g, '\n') : text;
  return patch.endsWith('\n') ? patch : `${patch}\n`;
}

/** Files of `git apply --numstat -z`. */
export function patchedFiles(numstat: string): string[] {
  return numstat
    .split('\0')
    .filter(Boolean)
    .map((entry) => entry.replace(/^(?:\d+|-)\t(?:\d+|-)\t/, ''));
}

/** `Fix the total (again)` → `Fix_the_total_again` */
export function patchFileName(subject: string): string {
  return `${subject.replace(/[^\p{L}\p{N}.-]+/gu, '_').replace(/^[_.]+|[_.]+$/g, '').slice(0, 60) || 'changes'}.patch`;
}
