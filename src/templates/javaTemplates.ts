import type { JavaScope, JavaVariable } from './javaScope';

/**
 * IntelliJ's Java live templates, adapted from java/java-impl/resources/liveTemplates/Java.xml of
 * intellij-community (Apache License 2.0). The values IntelliJ computes (nearest list, type of its
 * elements, free index name) are guessed from the text before the caret.
 */
export interface LiveTemplate {
  name: string;
  description: string;
  /** Where IntelliJ offers it. */
  places: readonly (JavaScope['place'] | 'afterIf' | 'argument')[];
  /** Body in VS Code's snippet syntax. */
  body: (scope: JavaScope) => string;
  /** Classes the body needs. */
  imports?: readonly string[];
}

const PRIMITIVES = new Set(['int', 'long', 'short', 'byte', 'char', 'boolean', 'float', 'double']);
const NUMBERS = new Set(['int', 'long', 'float', 'double']);

export function indexName(scope: JavaScope): string {
  const used = new Set(scope.variables.map((v) => v.name));
  return [...'ijklmn'].find((name) => !used.has(name)) ?? 'i';
}

export const isArray = (v: JavaVariable) => v.type.endsWith('[]');
const isGeneric = (pattern: RegExp) => (v: JavaVariable) => pattern.test(v.type.replace(/<.*$/s, '').replace(/^.*\./, ''));
const isList = isGeneric(/List$|^Vector$/);
export const isCollection = isGeneric(/(List|Set|Collection|Queue|Deque|Vector)$/);
export const isIterable = (v: JavaVariable) => isArray(v) || isCollection(v) || isGeneric(/Iterable$/)(v);
const isMap = isGeneric(/Map$/);
const isObject = (v: JavaVariable) => !PRIMITIVES.has(v.type);

/** Type arguments at the first level: `Map<String, List<User>>` gives `String` and `List<User>`. */
export function typeArguments(type: string): string[] {
  const open = type.indexOf('<');
  if (open < 0) {
    return [];
  }
  const result = [''];
  let depth = 0;
  for (const c of type.slice(open + 1, type.lastIndexOf('>'))) {
    depth += c === '<' ? 1 : c === '>' ? -1 : 0;
    if (c === ',' && depth === 0) {
      result.push('');
    } else {
      result[result.length - 1] += c;
    }
  }
  return result.map((t) => t.trim().replace(/^\? extends /, '').replace(/^\?.*$/, 'Object'));
}

export function elementType(v: JavaVariable | undefined): string | undefined {
  return v && (isArray(v) ? v.type.slice(0, -2) : (typeArguments(v.type)[0] ?? 'Object'));
}

/** Name for one element: `users` gives `user`; otherwise from the type, `OrderLine` gives `orderLine`. */
export function elementName(collection: string | undefined, type: string | undefined, scope: JavaScope): string {
  const used = new Set(scope.variables.map((v) => v.name));
  const singular = collection && (/ies$/.test(collection) ? collection.replace(/ies$/, 'y') : /(ss|x|ch|sh)es$/.test(collection) ? collection.slice(0, -2) : /[^s]s$/.test(collection) ? collection.slice(0, -1) : undefined);
  const simple = type?.replace(/<.*$/s, '').replace(/^.*\./, '').replace(/\[\]/g, '');
  const fromType = simple && (PRIMITIVES.has(simple) || simple === 'String' || simple === 'Object' ? simple[0].toLowerCase() : simple[0].toLowerCase() + simple.slice(1));
  return [singular, fromType, 'item', 'element'].find((name) => name && /^[\p{L}_$][\p{L}\p{N}_$]+$|^[a-z]$/u.test(name) && !used.has(name)) ?? 'item';
}

const escape = (text: string) => text.replace(/[\\$}]/g, '\\$&');
const stop = (index: number, text?: string) => (text ? `\${${index}:${escape(text)}}` : `$${index}`);

/** A type known from the variable is plain text, like in IntelliJ; an unknown one is a field to fill. */
const known = (index: number, type: string | undefined, fallback: string) => (type ? escape(type) : stop(index, fallback));

const loop = (header: string, ...lines: string[]) => [`${header} {`, ...lines.map((l) => `\t${l}`), '\t$0', '}'].join('\n');
const nearest = (scope: JavaScope, test: (v: JavaVariable) => boolean) => scope.variables.find(test);

const STATEMENT = ['statement'] as const;
const DECLARATION = ['declaration'] as const;

/** Loop over an array or a list by index. */
function indexed(scope: JavaScope, test: (v: JavaVariable) => boolean, fallback: string, header: (i: string, v: string) => string, get: (i: string, v: string) => string): string {
  const source = nearest(scope, test);
  const type = elementType(source);
  const i = stop(1, indexName(scope));
  const name = stop(2, source?.name ?? fallback);
  // The same field written twice follows the first one.
  return loop(header(i, name), `${known(3, type, 'Object')} ${stop(4, elementName(source?.name, type, scope))} = ${get('$1', '$2')};`);
}

