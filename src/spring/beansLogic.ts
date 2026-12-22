/**
 * Spring beans and the places that receive them, read from Java sources: `@Service` classes, `@Bean`
 * methods, Spring Data repositories on one side; `@Autowired` fields, constructors (Lombok's too)
 * and `@Bean` parameters on the other. Pure: no `vscode` import. Lines and columns are 0-based.
 */
import { isTestPath } from '../navigation/usagesLogic';
import { closing, positions, Token, tokenize } from './tokens';

const STEREOTYPES = ['Component', 'Service', 'Repository', 'Controller', 'RestController', 'Configuration', 'TestConfiguration', 'ControllerAdvice', 'RestControllerAdvice', 'SpringBootApplication', 'ConfigurationProperties', 'FeignClient', 'Mapper'];
const INJECTIONS = ['Autowired', 'Inject', 'Resource'];

/** What ripgrep looks for: a file without it has no bean and no injection. */
export const BEAN_PATTERN = `@(${[...STEREOTYPES, ...INJECTIONS, 'Bean'].join('|')})\\b|\\bextends\\s+\\w*Repository\\s*<`;

export interface Place {
  /** Of the name: class, method, field or parameter. */
  name: string;
  line: number;
  character: number;
}

interface TypeRef {
  /** As written: `OrderService`, `Outer.Inner`. */
  name: string;
  args: TypeRef[];
}

interface BeanInfo {
  /** Its names and its qualifier. */
  names: string[];
  primary: boolean;
}

export interface JavaType extends Place {
  /** `Outer.Inner`, without the package. */
  path: string;
  supers: string[];
  bean?: BeanInfo;
}

interface BeanMethod extends Place, BeanInfo {
  type: string;
}

interface Injection extends Place {
  type: string;
  /** `List<X>`, `Map<String, X>`: every bean of the type. */
  many: boolean;
  qualifier?: string;
}

export interface JavaFile {
  package: string;
  /** Simple name → full name. */
  imports: Map<string, string>;
  wildcards: string[];
  types: JavaType[];
  methods: BeanMethod[];
  injections: Injection[];
}

interface Annotation {
  name: string;
  args: Token[];
}

interface Field {
  name: Token;
  type: TypeRef;
  annotations: Annotation[];
  final: boolean;
  static: boolean;
  initialized: boolean;
}

const is = (token: Token | undefined, sign: string): boolean => token?.kind === 'sign' && token.text === sign;
const isWord = (token: Token | undefined, word: string): boolean => token?.kind === 'word' && token.text === word;
const MODIFIERS = new Set(['public', 'protected', 'private', 'static', 'final', 'abstract', 'default', 'synchronized', 'transient', 'volatile', 'native', 'strictfp', 'sealed']);

/** The annotation at the `@` of `at`, and the index after it. */
function annotation(tokens: readonly Token[], at: number): { value: Annotation; next: number } {
  let i = at + 1;
  while (is(tokens[i + 1], '.') && tokens[i + 2]?.kind === 'word') {
    i += 2;
  }
  const name = tokens[i]?.text ?? '';
  if (!is(tokens[i + 1], '(')) {
    return { value: { name, args: [] }, next: i + 1 };
  }
  const end = closing(tokens, i + 1);
  return { value: { name, args: tokens.slice(i + 2, end) }, next: end + 1 };
}

/** Index after the `>` closing the `<` at `at`. */
function afterAngles(tokens: readonly Token[], at: number): number {
  let depth = 0;
  for (let i = at; i < tokens.length; i++) {
    if (is(tokens[i], '<')) {
      depth++;
    } else if (is(tokens[i], '>') && --depth === 0) {
      return i + 1;
    }
  }
  return tokens.length;
}

