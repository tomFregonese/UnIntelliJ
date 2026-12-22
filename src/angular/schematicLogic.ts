export interface Schematic {
  /** What `ng generate` takes: `component`, `@ngrx/schematics:feature`. */
  id: string;
  description: string;
  /** Path of its options, relative to the collection file. */
  schema?: string;
}

export const ANGULAR_COLLECTION = '@schematics/angular';

/** Created all the time: first in the list, in this order. */
const COMMON = ['component', 'service', 'directive', 'pipe', 'guard', 'interceptor', 'resolver', 'interface', 'class', 'enum', 'module'];

interface CollectionFile {
  extends?: string | string[];
  schematics?: Record<string, { description?: string; hidden?: boolean; private?: boolean; schema?: string }>;
}

/** The schematics a collection offers, without those `ng add` and `ng update` use. */
export function parseCollection(name: string, collection: CollectionFile): Schematic[] {
  const rank = (id: string) => (COMMON.indexOf(id) + COMMON.length + 1) % (COMMON.length + 1);
  return Object.entries(collection.schematics ?? {})
    .filter(([id, schematic]) => !schematic.hidden && !schematic.private && id !== 'ng-add')
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([id, schematic]) => ({ id: name === ANGULAR_COLLECTION ? id : `${name}:${id}`, description: schematic.description ?? '', schema: schematic.schema }));
}

export function extendedCollections(collection: CollectionFile): string[] {
  return [collection.extends ?? []].flat();
}

/** The collections `ng generate` looks in: `cli.schematicCollections` of angular.json, else Angular's own. */
export function collectionsOf(angularJson: { cli?: { schematicCollections?: unknown } }): string[] {
  const names = angularJson.cli?.schematicCollections;
  return Array.isArray(names) && names.length > 0 ? names.filter((n): n is string => typeof n === 'string') : [ANGULAR_COLLECTION];
}

interface SchemaFile {
  properties?: Record<string, { type?: unknown; default?: unknown; visible?: boolean; 'x-deprecated'?: unknown; $default?: { $source?: string } }>;
}

/** The options worth typing after the name: `--inline-style`, `--no-standalone`, `--style=`. */
export function optionsOf(schema: SchemaFile): string[] {
  return Object.entries(schema.properties ?? {})
    .filter(([name, p]) => !['name', 'path', 'project'].includes(name) && p.visible !== false && !p['x-deprecated'] && p.$default?.$source !== 'argv')
    .map(([name, p]) => {
      const dashed = name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
      return p.type !== 'boolean' ? `--${dashed}=` : p.default === true ? `--no-${dashed}` : `--${dashed}`;
    });
}

/** The files `ng generate` says it created, relative to the folder of angular.json. */
export function createdFiles(output: string): string[] {
  return [...output.matchAll(/^CREATE (.+) \(\d+ bytes\)\s*$/gm)].map((m) => m[1]);
}

/** The file to open: the class, not its test, template or styles. */
export function mainFile(files: readonly string[]): string | undefined {
  return files.find((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts')) ?? files[0];
}