const print = (stream: string) => () => `System.${stream}.println($0);`;
const main = () => 'public static void main(String[] args) {\n\t$0\n}';

export const JAVA_TEMPLATES: readonly LiveTemplate[] = [
  { name: 'sout', description: 'Prints a string to System.out', places: STATEMENT, body: print('out') },
  { name: 'serr', description: 'Prints a string to System.err', places: STATEMENT, body: print('err') },
  { name: 'souf', description: 'Prints a formatted string to System.out', places: STATEMENT, body: () => 'System.out.printf("$0");' },
  {
    name: 'soutm',
    description: 'Prints current class and method names to System.out',
    places: STATEMENT,
    body: (s) => `System.out.println("${escape([s.className, s.methodName].filter(Boolean).join('.'))}");`,
  },
  {
    name: 'soutp',
    description: 'Prints method parameter names and values to System.out',
    places: STATEMENT,
    body: (s) =>
      s.parameters.length === 0
        ? 'System.out.println($0);'
        : `System.out.println(${s.parameters.map((p, i) => `"${i ? ', ' : ''}${escape(p.name)} = " + ${escape(isArray(p) ? `java.util.Arrays.toString(${p.name})` : p.name)}`).join(' + ')});`,
  },
  { name: 'soutv', description: 'Prints a value to System.out', places: STATEMENT, body: (s) => `System.out.println("$1 = " + ${stop(1, s.variables[0]?.name ?? 'expr')});` },
  { name: 'soutc', description: 'System.out::println', places: ['argument'], body: () => 'System.out::println' },
  { name: 'serrc', description: 'System.err::println', places: ['argument'], body: () => 'System.err::println' },

  { name: 'psvm', description: 'main() method declaration', places: DECLARATION, body: main },
  { name: 'main', description: 'main() method declaration', places: DECLARATION, body: main },
  { name: 'psf', description: 'public static final', places: DECLARATION, body: () => 'public static final ' },
  { name: 'prsf', description: 'private static final', places: DECLARATION, body: () => 'private static final ' },
  { name: 'psfi', description: 'public static final int', places: DECLARATION, body: () => 'public static final int ' },
  { name: 'psfs', description: 'public static final String', places: DECLARATION, body: () => 'public static final String ' },
  {
    name: 'geti',
    description: 'Inserts singleton method getInstance',
    places: DECLARATION,
    body: (s) => `public static ${known(1, s.className, 'Object')} getInstance() {\n\treturn ${stop(2, nearest(s, (v) => v.type === s.className)?.name ?? 'null')};\n}`,
  },
  { name: 'St', description: 'String', places: ['statement', 'declaration'], body: () => 'String ' },
  { name: 'thr', description: 'throw new', places: STATEMENT, body: () => 'throw new ' },

  { name: 'fori', description: 'Create iteration loop', places: STATEMENT, body: (s) => loop(`for (int ${stop(1, indexName(s))} = 0; $1 < $2; $1++)`) },
  {
    name: 'iter',
    description: 'Iterate Iterable or array',
    places: STATEMENT,
    body: (s) => {
      const source = nearest(s, isIterable);
      const type = elementType(source);
      return loop(`for (${known(2, type, 'Object')} ${stop(3, elementName(source?.name, type, s))} : ${stop(1, source?.name)})`);
    },
  },
  { name: 'itar', description: 'Iterate elements of array', places: STATEMENT, body: (s) => indexed(s, isArray, 'array', (i, a) => `for (int ${i} = 0; $1 < ${a}.length; $1++)`, (i, a) => `${a}[${i}]`) },
  { name: 'ritar', description: 'Iterate elements of array in reverse order', places: STATEMENT, body: (s) => indexed(s, isArray, 'array', (i, a) => `for (int ${i} = ${a}.length - 1; $1 >= 0; $1--)`, (i, a) => `${a}[${i}]`) },
  { name: 'itli', description: 'Iterate elements of java.util.List', places: STATEMENT, body: (s) => indexed(s, isList, 'list', (i, l) => `for (int ${i} = 0; $1 < ${l}.size(); $1++)`, (i, l) => `${l}.get(${i})`) },
  {
    name: 'itco',
    description: 'Iterate elements of java.util.Collection',
    places: STATEMENT,
    imports: ['java.util.Iterator'],
    body: (s) => {
      const source = nearest(s, isCollection);
      const type = elementType(source);
      return loop(`for (Iterator<${known(3, type, 'Object')}> ${stop(1, 'iterator')} = ${stop(2, source?.name ?? 'collection')}.iterator(); $1.hasNext(); )`, `${type ? escape(type) : '$3'} ${stop(4, elementName(source?.name, type, s))} = $1.next();`);
    },
  },
  {
    name: 'itit',
    description: 'Iterate java.util.Iterator',
    places: STATEMENT,
    body: (s) => {
      const source = nearest(s, isGeneric(/Iterator$/));
      const type = elementType(source);
      return loop(`while (${stop(1, source?.name ?? 'iterator')}.hasNext())`, `${known(2, type, 'Object')} ${stop(3, elementName(undefined, type, s))} = $1.next();`);
    },
  },
  {
    name: 'iten',
    description: 'Iterate java.util.Enumeration',
    places: STATEMENT,
    body: (s) => {
      const source = nearest(s, isGeneric(/Enumeration$/));
      const type = elementType(source);
      return loop(`while (${stop(1, source?.name ?? 'enumeration')}.hasMoreElements())`, `${known(2, type, 'Object')} ${stop(3, elementName(undefined, type, s))} = $1.nextElement();`);
    },
  },
  {
    name: 'itm',
    description: 'Iterate java.util.Map.Entry set',
    places: STATEMENT,
    imports: ['java.util.Map'],
    body: (s) => {
      const source = nearest(s, isMap);
      const [key, value] = source ? typeArguments(source.type) : [];
      const [k, v] = [known(5, key, 'Object'), known(6, value, 'Object')];
      return loop(`for (Map.Entry<${k}, ${v}> ${stop(2, 'entry')} : ${stop(1, source?.name ?? 'map')}.entrySet())`, `${key ? k : '$5'} ${stop(3, 'key')} = $2.getKey();`, `${value ? v : '$6'} ${stop(4, 'value')} = $2.getValue();`);
    },
  },
  {
    name: 'ittok',
    description: 'Iterate tokens from String',
    places: STATEMENT,
    imports: ['java.util.StringTokenizer'],
    body: (s) => loop(`for (StringTokenizer ${stop(1, 'tokenizer')} = new StringTokenizer(${stop(2, nearest(s, (v) => v.type === 'String')?.name)}); $1.hasMoreTokens(); )`, `String ${stop(3, 'token')} = $1.nextToken();`),
  },

  { name: 'ifn', description: "Inserts 'if null' statement", places: STATEMENT, body: (s) => loop(`if (${stop(1, nearest(s, isObject)?.name ?? 'var')} == null)`) },
  { name: 'inn', description: "Inserts 'if not null' statement", places: STATEMENT, body: (s) => loop(`if (${stop(1, nearest(s, isObject)?.name ?? 'var')} != null)`) },
  { name: 'else-if', description: 'Add else-if branch', places: ['afterIf'], body: () => loop('else if ($1)') },
  {
    name: 'inst',
    description: 'Checks object type with instanceof and down-casts it',
    places: STATEMENT,
    body: (s) => loop(`if (${stop(1, nearest(s, isObject)?.name ?? 'expr')} instanceof $2)`, `$2 $3 = ($2) $1;`),
  },
  { name: 'lazy', description: 'Performs lazy initialization', places: STATEMENT, body: (s) => { const v = nearest(s, isObject); return `if (${stop(1, v?.name ?? 'var')} == null) {\n\t$1 = new ${stop(2, v?.type === 'var' ? undefined : v?.type)}($0);\n}`; } },
  { name: 'lst', description: 'Fetches last element of an array', places: ['expression'], body: (s) => `${stop(1, nearest(s, isArray)?.name ?? 'array')}[$1.length - 1]` },
  { name: 'mn', description: 'Sets lesser value to a variable', places: STATEMENT, body: (s) => `${stop(1, nearest(s, (v) => NUMBERS.has(v.type))?.name)} = Math.min($1, $0);` },
  { name: 'mx', description: 'Sets greater value to a variable', places: STATEMENT, body: (s) => `${stop(1, nearest(s, (v) => NUMBERS.has(v.type))?.name)} = Math.max($1, $0);` },
  {
    name: 'toar',
    description: 'Stores elements of java.util.Collection into array',
    places: ['expression'],
    body: (s) => { const v = nearest(s, isCollection); return `${stop(1, v?.name ?? 'collection')}.toArray(new ${stop(2, elementType(v) ?? 'Object')}[0])$0`; },
  },
];

export function templatesAt(scope: JavaScope): LiveTemplate[] {
  return JAVA_TEMPLATES.filter((t) => t.places.some((p) => (p === 'afterIf' ? scope.afterIf : p === 'argument' ? scope.argument : p === scope.place)));
}

/** Where to add `import name;`, or undefined when the file already has it. */
export function importEdit(text: string, name: string): { offset: number; text: string } | undefined {
  const pack = name.slice(0, name.lastIndexOf('.'));
  const imports = [...text.matchAll(/^import\s+(?:static\s+)?([\w.]+(?:\.\*)?)\s*;.*$/gm)];
  if (imports.some((m) => m[1] === name || m[1] === `${pack}.*`)) {
    return undefined;
  }
  const last = imports.at(-1);
  if (last) {
    return { offset: last.index + last[0].length, text: `\nimport ${name};` };
  }
  const declaration = /^\s*package\s+[\w.]+\s*;.*$/m.exec(text);
  return declaration ? { offset: declaration.index + declaration[0].length, text: `\n\nimport ${name};` } : { offset: 0, text: `import ${name};\n\n` };
}
