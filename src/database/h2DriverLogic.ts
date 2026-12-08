/** H2 driver choice. Pure: no `vscode` import. */

/** Version downloaded from Maven Central when no H2 jar is on the machine. */
export const H2_DOWNLOAD_VERSION = '2.3.232';

/** `2.3.232` from `…/h2-2.3.232.jar`. */
export function h2JarVersion(jar: string): string {
  return /h2-([\d.]+)\.jar$/.exec(jar)?.[1] ?? '0';
}

/** Numeric comparison of dotted versions (`1.4.200` < `2.1.214` < `2.3.232`). */
export function compareVersions(a: string, b: string): number {
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) {
      return d;
    }
  }
  return 0;
}
