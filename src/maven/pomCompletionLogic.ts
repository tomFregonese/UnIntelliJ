/** Which part of a dependency, plugin… is being typed in a pom.xml, and how to complete it. Pure: no `vscode` import. */

export type Coordinate = 'groupId' | 'artifactId' | 'version';

export interface PomContext {
  element: Coordinate;
  block: 'dependency' | 'plugin' | 'parent' | 'extension' | 'exclusion';
  /** Offsets of the value being typed (without the spaces around it). */
  start: number;
  end: number;
  /** The other coordinates of the block, when they are there. */
  groupId?: string;
  artifactId?: string;
  /** Offset of the opening tag of the element, to insert a groupId before it. */
  tagStart: number;
}

const PLUGINS_GROUP = 'org.apache.maven.plugins';

export function pomContext(text: string, offset: number): PomContext | undefined {
  const tagStart = text.lastIndexOf('<', offset - 1);
  const tag = /^<(groupId|artifactId|version)>([^<]*)/.exec(text.slice(tagStart, tagStart + 500));
  if (tagStart < 0 || !tag || offset < tagStart + tag[1].length + 2) {
    return undefined;
  }
  const valueStart = tagStart + tag[1].length + 2;
  // Not closed yet: the value ends with its line.
  const raw = text.startsWith('</', valueStart + tag[2].length) ? tag[2] : tag[2].split(/\r?\n/, 1)[0];
  const start = Math.min(offset, valueStart + (raw.length - raw.trimStart().length));
  const end = Math.max(offset, valueStart + raw.trimEnd().length);

  const open = openBlock(text, tagStart);
  if (!open) {
    return undefined;
  }
  const close = text.indexOf(`</${open.name}>`, end);
  const own = ownText(text.slice(open.end, close < 0 ? end : close));
  const value = (name: Coordinate) => (name === tag[1] ? undefined : new RegExp(`<${name}>\\s*([^<\\s]+)\\s*</${name}>`).exec(own)?.[1]);
  return { element: tag[1] as Coordinate, block: open.name, start, end, groupId: value('groupId'), artifactId: value('artifactId'), tagStart };
}

/** The innermost element open at `offset`, if it is one that has coordinates. */
function openBlock(text: string, offset: number): { name: PomContext['block']; end: number } | undefined {
  const stack: { name: string; end: number }[] = [];
  for (const m of text.slice(0, offset).matchAll(/<!--[\s\S]*?(?:-->|$)|<\?[\s\S]*?\?>|<(\/?)([\w.:-]+)[^<>]*?(\/?)>/g)) {
    if (m[0].startsWith('<!--') && !m[0].endsWith('-->')) {
      return undefined; // In a comment.
    }
    if (!m[2] || m[3]) {
      continue;
    }
    if (!m[1]) {
      stack.push({ name: m[2], end: m.index + m[0].length });
    } else {
      const at = stack.map((e) => e.name).lastIndexOf(m[2]);
      if (at >= 0) {
        stack.length = at;
      }
    }
  }
  const last = stack.at(-1);
  return last && /^(dependency|plugin|parent|extension|exclusion)$/.test(last.name) ? (last as { name: PomContext['block']; end: number }) : undefined;
}

/** Without what is nested: the exclusions of a dependency and the dependencies of a plugin have coordinates too. */
function ownText(block: string): string {
  return block.replace(/<!--[\s\S]*?-->/g, '').replace(/<(exclusions|dependencies|executions|configuration)>[\s\S]*?(<\/\1>|$)/g, '');
}

export interface Artifact {
  groupId: string;
  artifactId: string;
  versions: string[];
}

export interface Suggestion {
  value: string;
  detail?: string;
  /** Group to write as well: the artifact was chosen before its group. */
  groupId?: string;
}

export function suggest(context: PomContext, artifacts: readonly Artifact[]): Suggestion[] {
  const { element, block, artifactId } = context;
  // A plugin without a group is one of Maven's own.
  const groupId = context.groupId ?? (block === 'plugin' ? PLUGINS_GROUP : undefined);
  const usable = block === 'plugin' ? artifacts.filter((a) => /(^maven-.*-plugin$)|(-maven-plugin$)/.test(a.artifactId)) : artifacts;
  switch (element) {
    case 'groupId':
      return [...new Set(usable.filter((a) => !artifactId || a.artifactId === artifactId).map((a) => a.groupId))].sort().map((value) => ({ value }));
    case 'artifactId':
      return usable
        .filter((a) => !context.groupId || a.groupId === context.groupId)
        .map((a) => ({ value: a.artifactId, detail: a.groupId, groupId: a.groupId === groupId ? undefined : a.groupId }))
        .sort((a, b) => a.value.localeCompare(b.value) || a.detail.localeCompare(b.detail));
    case 'version':
      return (artifacts.find((a) => a.groupId === groupId && a.artifactId === artifactId)?.versions ?? []).map((value) => ({ value }));
  }
}

/** Latest first, a release before its release candidates and snapshots. */
export function compareMavenVersions(a: string, b: string): number {
  const parts = (v: string) => v.toLowerCase().split(/[.\-_+]|(?<=\d)(?=[a-z])|(?<=[a-z])(?=\d)/).filter(Boolean);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const difference = weight(y[i]) - weight(x[i]) || (/^\d/.test(y[i] ?? '') ? 0 : (y[i] ?? '').localeCompare(x[i] ?? ''));
    if (difference) {
      return difference;
    }
  }
  return 0;
}

const QUALIFIERS = ['alpha', 'a', 'beta', 'b', 'milestone', 'm', 'rc', 'cr', 'snapshot'];

function weight(part: string | undefined): number {
  if (part === undefined || /^(final|ga|release|0+)$/.test(part)) {
    return 0;
  }
  if (/^\d+$/.test(part)) {
    return Number(part);
  }
  const qualifier = QUALIFIERS.indexOf(part);
  return qualifier < 0 ? 0.5 : (qualifier - QUALIFIERS.length) / 10;
}
