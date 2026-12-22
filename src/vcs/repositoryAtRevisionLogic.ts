/** The files of a commit, from `git ls-tree -r -z --full-tree`. Submodules are left out: they have no content here. */
export function parseTree(output: string): string[] {
  return output
    .split('\0')
    .filter((entry) => /^\d+ blob /.test(entry))
    .map((entry) => entry.slice(entry.indexOf('\t') + 1));
}
