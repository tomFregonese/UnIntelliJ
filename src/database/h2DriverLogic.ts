/** H2 driver choice. Pure: no `vscode` import. */

/**
 * An H2 driver opens only the database files of its own format: 1.4 writes format 1, 2.0 and 2.1
 * format 2, 2.2 and later format 3. `download`: the version proposed when none is on the machine.
 */
const FORMATS = [
  { format: 1, from: '0', before: '2', download: '1.4.200' },
  { format: 2, from: '2', before: '2.2', download: '2.1.214' },
  { format: 3, from: '2.2', before: '3', download: '2.3.232' },
];

/** The format of a database file, from the header its first block holds (`H:2,block:3,…,format:1,…`). */
export function h2FileFormat(header: string): number | undefined {
  const format = /^H:2,[^\n]*?\bformat:(\d+)/.exec(header)?.[1];
  return format ? Number(format) : undefined;
}

/** Whether a driver opens the files of `format` (undefined: not a file, or unknown; any driver will do). */
export function opensFormat(version: string, format: number | undefined): boolean {
  const known = FORMATS.find((f) => f.format === format);
  return !known || (compareVersions(version, known.from) >= 0 && compareVersions(version, known.before) < 0);
}

/** The version to download from Maven Central for the files of `format`. */
export function downloadVersion(format: number | undefined): string {
  return (FORMATS.find((f) => f.format === format) ?? FORMATS[FORMATS.length - 1]).download;
}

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