/** A type (`Map<String, List<Order>>`, `int[]`) at `at`, and the index after it; undefined when there is none. */
function typeRef(tokens: readonly Token[], at: number): { value: TypeRef; next: number } | undefined {
  let i = at;
  while (is(tokens[i], '@')) {
    i = annotation(tokens, i).next;
  }
  if (is(tokens[i], '?')) {
    // `? extends Order`
    const bound = isWord(tokens[i + 1], 'extends') || isWord(tokens[i + 1], 'super') ? typeRef(tokens, i + 2) : undefined;
    return bound ?? { value: { name: '?', args: [] }, next: i + 1 };
  }
  if (tokens[i]?.kind !== 'word') {
    return undefined;
  }
  const value: TypeRef = { name: tokens[i++].text, args: [] };
  for (;;) {
    if (is(tokens[i], '<')) {
      const end = afterAngles(tokens, i);
      value.args = typeList(tokens, i + 1).value;
      i = end;
    } else if (is(tokens[i], '.') && tokens[i + 1]?.kind === 'word') {
      value.name += `.${tokens[i + 1].text}`;
      i += 2;
    } else if (is(tokens[i], '[') && is(tokens[i + 1], ']')) {
      i += 2;
    } else if (is(tokens[i], '.') && is(tokens[i + 1], '.')) {
      i += 3; // Varargs.
    } else {
      return { value, next: i };
    }
  }
}

function typeList(tokens: readonly Token[], at: number): { value: TypeRef[]; next: number } {
  const value: TypeRef[] = [];
  let i = at;
  for (;;) {
    const type = typeRef(tokens, i);
    if (!type) {
      return { value, next: i };
    }
    value.push(type.value);
    i = type.next;
    if (!is(tokens[i], ',') && !is(tokens[i], '&')) {
      return { value, next: i };
    }
    i++;
  }
}

const strings = (tokens: readonly Token[]): string[] => tokens.filter((x) => x.kind === 'string').map((x) => x.text);

/** Strings of the annotation's `value` / `name`, the other attributes left out. */
function names(value: Annotation | undefined): string[] {
  const { args = [] } = value ?? {};
  if (!is(args[1], '=')) {
    return strings(args);
  }
  const result: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (args[i].kind === 'word' && is(args[i + 1], '=')) {
      const from = i + 2;
      const end = is(args[from], '{') ? closing(args, from) : from;
      if (/^(value|name)$/.test(args[i].text)) {
        result.push(...strings(args.slice(from, end + 1)));
      }
      i = end;
    }
  }
  return result;
}

/** Spring's default name: `orderService`, but `URLParser` stays as is. */
const decapitalize = (name: string): string => (/^\p{Lu}{2}/u.test(name) ? name : name.charAt(0).toLowerCase() + name.slice(1));

const COLLECTIONS = new Set(['List', 'Set', 'Collection', 'Map', 'Stream', 'Iterable', 'SortedSet']);
const WRAPPERS = new Set(['Optional', 'ObjectProvider', 'ObjectFactory', 'Provider', 'Lazy']);

/** What is really asked for: `List<Rule>` and `Optional<Rule>` ask for `Rule`. */
function asked(type: TypeRef): { type: string; many: boolean } {
  const simple = type.name.split('.').pop()!;
  const inner = type.args[type.args.length - 1];
  if (inner && COLLECTIONS.has(simple)) {
    return { type: asked(inner).type, many: true };
  }
  return inner && WRAPPERS.has(simple) ? asked(inner) : { type: type.name, many: false };
}

