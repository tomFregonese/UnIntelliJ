import type { PlatformPath } from 'node:path';

/** The file and the folders above it, up to the root of the drive. */
export function pathSteps(file: string, { basename, dirname }: Pick<PlatformPath, 'basename' | 'dirname'>): { name: string; path: string }[] {
  const steps = [];
  for (let path = file; ; path = dirname(path)) {
    steps.push({ name: basename(path) || path, path });
    if (dirname(path) === path) {
      return steps;
    }
  }
}
