/**
 * Which Git repository the VCS views (Commit, branch widget, Git log) show. Pure: no `vscode` import.
 */
import * as path from 'node:path';

function contains(parent: string, child: string): boolean {
  const relative = path.relative(path.resolve(parent), path.resolve(child));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * Repositories of the workspace: inside a workspace folder, or holding one. Git also opens the
 * repositories of files opened from elsewhere; those are not the project's.
 */
export function workspaceRepositories(roots: readonly string[], folders: readonly string[]): string[] {
  return roots.filter((root) => folders.some((folder) => contains(folder, root) || contains(root, folder)));
}

/**
 * The repository to show, among `roots` (in Git's order):
 * - the active file's one when it belongs to the workspace (several repositories in the workspace);
 * - else the previously shown one, so opening a file from elsewhere changes nothing;
 * - else the one holding the first workspace folder, else the first with a branch loaded, else the first.
 * Files and repositories outside the workspace count only when the workspace has no repository.
 */
export function pickRepository(
  roots: readonly string[],
  folders: readonly string[],
  activeRoot: string | undefined,
  previous: string | undefined,
  hasHead: (root: string) => boolean,
): string | undefined {
  const inWorkspace = workspaceRepositories(roots, folders);
  const candidates = inWorkspace.length > 0 ? inWorkspace : roots;
  if (activeRoot !== undefined && candidates.includes(activeRoot)) {
    return activeRoot;
  }
  if (previous !== undefined && candidates.includes(previous)) {
    return previous;
  }
  const first = folders[0];
  return (first !== undefined ? candidates.find((root) => contains(root, first)) : undefined) ?? candidates.find(hasHead) ?? candidates[0];
}
