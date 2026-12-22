/** Files that go together: an Angular component, its template, its styles and its test. Pure: no `vscode` import. */
import * as path from 'node:path';
import { angularClasses } from './angularLogic';

export type RelatedKind = 'class' | 'component' | 'template' | 'styles' | 'test';

export interface RelatedFile {
  path: string;
  kind: RelatedKind;
}

const TEST = /\.(?:spec|test)\.ts$/;

/**
 * The files related to `file`, without itself. `siblings` are the names of the files of its folder; `read`
 * gives the text of a file, `undefined` when it does not exist.
 */
export async function relatedFiles(file: string, siblings: readonly string[], read: (file: string) => Promise<string | undefined>): Promise<RelatedFile[]> {
  const dir = path.dirname(file);
  const name = path.basename(file);
  const classes = siblings.filter((s) => s.endsWith('.ts') && !s.endsWith('.d.ts') && !TEST.test(s)).map((s) => path.join(dir, s));
  const parts = async (owner: string): Promise<RelatedFile[]> => {
    const components = angularClasses((await read(owner)) ?? '').filter((c) => c.kind === 'component');
    const at = (url: string) => path.resolve(path.dirname(owner), url);
    const test = siblings.find((s) => TEST.test(s) && s.replace(TEST, '.ts') === path.basename(owner));
    return [
      { path: owner, kind: components.length ? 'component' : 'class' },
      ...components.flatMap((c) => (c.templateUrl ? [{ path: at(c.templateUrl), kind: 'template' as const }] : [])),
      ...components.flatMap((c) => c.styleUrls.map((url) => ({ path: at(url), kind: 'styles' as const }))),
      ...(test ? [{ path: path.join(dir, test), kind: 'test' as const }] : []),
    ];
  };

  let found: RelatedFile[] = [];
  if (name.endsWith('.ts')) {
    const owner = path.join(dir, name.replace(TEST, '.ts'));
    found = classes.includes(owner) ? await parts(owner) : [];
  } else if (/\.(?:html|css|scss|sass|less)$/.test(name)) {
    // The components that name this template or style sheet, whatever its own name is.
    found = (await Promise.all(classes.map(parts))).filter((files) => files.some((f) => f.path === file)).flat();
  }
  const unique = [...new Map(found.map((f) => [f.path, f])).values()].filter((f) => f.path !== file);
  const exists = await Promise.all(unique.map(async (f) => (await read(f.path)) !== undefined));
  return unique.filter((_, i) => exists[i]);
}
