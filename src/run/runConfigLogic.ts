/**
 * Saved run configurations (IntelliJ's "Run/Debug Configurations": npm, Database Script). Pure: no `vscode` import.
 */
/** Same as packageManager.ts (kept here so that the webview bundle needs no Node types). */
type PackageManager = 'npm' | 'yarn' | 'pnpm';

export interface NpmConfigData {
  id: string;
  name: string;
  /** package.json URI (`Uri.toString()`); configurations are stored per workspace. */
  packageJson: string;
  script: string;
  /** Extra arguments passed to the script. */
  args: string;
  /** Environment variables, IntelliJ style: `NAME=value;OTHER=value`. */
  env: string;
}

/** IntelliJ's "Database Script": a .sql file run on a data source. */
export interface SqlConfigData {
  kind: 'sql';
  id: string;
  name: string;
  /** Path of the .sql file. */
  file: string;
  /** Data source id; empty: asked at each run. */
  sourceId: string;
  /** Database of the server; empty: the data source's own. */
  database: string;
  /** Search path; empty: the server's default. */
  schema: string;
}

/** npm ones have no `kind`: they were the only ones first. */
export type SavedConfigData = NpmConfigData | SqlConfigData;

export function isSqlConfig(config: SavedConfigData): config is SqlConfigData {
  return 'kind' in config && config.kind === 'sql';
}

/** `NAME=value;OTHER=value` → object; entries without `=` are ignored. */
export function parseEnv(text: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const part of text.split(/[;\n]/)) {
    const index = part.indexOf('=');
    if (index > 0) {
      env[part.slice(0, index).trim()] = part.slice(index + 1).trim();
    }
  }
  return env;
}

/** Command line of a script with arguments (`npm run x -- args`, `yarn x args`, `pnpm run x args`). */
export function npmCommandLine(packageManager: PackageManager, script: string, args = ''): string {
  const base = packageManager === 'yarn' ? `yarn ${script}` : `${packageManager} run ${script}`;
  const extra = args.trim();
  if (!extra) {
    return base;
  }
  return packageManager === 'npm' ? `${base} -- ${extra}` : `${base} ${extra}`;
}

/** First free name like IntelliJ's "Unnamed", "Unnamed (1)"… */
export function uniqueName(base: string, taken: readonly string[]): string {
  if (!taken.includes(base)) {
    return base;
  }
  for (let i = 1; ; i++) {
    const candidate = `${base} (${i})`;
    if (!taken.includes(candidate)) {
      return candidate;
    }
  }
}

export function newConfigId(): string {
  return `saved:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/** Maven goals run from the Maven tool window: IntelliJ keeps them as temporary run configurations. */
export interface MavenRunData {
  id: string;
  /** "demo [clean,install]" */
  name: string;
  /** Directory the command runs in (the project's root, where the wrapper is). */
  cwd: string;
  executable: string;
  args: string[];
  /** Workspace folder URI (`Uri.toString()`). */
  folder?: string;
}

export const MAVEN_RUNS_KEY = 'maven.recentRuns';
/** IntelliJ keeps 5 temporary configurations by default. */
export const MAX_MAVEN_RUNS = 5;

/** Adds or moves `run` to the top of the recent Maven runs. */
export function rememberMavenRun(runs: readonly MavenRunData[], run: MavenRunData): MavenRunData[] {
  return [run, ...runs.filter((r) => r.id !== run.id)].slice(0, MAX_MAVEN_RUNS);
}
