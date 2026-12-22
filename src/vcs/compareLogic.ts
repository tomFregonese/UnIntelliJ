/** Comparing a file with a branch or a past revision. Pure: no `vscode` import. */

/** One record per commit: the fields below, then the name the file had. */
export const FILE_LOG_FORMAT = '%x1e%H%x1f%s%x1f%an%x1f%ar%x1f';

export interface FileRevision {
  hash: string;
  subject: string;
  author: string;
  date: string;
  /** Path of the file in this commit, from the root of the repository (it may have been renamed since). */
  path: string;
}

/** Reads `git log --follow --name-only -z --format=FILE_LOG_FORMAT -- <file>`. */
export function parseFileLog(output: string): FileRevision[] {
  return output
    .split('\x1e')
    .slice(1)
    .map((record) => {
      const [hash, subject, author, date, names] = record.split('\x1f');
      return { hash, subject, author, date, path: (names ?? '').split('\0').map((name) => name.replace(/^\n/, '')).filter(Boolean)[0] ?? '' };
    })
    .filter((revision) => revision.path !== '');
}

export interface Ref {
  name: string;
  kind: 'branch' | 'remote' | 'tag';
}

/** Reads `git for-each-ref --format=%(refname)`: branches, then remote branches, then tags, without `origin/HEAD`. */
export function parseRefs(output: string): Ref[] {
  const refs = output.split('\n').flatMap((line): Ref[] => {
    const match = /^refs\/(heads|remotes|tags)\/(.+)$/.exec(line.trim());
    if (!match || (match[1] === 'remotes' && match[2].endsWith('/HEAD'))) {
      return [];
    }
    return [{ name: match[2], kind: match[1] === 'heads' ? 'branch' : match[1] === 'tags' ? 'tag' : 'remote' }];
  });
  const order: Ref['kind'][] = ['branch', 'remote', 'tag'];
  return order.flatMap((kind) => refs.filter((ref) => ref.kind === kind));
}
