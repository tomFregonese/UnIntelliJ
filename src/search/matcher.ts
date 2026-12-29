/**
 * IntelliJ-style name matching for Search Everywhere. Pure: no `vscode` import.
 *
 * - Characters must appear in order (`usrsvc` matches `UserService`).
 * - Upper-case pattern letters and letters after separators anchor on word starts ("camel humps":
 *   `USvc` matches `UserService`, `u-c` matches `user-card.component.ts`).
 * - A space stands for a separator: the next letter starts a word (`historique component` matches
 *   `historique.component.ts`, IntelliJ).
 * - Exact, prefix and contiguous matches rank higher; shorter names rank higher on ties.
 * - `dir/name` patterns also match the parent path; a trailing `:line[:column]` is a position.
 * - In file names, a space-separated word may also name a parent directory (`bridge application.properties`).
 */

export interface Match {
  score: number;
  /** Matched character indices in the candidate. */
  positions: number[];
}

export interface ParsedQuery {
  /** Name part, lower-cased for matching is done internally. */
  name: string;
  /** Directory part of `dir/name` queries, without trailing slash. */
  path?: string;
  line?: number;
  column?: number;
}

const SEPARATORS = new Set(['/', '\\', '.', '_', '-', ' ', '$', ':', '@']);

function isWordStart(text: string, index: number): boolean {
  if (index === 0) {
    return true;
  }
  const prev = text[index - 1];
  const current = text[index];
  if (SEPARATORS.has(prev)) {
    return true;
  }
  const isUpper = (c: string) => c !== c.toLowerCase() && c === c.toUpperCase();
  const isDigit = (c: string) => c >= '0' && c <= '9';
  return (isUpper(current) && !isUpper(prev)) || (isDigit(current) && !isDigit(prev));
}

export function parseQuery(raw: string): ParsedQuery {
  let text = raw.trim();
  let line: number | undefined;
  let column: number | undefined;
  const position = /:(\d+)(?::(\d+))?$/.exec(text);
  if (position) {
    line = Number(position[1]);
    column = position[2] ? Number(position[2]) : undefined;
    text = text.slice(0, position.index);
  }
  text = text.replace(/\\/g, '/');
  const slash = text.lastIndexOf('/');
  const name = slash >= 0 ? text.slice(slash + 1) : text;
  const path = slash > 0 ? text.slice(0, slash) : undefined;
  return { name, ...(path && { path }), ...(line !== undefined && { line }), ...(column !== undefined && { column }) };
}

/**
 * Matches `pattern` against `candidate`, or returns undefined.
 * Upper-case letters in the pattern must land on word starts; lower-case letters may match anywhere.
 */
export function matchName(typed: string, candidate: string): Match | undefined {
  // `a b` → `aB`: the letter after a space must start a word.
  const pattern = typed.trim().replace(/\s+(\S)/g, (_, c: string) => c.toUpperCase());
  if (pattern.length === 0) {
    return { score: 0, positions: [] };
  }
  if (pattern.length > candidate.length) {
    return undefined;
  }
  const lowerPattern = pattern.toLowerCase();
  const lowerCandidate = candidate.toLowerCase();

  // Fast paths: exact and prefix matches.
  if (lowerCandidate === lowerPattern) {
    return { score: 10_000 - candidate.length, positions: range(0, pattern.length) };
  }
  const prefixStart = lowerCandidate.startsWith(lowerPattern) ? 0 : -1;

  const positions = greedyMatch(pattern, candidate, lowerPattern, lowerCandidate);
  if (!positions) {
    return undefined;
  }

  let score = 0;
  for (let i = 0; i < positions.length; i++) {
    const pos = positions[i];
    if (isWordStart(candidate, pos)) {
      score += 30;
    }
    if (i > 0 && positions[i - 1] === pos - 1) {
      score += 25;
    }
    if (candidate[pos] === pattern[i]) {
      score += 1;
    }
  }
  score -= positions[0] * 2; // earlier is better
  score -= 2 * (positions[positions.length - 1] - positions[0] - (positions.length - 1)); // compact is better
  if (prefixStart === 0) {
    score += 500;
  }
  score -= candidate.length;
  return { score, positions };
}

/**
 * Finds positions for every pattern character, preferring word starts. Upper-case pattern
 * characters must match a word start.
 */
function greedyMatch(pattern: string, candidate: string, lowerPattern: string, lowerCandidate: string): number[] | undefined {
  const positions: number[] = [];
  let from = 0;
  for (let i = 0; i < pattern.length; i++) {
    const char = lowerPattern[i];
    const mustBeWordStart = pattern[i] !== char && i > 0;
    const previous = positions[i - 1];
    let found = -1;
    // Prefer continuing the current run, then the next word start, then any occurrence.
    if (previous !== undefined && !mustBeWordStart && lowerCandidate[previous + 1] === char) {
      found = previous + 1;
    } else {
      for (let j = from; j < lowerCandidate.length; j++) {
        if (lowerCandidate[j] === char && isWordStart(candidate, j)) {
          found = j;
          break;
        }
      }
      if (found < 0 && !mustBeWordStart) {
        found = lowerCandidate.indexOf(char, from);
      }
    }
    if (found < 0) {
      return undefined;
    }
    positions.push(found);
    from = found + 1;
  }
  return positions;
}

