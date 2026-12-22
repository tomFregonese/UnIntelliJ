/**
 * The dependencies of a project as Maven resolves them: parents, managed versions, imported BOMs, nearest version
 * wins, exclusions, scopes. Read from the poms on the machine only. Pure: no `vscode` import.
 */
import { parseXml, XmlElement } from '../xml';

export interface Coordinates {
  groupId: string;
  artifactId: string;
  version: string;
}

interface Declared {
  groupId: string;
  artifactId: string;
  version?: string;
  type: string;
  classifier: string;
  scope?: string;
  optional: boolean;
  exclusions: string[];
}

/** One pom as written, before its parents are applied. */
export interface RawPom {
  groupId?: string;
  artifactId: string;
  version?: string;
  parent?: Coordinates;
  properties: Record<string, string>;
  managed: Declared[];
  dependencies: Declared[];
}

export interface DependencyNode extends Coordinates {
  type: string;
  classifier: string;
  scope: string;
  optional: boolean;
  /** Version kept elsewhere in the tree instead of this one; what is under it is there. */
  omittedFor?: string;
  /** Its pom is not in the local repository: what it brings is unknown. */
  missing?: boolean;
  children: DependencyNode[];
}

export type PomLoader = (coordinates: Coordinates) => Promise<RawPom | undefined>;

const child = (element: XmlElement | undefined, name: string) => element?.children.find((c) => c.name === name);
const all = (element: XmlElement | undefined, name: string) => element?.children.filter((c) => c.name === name) ?? [];
const text = (element: XmlElement | undefined, name: string) => child(element, name)?.text.trim() || undefined;

export function parseRawPom(xml: string): RawPom {
  const project = child(parseXml(xml), 'project');
  const parent = child(project, 'parent');
  const declared = (d: XmlElement): Declared => ({
    groupId: text(d, 'groupId') ?? '',
    artifactId: text(d, 'artifactId') ?? '',
    version: text(d, 'version'),
    type: text(d, 'type') ?? 'jar',
    classifier: text(d, 'classifier') ?? '',
    scope: text(d, 'scope'),
    optional: text(d, 'optional') === 'true',
    exclusions: all(child(d, 'exclusions'), 'exclusion').map((e) => `${text(e, 'groupId') ?? '*'}:${text(e, 'artifactId') ?? '*'}`),
  });
  return {
    groupId: text(project, 'groupId'),
    artifactId: text(project, 'artifactId') ?? '',
    version: text(project, 'version'),
    parent: parent && { groupId: text(parent, 'groupId') ?? '', artifactId: text(parent, 'artifactId') ?? '', version: text(parent, 'version') ?? '' },
    properties: Object.fromEntries((child(project, 'properties')?.children ?? []).map((p) => [p.name, p.text.trim()])),
    managed: all(child(child(project, 'dependencyManagement'), 'dependencies'), 'dependency').map(declared),
    dependencies: all(child(project, 'dependencies'), 'dependency').map(declared),
  };
}

interface Effective {
  managed: Map<string, Declared>;
  /** Its own first, then those of its parents: between two at the same distance, the first wins. */
  dependencies: Declared[];
}

const keyOf = (d: { groupId: string; artifactId: string; type: string; classifier: string }) => `${d.groupId}:${d.artifactId}:${d.type}:${d.classifier}`;
const MAX_PARENTS = 30;

export class DependencyResolver {
  /** Poms with their parents applied, by coordinates: the same ones come back all over a tree. */
  private readonly effective = new Map<string, Promise<Effective | undefined>>();

  constructor(private readonly load: PomLoader) {}

  async tree(pom: RawPom): Promise<DependencyNode[]> {
    const project = await this.build(pom);
    const roots: DependencyNode[] = [];
    const kept = new Map<string, DependencyNode>();
    /** Scope written in the pom that asks for it, before the one of its parent narrows it. */
    const declared = new Map<DependencyNode, string>();
    let level: { node: DependencyNode; excluded: string[] }[] = [];

    const add = (d: Declared, siblings: DependencyNode[], next: typeof level, parent?: { node: DependencyNode; excluded: string[] }): void => {
      const managed = project.managed.get(keyOf(d));
      // The project's managed versions apply to everything below; its own dependencies keep what they declare.
      const version = (parent ? (managed?.version ?? d.version) : (d.version ?? managed?.version)) ?? '';
      const declaredScope = (parent ? (managed?.scope ?? d.scope) : (d.scope ?? managed?.scope)) ?? 'compile';
      const scope = parent ? transitiveScope(parent.node.scope, declaredScope) : declaredScope;
      if (!scope || (parent && (d.optional || parent.excluded.some((e) => matches(e, d))))) {
        return;
      }
      const node: DependencyNode = { groupId: d.groupId, artifactId: d.artifactId, version, type: d.type, classifier: d.classifier, scope, optional: d.optional, children: [] };
      siblings.push(node);
      declared.set(node, declaredScope);
      const winner = kept.get(keyOf(d));
      if (winner) {
        node.omittedFor = winner.version;
        return;
      }
      kept.set(keyOf(d), node);
      next.push({ node, excluded: [...(parent?.excluded ?? []), ...d.exclusions, ...(managed?.exclusions ?? [])] });
    };

    for (const d of project.dependencies) {
      add(d, roots, level);
    }
    // Level by level: the version closest to the project wins, then the first declared.
    while (level.length > 0) {
      const poms = await Promise.all(level.map(({ node }) => (node.scope === 'system' ? undefined : this.effectiveOf(node))));
      const next: typeof level = [];
      level.forEach((entry, i) => {
        const pom = poms[i];
        entry.node.missing = !pom && entry.node.scope !== 'system';
        for (const d of pom?.dependencies ?? []) {
          const managed = pom!.managed.get(keyOf(d));
          add({ ...d, version: d.version ?? managed?.version, scope: d.scope ?? managed?.scope, exclusions: [...d.exclusions, ...(managed?.exclusions ?? [])] }, entry.node.children, next, entry);
        }
      });
      level = next;
    }
    widenScopes(roots, kept, declared);
    return roots;
  }

