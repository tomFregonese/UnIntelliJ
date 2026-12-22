/**
 * How an Angular project runs its tests: `ng test`, with Karma or with Vitest (the default of new
 * projects). Vitest alone could not run them: Angular compiles the tests first. Pure: no `vscode` import.
 */
import { parse } from 'jsonc-parser';
import { namesFilter, quoted } from './discovery';

export interface AngularTests {
  runner: 'karma' | 'vitest';
  /** Name to give to `ng test`, when the workspace has several projects. */
  project?: string;
  /** Folder of the project and of its sources, relative to angular.json, '' for the same folder. */
  root: string;
  sourceRoot: string;
}

interface Workspace {
  projects?: Record<string, { root?: string; sourceRoot?: string } & Partial<Record<'architect' | 'targets', { test?: { builder?: string; options?: { runner?: string } } }>>>;
}

const inside = (file: string, folder: string): boolean => folder === '' || file.startsWith(`${folder}/`);

/** The tests of the project of angular.json that holds `file` (relative to it, `/` separated); undefined when `ng test` does not run them. */
export function angularTests(angularJson: string, file: string): AngularTests | undefined {
  const { projects = {} } = (parse(angularJson) ?? {}) as Workspace;
  const clean = (folder: string | undefined) => (folder ?? '').replace(/^\.?\/+|^\.$|\/+$/g, '');
  const [found] = Object.entries(projects)
    .map(([name, project]) => ({ name, project, root: clean(project.root) }))
    .filter(({ root }) => inside(file, root))
    .sort((a, b) => b.root.length - a.root.length);
  const test = (found?.project.architect ?? found?.project.targets)?.test;
  const runner = test?.builder?.endsWith(':karma') ? 'karma' : test?.builder?.endsWith(':unit-test') ? (test.options?.runner === 'karma' ? 'karma' : 'vitest') : undefined;
  if (!runner) {
    return undefined;
  }
  const { name, project, root } = found;
  return { runner, root, sourceRoot: project.sourceRoot === undefined ? (root ? `${root}/src` : 'src') : clean(project.sourceRoot), ...(Object.keys(projects).length > 1 && { project: name }) };
}

/**
 * `ng test` command for test files and folders (ending with `/`) relative to angular.json, or all of
 * them. `options`: what this version of Angular's test builder knows (Angular 20 has no filter by
 * name and no report file). `reportFile`: also writes Vitest's JSON report there, when it can.
 */
export function angularTestCommand(tests: AngularTests, files: readonly string[], blocks: readonly (readonly string[])[], options: ReadonlySet<string>, reportFile?: string): string {
  const args = ['npx ng test', ...(tests.project ? [quoted(tests.project)] : []), '--watch=false'];
  const own = files.filter((file) => inside(file, tests.root) || inside(`${tests.root}/`, file.replace(/\/$/, '')));
  // Angular does not find the source root itself (or a folder above) given as a folder.
  if (!own.some((file) => file.endsWith('/') && `${tests.sourceRoot}/`.startsWith(file))) {
    args.push(...own.map((file) => `--include ${quoted(file.replace(/\/$/, ''))}`));
  }
  if (tests.runner === 'vitest') {
    if (blocks.length > 0 && options.has('filter')) {
      args.push(`--filter ${quoted(namesFilter(blocks))}`);
    }
    if (reportFile && options.has('outputFile')) {
      // The report file goes with the first reporter.
      args.push(`--reporters=json --reporters=default --output-file=${quoted(reportFile)}`);
    }
  }
  return args.join(' ');
}