function range(start: number, end: number): number[] {
  return Array.from({ length: end - start }, (_, i) => start + i);
}

/**
 * Matches a file query against a file name and its workspace-relative directory.
 * `dir/name` queries require every directory fragment to appear in order in the directory.
 * Space-separated words may also name a directory: `bridge application.properties` (or
 * `application.properties bridge`) finds the application.properties under a `bridge` directory.
 */
export function matchFile(query: ParsedQuery, fileName: string, relativeDir: string): Match | undefined {
  const dir = `/${relativeDir.replace(/\\/g, '/').toLowerCase()}/`;
  let pathBonus = 0;
  if (query.path) {
    let from = 0;
    for (const fragment of query.path.toLowerCase().split(/[/\s]+/).filter(Boolean)) {
      const index = dir.indexOf(fragment, from);
      if (index < 0) {
        return undefined;
      }
      from = index + fragment.length;
    }
    pathBonus = 50;
  }
  const best = bestOf(matchName(query.name, fileName), matchWordsInDir(query.name, fileName, dir));
  return best && { score: best.score + pathBonus, positions: best.positions };
}

/** Most words searched in the directory; more would try too many combinations. */
const MAX_WORDS = 6;
/** Files whose name matches all the words (`user service` → user.service.ts) come first. */
const SPLIT_PENALTY = 20_000;

/**
 * Splits the words of `typed` between the name (kept in order, at least one) and the directory
 * (each found in it, any order), and keeps the best split.
 */
function matchWordsInDir(typed: string, fileName: string, dir: string): Match | undefined {
  const words = typed.trim().split(/\s+/).filter(Boolean);
  if (words.length < 2 || words.length > MAX_WORDS) {
    return undefined;
  }
  let best: Match | undefined;
  // Bit i set: word i is searched in the directory. All set would match every file there.
  for (let mask = 1; mask < (1 << words.length) - 1; mask++) {
    const nameWords: string[] = [];
    let dirScore: number | undefined = 0;
    for (let i = 0; i < words.length && dirScore !== undefined; i++) {
      if (mask & (1 << i)) {
        const score = dirWordScore(words[i].toLowerCase(), dir);
        dirScore = score === undefined ? undefined : dirScore + score;
      } else {
        nameWords.push(words[i]);
      }
    }
    if (dirScore === undefined) {
      continue;
    }
    const name = matchName(nameWords.join(' '), fileName);
    best = bestOf(best, name && { score: name.score + dirScore - SPLIT_PENALTY, positions: name.positions });
  }
  return best;
}

/** A directory word: a whole directory name scores best, then a directory start, then anywhere. */
function dirWordScore(word: string, dir: string): number | undefined {
  if (dir.includes(`/${word}/`)) {
    return 60;
  }
  if (dir.includes(`/${word}`)) {
    return 40;
  }
  return dir.includes(word) ? 20 : undefined;
}

function bestOf(a: Match | undefined, b: Match | undefined): Match | undefined {
  return !a ? b : !b ? a : b.score > a.score ? b : a;
}

/**
 * How closely a match follows the words of `name`, best first: 0 from its first letter (`UDC` in
 * `UserDetailController`), 1 from another word, 2 with letters taken inside words (`UDC` in
 * `audit-documents.component`) or typed words found only in the directory.
 */
export function matchTier(match: Match, name: string): 0 | 1 | 2 {
  const { positions, score } = match;
  const followsWords = positions.every((pos, i) => isWordStart(name, pos) || (i > 0 && positions[i - 1] === pos - 1));
  if (!followsWords || score < -SPLIT_PENALTY / 2) {
    return 2;
  }
  return positions.length === 0 || positions[0] === 0 ? 0 : 1;
}

/** Sorts by descending score, then shorter text, then alphabetically. Stable for equal keys. */
export function rank<T>(items: readonly T[], score: (item: T) => number | undefined, text: (item: T) => string, limit = Infinity): T[] {
  const scored: { item: T; score: number }[] = [];
  for (const item of items) {
    const s = score(item);
    if (s !== undefined) {
      scored.push({ item, score: s });
    }
  }
  scored.sort((a, b) => b.score - a.score || text(a.item).length - text(b.item).length || text(a.item).localeCompare(text(b.item)));
  return scored.slice(0, limit).map((s) => s.item);
}