  private effectiveOf(coordinates: Coordinates): Promise<Effective | undefined> {
    const key = `${coordinates.groupId}:${coordinates.artifactId}:${coordinates.version}`;
    let found = this.effective.get(key);
    if (!found) {
      found = this.load(coordinates).then((pom) => pom && this.build(pom, key));
      this.effective.set(key, found);
    }
    return found;
  }

  private async build(pom: RawPom, self?: string): Promise<Effective> {
    const chain = [pom];
    while (chain.at(-1)!.parent && chain.length < MAX_PARENTS) {
      const parent = await this.load(chain.at(-1)!.parent!);
      if (!parent) {
        break;
      }
      chain.push(parent);
    }
    const properties: Record<string, string> = Object.assign({}, ...chain.map((p) => p.properties).reverse());
    const own = { groupId: pom.groupId ?? pom.parent?.groupId ?? '', artifactId: pom.artifactId, version: pom.version ?? pom.parent?.version ?? '' };
    for (const [name, value] of Object.entries(own)) {
      properties[`project.${name}`] = properties[`pom.${name}`] = value;
    }
    if (pom.parent) {
      properties['project.parent.version'] = pom.parent.version;
      properties['project.parent.groupId'] = pom.parent.groupId;
    }
    const resolve = <T extends string | undefined>(value: T): T => {
      let result: string | undefined = value;
      for (let i = 0; i < 10 && result?.includes('${'); i++) {
        result = result.replace(/\$\{([^}]+)\}/g, (whole, name: string) => properties[name] ?? whole);
      }
      return result as T;
    };
    const interpolate = (d: Declared): Declared => ({ ...d, groupId: resolve(d.groupId), artifactId: resolve(d.artifactId), version: plainVersion(resolve(d.version)), classifier: resolve(d.classifier), type: resolve(d.type) });

    const dependencies = new Map<string, Declared>();
    const managed = new Map<string, Declared>();
    const imports: Declared[] = [];
    for (const level of chain) {
      for (const d of level.dependencies.map(interpolate)) {
        if (!dependencies.has(keyOf(d))) {
          dependencies.set(keyOf(d), d);
        }
      }
      for (const d of level.managed.map(interpolate)) {
        if (d.scope === 'import' && d.type === 'pom') {
          imports.push(d);
        } else if (!managed.has(keyOf(d))) {
          managed.set(keyOf(d), d);
        }
      }
    }
    // What is written in the pom and its parents comes before what they import.
    for (const { groupId, artifactId, version } of imports) {
      const key = `${groupId}:${artifactId}:${version ?? ''}`;
      const bom = version && key !== self ? await this.effectiveOf({ groupId, artifactId, version }) : undefined;
      bom?.managed.forEach((d, k) => managed.has(k) || managed.set(k, d));
    }
    return { managed, dependencies: [...dependencies.values()] };
  }
}

/**
 * A dependency found at several places gets the widest of its scopes, except when the project chose it itself, and what
 * it brings follows: widening one may widen others, until nothing changes.
 */
function widenScopes(roots: readonly DependencyNode[], kept: ReadonlyMap<string, DependencyNode>, declared: ReadonlyMap<DependencyNode, string>): void {
  const direct = new Set(roots);
  for (let changed = true; changed; ) {
    changed = false;
    const visit = (parent: DependencyNode): void => {
      for (const node of parent.children) {
        const scope = transitiveScope(parent.scope, declared.get(node)!) ?? node.scope;
        for (const target of new Set([node, kept.get(keyOf(node))!])) {
          if (!direct.has(target) && SCOPES.indexOf(scope) < SCOPES.indexOf(target.scope)) {
            target.scope = scope;
            changed = true;
          }
        }
        visit(node);
      }
    };
    roots.forEach(visit);
  }
}

/** `[1.2]` asks for exactly 1.2; other ranges need the network: their first bound is shown. */
function plainVersion(version: string | undefined): string | undefined {
  return version && /^[[(]/.test(version) ? /[\w][^,\])]*/.exec(version)?.[0] : version;
}

/** Widest first. */
const SCOPES = ['compile', 'runtime', 'provided', 'system', 'test'];

function transitiveScope(parent: string, own: string): string | undefined {
  if (own !== 'compile' && own !== 'runtime') {
    return undefined;
  }
  return parent === 'compile' ? own : parent === 'system' ? undefined : parent;
}

function matches(exclusion: string, d: Declared): boolean {
  const [groupId, artifactId] = exclusion.split(':');
  return (groupId === '*' || groupId === d.groupId) && (artifactId === '*' || artifactId === d.artifactId);
}

/** `group:artifact:version` with what differs from the usual, as IntelliJ's Dependencies node shows it. */
export function nodeLabel(node: DependencyNode): { label: string; notes: string[] } {
  const label = [node.groupId, node.artifactId, node.type === 'jar' ? '' : node.type, node.classifier, node.version].filter(Boolean).join(':');
  return { label, notes: [node.scope === 'compile' ? '' : node.scope, node.optional ? 'optional' : ''].filter(Boolean) };
}
