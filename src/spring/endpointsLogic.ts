/**
 * Spring MVC / WebFlux endpoints declared by annotations (`@GetMapping("/users/{id}")`), and how a
 * typed URL matches them. Pure: no `vscode` import. Lines and columns are 0-based.
 */

export interface Endpoint {
  /** `GET`, `POST`…; several or none when `@RequestMapping` says so. */
  methods: string[];
  /** Class and method paths joined: `/api/users/{id}`. */
  path: string;
  className: string;
  method: string;
  /** Of the method's name. */
  line: number;
  character: number;
}

const MAPPINGS: Record<string, string[]> = {
  RequestMapping: [],
  GetMapping: ['GET'],
  PostMapping: ['POST'],
  PutMapping: ['PUT'],
  DeleteMapping: ['DELETE'],
  PatchMapping: ['PATCH'],
};

/** What ripgrep looks for: a file without it has no endpoint. */
export const MAPPING_PATTERN = `@(${Object.keys(MAPPINGS).join('|')})\\b`;

interface Token {
  kind: 'word' | 'string' | 'sign';
  text: string;
  offset: number;
}

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', '\\': '\\', '"': '"', "'": "'", $: '$' };

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const pattern = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"""([\s\S]*?)"""|"((?:\\.|[^"\\\n])*)"|'(?:\\.|[^'\\\n])'|([\p{L}_$][\p{L}\p{N}_$]*)|([^\s])/gu;
  for (const match of source.matchAll(pattern)) {
    const text = match[1] ?? match[2]?.replace(/\\(.)/g, (_, c: string) => ESCAPES[c] ?? c);
    if (text !== undefined) {
      tokens.push({ kind: 'string', text, offset: match.index });
    } else if (match[3] !== undefined) {
      tokens.push({ kind: 'word', text: match[3], offset: match.index });
    } else if (match[4] !== undefined) {
      tokens.push({ kind: 'sign', text: match[4], offset: match.index });
    }
  }
  return tokens;
}

/** Index of the bracket closing the one at `open`. */
function closing(tokens: readonly Token[], open: number): number {
  let depth = 0;
  for (let i = open; i < tokens.length; i++) {
    if (tokens[i].kind === 'sign') {
      if ('([{'.includes(tokens[i].text)) {
        depth++;
      } else if (')]}'.includes(tokens[i].text) && --depth === 0) {
        return i;
      }
    }
  }
  return tokens.length;
}

interface Mapping {
  methods: string[];
  paths: string[];
}

/** Elements of an annotation value: one, or those of `{…}`, `[…]`, `arrayOf(…)`. */
function elements(tokens: readonly Token[]): Token[][] {
  const result: Token[][] = [[]];
  for (const token of tokens) {
    if (token.kind === 'sign' && '{}[]()'.includes(token.text)) {
      continue;
    }
    if (token.kind === 'sign' && token.text === ',') {
      result.push([]);
    } else if (token.text !== 'arrayOf') {
      result[result.length - 1].push(token);
    }
  }
  return result.filter((e) => e.length > 0);
}

function readMapping(name: string, args: readonly Token[], constants: ReadonlyMap<string, string>): Mapping {
  // Split `a = 1, b = {2, 3}` into named values, at the top level only.
  const values = new Map<string, Token[]>();
  let current: Token[] = [];
  let key = 'value';
  const flush = () => current.length > 0 && values.set(key, [...(values.get(key) ?? []), ...current]);
  for (let i = 0; i < args.length; i++) {
    const token = args[i];
    if (token.kind === 'sign' && '([{'.includes(token.text)) {
      const end = closing(args, i);
      current.push(...args.slice(i, end + 1));
      i = end;
    } else if (token.kind === 'sign' && token.text === ',') {
      // Kotlin's `@GetMapping("/a", "/b")` is several values.
      current.push(token);
    } else if (token.kind === 'word' && args[i + 1]?.text === '=' && args[i + 1].kind === 'sign') {
      flush();
      current = [];
      key = token.text;
      i++;
    } else {
      current.push(token);
    }
  }
  flush();
  /** `"/a" + ID`: strings and constants of the file; another file's constant is shown by its name. */
  const text = (element: Token[]): string => {
    let result = '';
    for (let i = 0; i < element.length; i++) {
      const token = element[i];
      if (token.kind === 'string') {
        result += token.text;
      } else if (token.kind === 'word' && element[i + 1]?.text !== '.') {
        result += constants.get(token.text) ?? `<${token.text}>`;
      }
    }
    return result;
  };
  const paths = elements(values.get('path') ?? values.get('value') ?? []).map(text);
  const methods = elements(values.get('method') ?? []).map((e) => e[e.length - 1].text);
  return { methods: MAPPINGS[name].length > 0 ? MAPPINGS[name] : methods, paths: paths.length > 0 ? paths : [''] };
}

function join(prefix: string, path: string): string {
  const joined = [prefix, path]
    .map((part) => part.replace(/^\/+|\/+$/g, ''))
    .filter(Boolean)
    .join('/');
  return `/${joined}`;
}

