/**
 * Reads the local history that VS Code keeps of saved files: one folder per file, named after a hash
 * of its address, with a copy of the file after each save and an index written some minutes later. Pure.
 */

/** A copy of a file, as it was just after a save. */
export interface Copy {
  /** Name in the folder of the file. */
  id: string;
  time: number;
}

/** A file and its copies, the oldest first. */
export interface FileCopies {
  uri: string;
  copies: readonly Copy[];
}

/** Saves of the same file, one after the other without a long pause. */
export interface Change {
  uri: string;
  /** The copy before them; undefined when the history starts with them. */
  before?: Copy;
  first: Copy;
  after: Copy;
  /** Nothing was saved in this file since. */
  latest: boolean;
}

/** Name of the folder of a file, with the hash VS Code uses. */
export function folderName(uri: string): string {
  const step = (hash: number, value: number): number => ((hash << 5) - hash + value) | 0;
  let hash = step(0, 149417);
  for (let i = 0; i < uri.length; i++) {
    hash = step(hash, uri.charCodeAt(i));
  }
  return hash.toString(16);
}

/** The file and copies of a folder; a file the index does not know yet has the time it was written. */
export function readCopies(index: string | undefined, files: readonly Copy[]): { uri?: string; copies: Copy[] } {
  let uri: string | undefined;
  const times = new Map<string, number>();
  try {
    const parsed = JSON.parse(index ?? '{}') as { resource?: string; entries?: { id: string; timestamp: number }[] };
    uri = parsed.resource;
    parsed.entries?.forEach((e) => times.set(e.id, e.timestamp));
  } catch {
    // Being written, or damaged: the files are enough.
  }
  return { uri, copies: files.map(({ id, time }) => ({ id, time: times.get(id) ?? time })).sort((a, b) => a.time - b.time) };
}

/** A longer time between two saves makes two changes of them. */
const PAUSE = 10 * 60_000;

/** The latest changes first. */
export function recentChanges(files: readonly FileCopies[], limit: number): Change[] {
  const saves = files.flatMap(({ uri, copies }) => copies.map((after, i) => ({ uri, first: after, after, before: copies[i - 1] as Copy | undefined, latest: i === copies.length - 1 })));
  saves.sort((a, b) => b.after.time - a.after.time);
  const changes: Change[] = [];
  for (const save of saves) {
    const last = changes.at(-1);
    if (last?.uri === save.uri && last.first.time - save.after.time <= PAUSE) {
      last.before = save.before;
      last.first = save.first;
    } else if (changes.length === limit) {
      break;
    } else {
      changes.push({ ...save });
    }
  }
  return changes;
}