/** Beans, injection points and class hierarchy of a Java file. */
export function javaFile(source: string): JavaFile {
  const tokens = tokenize(source);
  const position = positions(source);
  const file: JavaFile = { package: '', imports: new Map(), wildcards: [], types: [], methods: [], injections: [] };
  const place = (token: Token): Place => ({ name: token.text, ...position(token.offset) });
  const has = (annotations: readonly Annotation[], wanted: readonly string[]) => annotations.find((a) => wanted.includes(a.name));

  const inject = (name: Token, type: TypeRef, annotations: readonly Annotation[], fallback: readonly Annotation[] = []): void => {
    const qualifier = names(has(annotations, ['Qualifier', 'Named']) ?? has(annotations, ['Resource']) ?? has(fallback, ['Qualifier', 'Named']))[0];
    if (!has(annotations, ['Value'])) {
      file.injections.push({ ...place(name), ...asked(type), qualifier });
    }
  };

  const beanInfo = (given: string[], fallback: string, annotations: readonly Annotation[]): BeanInfo => ({
    names: [...(given.length > 0 ? given : [fallback]), ...names(has(annotations, ['Qualifier', 'Named']))],
    primary: has(annotations, ['Primary']) !== undefined,
  });

  /** The parameters between the parentheses `from` and `to`. */
  const injectParameters = (from: number, to: number, fallback: readonly Annotation[] = []): void => {
    let i = from;
    while (i < to) {
      const annotations: Annotation[] = [];
      while (i < to && (is(tokens[i], '@') || isWord(tokens[i], 'final'))) {
        if (is(tokens[i], '@')) {
          const read = annotation(tokens, i);
          annotations.push(read.value);
          i = read.next;
        } else {
          i++;
        }
      }
      const type = typeRef(tokens, i);
      if (!type || tokens[type.next]?.kind !== 'word') {
        return;
      }
      inject(tokens[type.next], type.value, annotations, fallback);
      i = type.next + 2;
    }
  };

  /** Members of a class body, or the types of the file. `end`: the index of the closing brace. */
  const members = (start: number, end: number, owner?: { type: JavaType; annotations: Annotation[] }): void => {
    const constructors: { open: number; close: number; annotations: Annotation[] }[] = [];
    const fields: Field[] = [];
    let i = start;
    while (i < end) {
      const annotations: Annotation[] = [];
      const modifiers = new Set<string>();
      // Annotations and modifiers, then the member itself.
      for (;;) {
        if (is(tokens[i], '@') && !isWord(tokens[i + 1], 'interface')) {
          const read = annotation(tokens, i);
          annotations.push(read.value);
          i = read.next;
        } else if (tokens[i]?.kind === 'word' && MODIFIERS.has(tokens[i].text)) {
          modifiers.add(tokens[i++].text);
        } else if (isWord(tokens[i], 'non') && is(tokens[i + 1], '-')) {
          i += 3;
        } else {
          break;
        }
      }
      if (i >= end) {
        break;
      }
      if (is(tokens[i], '@')) {
        i++;
      }
      const keyword = tokens[i];
      if (keyword.kind === 'word' && /^(class|interface|enum|record)$/.test(keyword.text) && tokens[i + 1]?.kind === 'word') {
        const name = tokens[i + 1];
        i += 2;
        if (is(tokens[i], '<')) {
          i = afterAngles(tokens, i);
        }
        const header = is(tokens[i], '(') ? { open: i, close: closing(tokens, i) } : undefined;
        i = header ? header.close + 1 : i;
        const supers: TypeRef[] = [];
        while (i < end && !is(tokens[i], '{')) {
          if (isWord(tokens[i], 'extends') || isWord(tokens[i], 'implements')) {
            const list = typeList(tokens, i + 1);
            supers.push(...list.value);
            i = Math.max(list.next, i + 1);
          } else {
            i++;
          }
        }
        const stereotype = has(annotations, STEREOTYPES);
        const repository = keyword.text === 'interface' && !has(annotations, ['NoRepositoryBean']) && supers.some((s) => s.name.endsWith('Repository') && s.args.length > 0);
        const type: JavaType = { ...place(name), path: owner ? `${owner.type.path}.${name.text}` : name.text, supers: supers.map((s) => s.name) };
        if (stereotype || repository) {
          // Only the stereotypes themselves name the bean: `@FeignClient("orders")` names a service.
          const own = has(annotations, ['Component', 'Service', 'Repository', 'Controller', 'RestController', 'Configuration']);
          type.bean = beanInfo(names(own), decapitalize(name.text), annotations);
        }
        file.types.push(type);
        const close = closing(tokens, i);
        if (header && type.bean) {
          injectParameters(header.open + 1, header.close);
        }
        members(i + 1, close, { type, annotations });
        i = close + 1;
        continue;
      }
      if (is(tokens[i], '{')) {
        i = closing(tokens, i) + 1; // Initializer.
        continue;
      }
      if (is(tokens[i], '<')) {
        i = afterAngles(tokens, i);
      }
      const type = typeRef(tokens, i);
      if (!type) {
        i++;
        continue;
      }
      const isConstructor = is(tokens[type.next], '(');
      const name = isConstructor ? tokens[i] : tokens[type.next];
      const after = isConstructor ? type.next : type.next + 1;
      if (is(tokens[after], '(')) {
        const close = closing(tokens, after);
        if (isConstructor && name.text === owner?.type.name) {
          constructors.push({ open: after, close, annotations });
        } else if (has(annotations, ['Bean'])) {
          file.methods.push({ ...place(name), type: type.value.name, ...beanInfo(names(has(annotations, ['Bean'])), name.text, annotations) });
          injectParameters(after + 1, close);
        } else if (has(annotations, INJECTIONS)) {
          injectParameters(after + 1, close, annotations);
        }
        i = close + 1;
        while (i < end && !is(tokens[i], ';') && !is(tokens[i], '{')) {
          i++;
        }
        i = is(tokens[i], '{') ? closing(tokens, i) + 1 : i + 1;
        continue;
      }
      const field: Field = { name, type: type.value, annotations, final: modifiers.has('final'), static: modifiers.has('static'), initialized: is(tokens[after], '=') };
      if (name?.kind === 'word') {
        fields.push(field);
      }
      i = after;
      while (i < end && !is(tokens[i], ';')) {
        i = tokens[i].kind === 'sign' && '([{'.includes(tokens[i].text) ? closing(tokens, i) + 1 : i + 1;
      }
      i++;
    }
    for (const field of fields.filter((f) => has(f.annotations, INJECTIONS))) {
      inject(field.name, field.type, field.annotations);
    }
    const marked = constructors.filter((c) => has(c.annotations, INJECTIONS));
    // Spring uses the only constructor of a bean without any annotation.
    const used = marked.length > 0 ? marked : owner?.type.bean && constructors.length === 1 ? constructors : [];
    used.forEach((c) => injectParameters(c.open + 1, c.close, c.annotations));
    if (owner?.type.bean && constructors.length === 0) {
      const all = has(owner.annotations, ['AllArgsConstructor']);
      const required = has(owner.annotations, ['RequiredArgsConstructor']);
      const given = fields.filter((f) => !f.static && !(f.final && f.initialized) && (all || (required && (f.final || (has(f.annotations, ['NonNull']) && !f.initialized)))));
      given.filter((f) => !has(f.annotations, INJECTIONS)).forEach((f) => inject(f.name, f.type, f.annotations));
    }
  };

  let i = 0;
  while (i < tokens.length && !is(tokens[i], '@') && !(tokens[i].kind === 'word' && /^(class|interface|enum|record|public|abstract|final|sealed)$/.test(tokens[i].text))) {
    const keyword = tokens[i];
    const end = tokens.findIndex((x, at) => at > i && is(x, ';'));
    if (end < 0) {
      break;
    }
    const name = tokens.slice(i + 1, end).map((x) => x.text).join('');
    if (isWord(keyword, 'package')) {
      file.package = name;
    } else if (isWord(keyword, 'import') && !isWord(tokens[i + 1], 'static')) {
      if (name.endsWith('.*')) {
        file.wildcards.push(name.slice(0, -2));
      } else {
        file.imports.set(name.slice(name.lastIndexOf('.') + 1), name);
      }
    }
    i = end + 1;
  }
  members(i, tokens.length);
  return file;
}