/** Endpoints of a Java or Kotlin file. */
export function endpoints(source: string): Endpoint[] {
  const tokens = tokenize(source);
  const constants = new Map<string, string>();
  tokens.forEach((token, i) => {
    // `String BASE = "/api";` or `const val BASE = "/api"`
    if (token.kind === 'word' && /^(String|val)$/.test(tokens[i - 1]?.text ?? '') && tokens[i + 1]?.text === '=' && tokens[i + 2]?.kind === 'string' && tokens[i + 3]?.text !== '+') {
      constants.set(token.text, tokens[i + 2].text);
    }
  });
  const lineStarts = [0];
  for (let i = source.indexOf('\n'); i >= 0; i = source.indexOf('\n', i + 1)) {
    lineStarts.push(i + 1);
  }
  const result: Endpoint[] = [];
  /** Classes around the current token, with the depth of their body. */
  const classes: { name: string; depth: number; mapping?: Mapping }[] = [];
  let depth = 0;
  let pending: Mapping | undefined;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.kind === 'sign') {
      if (token.text === '{') {
        depth++;
      } else if (token.text === '}') {
        depth--;
        while (classes.length > 0 && classes[classes.length - 1].depth > depth) {
          classes.pop();
        }
      } else if (token.text === '@' && tokens[i + 1]?.kind === 'word') {
        // `@org.x.GetMapping`, `@GetMapping`
        let at = i + 1;
        while (tokens[at + 1]?.text === '.' && tokens[at + 2]?.kind === 'word') {
          at += 2;
        }
        const name = tokens[at].text;
        const end = tokens[at + 1]?.text === '(' ? closing(tokens, at + 1) : at;
        if (name in MAPPINGS) {
          pending = readMapping(name, tokens.slice(at + 2, end), constants);
        }
        i = end;
      }
      continue;
    }
    if (token.kind === 'word' && /^(class|interface|record|object)$/.test(token.text) && tokens[i + 1]?.kind === 'word' && tokens[i - 1]?.text !== '.') {
      classes.push({ name: tokens[i + 1].text, depth: depth + 1, mapping: pending });
      pending = undefined;
      i++;
      // To the body: the constructor of a Kotlin class or a record has annotations of its own.
      while (tokens[i + 1] && tokens[i + 1].text !== '{' && !/^(class|interface|record|object|@)$/.test(tokens[i + 1].text)) {
        i = tokens[i + 1].text === '(' ? closing(tokens, i + 1) : i + 1;
      }
      continue;
    }
    // The method the mapping is on: the first name followed by its parameters.
    if (pending && token.kind === 'word' && tokens[i + 1]?.text === '(' && classes.length > 0) {
      const owner = classes[classes.length - 1];
      let line = lineStarts.length - 1;
      while (lineStarts[line] > token.offset) {
        line--;
      }
      for (const prefix of owner.mapping?.paths ?? ['']) {
        for (const path of pending.paths) {
          result.push({
            methods: pending.methods.length > 0 ? pending.methods : (owner.mapping?.methods ?? []),
            path: join(prefix, path),
            className: owner.name,
            method: token.text,
            line,
            character: token.offset - lineStarts[line],
          });
        }
      }
      pending = undefined;
    }
  }
  return result;
}

const isVariable = (segment: string): boolean => segment.includes('{') || segment.includes('<') || segment.includes('*');

/** A typed URL against an endpoint: `users/42` is `/api/users/{id}`. Higher is better. */
function matchPath(typed: string, path: string): number | undefined {
  const wanted = typed
    .replace(/^(?:[a-z][a-z0-9+.-]*:\/\/[^/]*|localhost(?=\/)|[\w.-]+:\d+(?=\/))/i, '')
    .replace(/[?#].*$/, '')
    .toLowerCase();
  const target = path.toLowerCase();
  const index = target.indexOf(wanted);
  if (index >= 0) {
    // The whole path, then its beginning, then the start of a segment, then anywhere.
    return target === wanted ? 100 : index === 0 ? 80 : target[index - 1] === '/' || wanted.startsWith('/') ? 60 : 40;
  }
  if (!wanted.includes('/')) {
    return undefined;
  }
  const query = wanted.split('/').filter(Boolean);
  const segments = target.split('/').filter(Boolean);
  let best: number | undefined;
  for (let start = 0; start + query.length <= segments.length; start++) {
    const fits = query.every((part, i) => {
      const segment = segments[start + i];
      // A variable takes any value but another word of the path; the last part may still be being typed.
      return (isVariable(segment) && !segments.includes(part)) || (i === query.length - 1 ? segment.startsWith(part) : segment === part);
    });
    // `/42/43` fits any two variables: at least one part has to be a real one.
    if (fits && query.some((_, i) => !isVariable(segments[start + i]))) {
      const whole = start === 0 && query.length === segments.length;
      best = Math.max(best ?? 0, whole ? 70 : 50);
    }
  }
  return best;
}

/** How well `query` (`GET users/42`, `UserController`, `https://host/api/users`) finds an endpoint; undefined: it does not. */
export function matchEndpoint(query: string, endpoint: Endpoint): number | undefined {
  let total = 0;
  for (const word of query.trim().split(/\s+/).filter(Boolean)) {
    if (/^(get|post|put|delete|patch|head|options)$/i.test(word) && endpoint.methods.includes(word.toUpperCase())) {
      total += 100;
      continue;
    }
    const score = matchPath(word, endpoint.path) ?? (`${endpoint.className}.${endpoint.method}`.toLowerCase().includes(word.toLowerCase().replace('#', '.')) ? 20 : undefined);
    if (score === undefined) {
      return undefined;
    }
    total += score;
  }
  return total;
}
