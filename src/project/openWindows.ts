/**
 * Projects open in other VS Code windows, for the project widget. VS Code has no API listing its
 * windows: each window running UnIntelliJ records its project in a small shared file, with the
 * process id of its extension host so entries of closed or crashed windows are dropped.
 */
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import * as path from 'node:path';
import { DATA_DIR } from '../config/dataDir';

export const OPEN_WINDOWS_FILE = path.join(DATA_DIR, 'open-windows.json');

export interface OpenWindow {
  /** Folder or .code-workspace URI, as `Uri.toString()`. */
  uri: string;
  label: string;
  pid: number;
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: the process exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Pure: entries kept after `pid` (re)registers `entry` (or unregisters when undefined), without dead processes. */
export function updateWindows(windows: readonly OpenWindow[], pid: number, entry: Omit<OpenWindow, 'pid'> | undefined, alive: (pid: number) => boolean): OpenWindow[] {
  const others = windows.filter((w) => w.pid !== pid && alive(w.pid));
  return entry ? [...others, { ...entry, pid }] : others;
}

function read(file: string): OpenWindow[] {
  try {
    const data: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return Array.isArray(data) ? data.filter((w): w is OpenWindow => typeof w?.uri === 'string' && typeof w?.label === 'string' && typeof w?.pid === 'number') : [];
  } catch {
    return [];
  }
}

/**
 * Records (or with `entry` undefined, removes) this window's project. Synchronous: when a window closes, VS Code
 * ends the process without waiting for anything pending.
 */
export function registerWindow(entry: Omit<OpenWindow, 'pid'> | undefined, file = OPEN_WINDOWS_FILE): void {
  const windows = updateWindows(read(file), process.pid, entry, isAlive);
  mkdirSync(path.dirname(file), { recursive: true });
  removeLeftovers(file);
  // Written then renamed, so another window never reads half a file.
  const temp = `${file}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(windows, undefined, 2));
  renameSync(temp, file);
}

/** Up to 0.9.9, a window closing could leave its temporary file behind. */
function removeLeftovers(file: string): void {
  const prefix = `${path.basename(file)}.`;
  for (const name of readdirSync(path.dirname(file))) {
    const pid = name.startsWith(prefix) && /^(\d+)\.tmp$/.exec(name.slice(prefix.length))?.[1];
    if (pid && !isAlive(Number(pid))) {
      rmSync(path.join(path.dirname(file), name), { force: true });
    }
  }
}

/** Projects open in the other windows, in the order they were opened. */
export function otherWindows(file = OPEN_WINDOWS_FILE): OpenWindow[] {
  return read(file).filter((w) => w.pid !== process.pid && isAlive(w.pid));
}
