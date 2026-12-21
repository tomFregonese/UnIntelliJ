/**
 * Commit of some parts of a file only (IntelliJ's check boxes on each changed block). Pure: no `vscode` import.
 *
 * File contents are "binary" strings here (one character per byte, Node's `latin1`): a file that is not
 * UTF-8 goes through unchanged. Only {@link partItems} decodes text, to show it.
 */
import { createHash } from 'node:crypto';
import type { PartItem } from './commitProtocol';

/** A changed block, from `git diff --unified=0`. */
export interface Part {
  /** Tells the part from the others by its content, so it is still known after the lines above it moved. */
  key: string;
  /** First line replaced in the committed version, 1-based; for a pure insertion, the line it goes after. */
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  /** The new lines, each with its line ending (the last one may have none). */
  added: string[];
  removed: string[];
}

const HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** The parts of a single file's `git diff --unified=0`; none for a binary file. */
export function parseParts(diff: string): Part[] {
  const parts: Part[] = [];
  let part: Part | undefined;
  let last: string[] | undefined;
  for (const line of diff.split('\n')) {
    const header = HEADER.exec(line);
    if (header) {
      const count = (value: string | undefined) => (value === undefined ? 1 : Number(value));
      part = { key: '', oldStart: Number(header[1]), oldCount: count(header[2]), newStart: Number(header[3]), newCount: count(header[4]), added: [], removed: [] };
      parts.push(part);
    } else if (part && (line[0] === '+' || line[0] === '-')) {
      last = line[0] === '+' ? part.added : part.removed;
      last.push(`${line.slice(1)}\n`);
    } else if (part && last && line[0] === '\\') {
      // "\ No newline at end of file", about the line just read.
      last.push(last.pop()!.slice(0, -1));
    }
  }
  const seen = new Map<string, number>();
  for (const p of parts) {
    const content = createHash('sha1').update(JSON.stringify([p.removed, p.added])).digest('hex').slice(0, 16);
    const nth = seen.get(content) ?? 0;
    seen.set(content, nth + 1);
    p.key = `${content}.${nth}`;
  }
  return parts;
}

/** The committed content with some of its parts applied. */
export function applyParts(base: string, parts: readonly Part[]): string {
  const lines = base.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  // From the end: the line numbers of the parts above stay right.
  for (const part of [...parts].sort((a, b) => b.oldStart - a.oldStart)) {
    const at = part.oldCount === 0 ? part.oldStart : part.oldStart - 1;
    lines.splice(at, part.oldCount, ...part.added);
  }
  return lines.join('');
}

export function partItems(parts: readonly Part[]): PartItem[] {
  return parts.map((part) => {
    const lines = (part.added.length > 0 ? part.added : part.removed).map((l) => Buffer.from(l, 'latin1').toString('utf8').trim());
    return {
      key: part.key,
      line: Math.max(1, part.newCount === 0 ? part.newStart + 1 : part.newStart),
      added: part.added.length,
      removed: part.removed.length,
      text: (lines.find((l) => /\w/.test(l)) ?? lines.find(Boolean) ?? '').slice(0, 200),
    };
  });
}