export interface FilePlace extends Place {
  file: string;
}

/** A bean with the places that receive it, or a place with the beans it can receive. */
export interface Link extends FilePlace {
  kind: 'bean' | 'injection';
  targets: FilePlace[];
}

const joined = (...parts: string[]): string => parts.filter(Boolean).join('.');

/** Names a type written in `file` may have, the most likely first. */
function candidates(file: JavaFile, name: string): string[] {
  const [head, ...rest] = name.split('.');
  const imported = file.imports.get(head);
  if (imported) {
    return [joined(imported, ...rest)];
  }
  const local = file.types.filter((x) => x.path === name || x.path.endsWith(`.${name}`)).map((x) => joined(file.package, x.path));
  return [...local, joined(file.package, name), ...file.wildcards.map((w) => joined(w, name)), name];
}

/** Links the beans of these files to their injection points, both ways. */
export class BeanGraph {
  private readonly known = new Map<string, JavaType & { file: string }>();
  readonly links = new Map<string, Link[]>();

  constructor(private readonly files: ReadonlyMap<string, JavaFile>) {
    for (const [file, java] of files) {
      java.types.forEach((type) => this.known.set(joined(java.package, type.path), { ...type, file }));
    }
    this.connect();
  }

  private resolve(java: JavaFile, name: string): string {
    const possible = candidates(java, name);
    return possible.find((n) => this.known.has(n)) ?? (possible.length === 1 ? possible[0] : name);
  }

