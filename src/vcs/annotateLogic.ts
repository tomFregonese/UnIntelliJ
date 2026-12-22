/** Git blame shown beside the code (IntelliJ's Annotate). Pure: no `vscode` import. */

export interface BlamedCommit {
  hash: string;
  author: string;
  /** Seconds since 1970. */
  date: number;
  subject: string;
}

/** The commit each line comes from, `undefined` for a line that is not committed. */
export type LineCommits = (BlamedCommit | undefined)[];

/** Reads `git blame --porcelain`: a commit's details are given only the first time it appears. */
export function parseBlame(output: string): LineCommits {
  const commits = new Map<string, BlamedCommit>();
  const lines: LineCommits = [];
  let current: BlamedCommit | undefined;
  for (const line of output.split('\n')) {
    const header = /^([0-9a-f]{40,64}) \d+ \d+/.exec(line);
    if (line.startsWith('\t')) {
      lines.push(current && !/^0+$/.test(current.hash) ? current : undefined);
    } else if (header) {
      current = commits.get(header[1]) ?? { hash: header[1], author: '', date: 0, subject: '' };
      commits.set(current.hash, current);
    } else if (current) {
      const space = line.indexOf(' ');
      const value = line.slice(space + 1);
      switch (line.slice(0, space)) {
        case 'author':
          current.author = value;
          break;
        case 'author-time':
          current.date = Number(value);
          break;
        case 'summary':
          current.subject = value;
          break;
      }
    }
  }
  return lines;
}

/** Follows an edit until the next blame: the lines it touches are no longer those of a commit, the others move. */
export function editLines(lines: LineCommits, startLine: number, endLine: number, text: string): LineCommits {
  const added: LineCommits = new Array<undefined>(text.split('\n').length).fill(undefined);
  if (/^\r?\n/.test(text)) {
    // Enter at the end of a line leaves it as it was.
    added[0] = lines[startLine];
  }
  return [...lines.slice(0, startLine), ...added, ...lines.slice(endLine + 1)];
}

export const AGES = 5;

/** How recent each commit is among those of the file, from 0 (the oldest ones) to `AGES - 1`. */
export function ages(lines: LineCommits): Map<string, number> {
  const commits = [...new Map(lines.flatMap((c) => (c ? [[c.hash, c] as const] : []))).values()].sort((a, b) => a.date - b.date);
  return new Map(commits.map((c, i) => [c.hash, commits.length === 1 ? AGES - 1 : Math.round((i / (commits.length - 1)) * (AGES - 1))]));
}

const MAX_AUTHOR = 18;

/** The text of each line, all of the same width: date, then author. */
export function annotations(lines: LineCommits, formatDate: (seconds: number) => string): { texts: string[]; width: number } {
  const author = (c: BlamedCommit) => (c.author.length > MAX_AUTHOR ? `${c.author.slice(0, MAX_AUTHOR - 1)}…` : c.author);
  const dates = lines.map((c) => (c ? formatDate(c.date) : ''));
  const dateWidth = Math.max(0, ...new Set(dates.map((d) => d.length)));
  const authorWidth = Math.max(0, ...new Set(lines.map((c) => (c ? author(c).length : 0))));
  const width = dateWidth + 1 + authorWidth;
  // No-break spaces: ordinary ones would be collapsed.
  return { texts: lines.map((c, i) => (c ? `${dates[i].padStart(dateWidth)} ${author(c)}` : '').padEnd(width).replaceAll(' ', '\u00a0')), width };
}