  /** Simple names of the parents of beans that are in none of the files. */
  missing(): Set<string> {
    const result = new Set<string>();
    for (const java of this.files.values()) {
      const names = [...java.types.flatMap((x) => x.supers), ...java.methods.map((m) => m.type)];
      names.filter((n) => !this.known.has(this.resolve(java, n))).forEach((n) => result.add(n.split('.')[0]));
    }
    return result;
  }

  /** The type and everything it extends or implements. */
  private lineage(name: string): Set<string> {
    const result = new Set([name]);
    for (const current of result) {
      const type = this.known.get(current);
      const java = type && this.files.get(type.file);
      if (java) {
        type.supers.forEach((s) => result.add(this.resolve(java, s)));
      }
    }
    return result;
  }

  private connect(): void {
    type Bean = BeanInfo & { link: Link };
    const byType = new Map<string, Bean[]>();
    const add = (file: string, java: JavaFile): void => {
      const list = (place: Place, type: string, info: BeanInfo): void => {
        const link: Link = { kind: 'bean', file, name: place.name, line: place.line, character: place.character, targets: [] };
        this.put(link);
        this.lineage(type).forEach((t) => byType.set(t, [...(byType.get(t) ?? []), { ...info, link }]));
      };
      java.types.forEach((x) => x.bean && list(x, joined(java.package, x.path), x.bean));
      java.methods.forEach((m) => list(m, this.resolve(java, m.type), m));
    };
    this.files.forEach((java, file) => add(file, java));
    this.files.forEach((java, file) => {
      for (const point of java.injections) {
        // The beans of the tests do not exist for the application.
        const seen = (byType.get(this.resolve(java, point.type)) ?? []).filter((b) => isTestPath(file.replace(/\\/g, '/')) || !isTestPath(b.link.file.replace(/\\/g, '/')));
        const beans = choose(seen, point);
        const link: Link = { kind: 'injection', file, name: point.name, line: point.line, character: point.character, targets: beans.map((b) => target(b.link)) };
        this.put(link);
        beans.forEach((b) => b.link.targets.push(target(link)));
      }
    });
  }

  private put(link: Link): void {
    const list = this.links.get(link.file);
    if (list) {
      list.push(link);
    } else {
      this.links.set(link.file, [link]);
    }
  }
}

const target = ({ file, name, line, character }: Link): FilePlace => ({ file, name, line, character });

/** The beans Spring would give: by qualifier, else `@Primary`, else the one named like the field; all of them when it cannot tell. */
function choose<B extends BeanInfo>(beans: readonly B[], point: Injection): readonly B[] {
  if (point.qualifier !== undefined) {
    return beans.filter((b) => b.names.includes(point.qualifier!));
  }
  if (point.many || beans.length < 2) {
    return beans;
  }
  const primary = beans.filter((b) => b.primary);
  const named = beans.filter((b) => b.names.includes(point.name));
  return primary.length > 0 ? primary : named.length > 0 ? named : beans;
}
