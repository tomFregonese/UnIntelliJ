/**
 * Angular navigation between templates and classes, read from the source text: what a component,
 * directive or pipe declares (selectors, pipe name, template file), what a template position names,
 * and where class members are declared. Used when Angular Language Service is not installed.
 * Pure: no `vscode` import.
 */

export interface AngularClass {
  kind: 'component' | 'directive' | 'pipe';
  className: string;
  /** Offset of the class name in the file. */
  classOffset: number;
  /** Element names of the selector (`app-user` of `app-user, [appUser]`). */
  elements: string[];
  /** Attribute names of the selector (`appUser` of `[appUser]`, `mat-button` of `button[mat-button]`). */
  attributes: string[];
  pipeName?: string;
  /** `templateUrl` as written, relative to the class file. */
  templateUrl?: string;
  /** `styleUrl` or `styleUrls` as written, relative to the class file. */
  styleUrls: string[];
}

const DECORATOR = /@(Component|Directive|Pipe)\s*\(\s*\{/g;

/** The `{ … }` object starting at `open` (an index of `{`), strings and nesting skipped. */
function objectText(text: string, open: number): string {
  let depth = 0;
  let quote: string | undefined;
  for (let i = open; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '\\') {
        i++;
      } else if (c === quote) {
        quote = undefined;
      }
    } else if (c === '"' || c === "'" || c === '`') {
      quote = c;
    } else if (c === '{') {
      depth++;
    } else if (c === '}' && --depth === 0) {
      return text.slice(open, i + 1);
    }
  }
  return text.slice(open);
}

function stringProperty(object: string, name: string): string | undefined {
  return new RegExp(`\\b${name}\\s*:\\s*(['"\`])((?:(?!\\1)[^\\\\]|\\\\.)*)\\1`).exec(object)?.[2];
}

/** The strings of `name: 'a'` or `name: ['a', 'b']`. */
function stringList(object: string, name: string): string[] {
  const single = stringProperty(object, name);
  const list = new RegExp(`\\b${name}\\s*:\\s*\\[([^\\]]*)\\]`).exec(object)?.[1] ?? '';
  return single === undefined ? [...list.matchAll(/(['"`])(.*?)\1/g)].map((m) => m[2]) : [single];
}

/** `app-user, button[mat-button], [appUser]:not(x)` → its element and attribute names. */
export function parseSelector(selector: string): { elements: string[]; attributes: string[] } {
  const elements = new Set<string>();
  const attributes = new Set<string>();
  for (const part of selector.replace(/:not\([^)]*\)/g, '').split(',')) {
    const element = /^\s*([a-zA-Z][\w-]*)/.exec(part)?.[1];
    if (element) {
      elements.add(element);
    }
    for (const match of part.matchAll(/\[([\w-]+)(?:[~|^$*]?=[^\]]*)?\]/g)) {
      attributes.add(match[1]);
    }
  }
  return { elements: [...elements], attributes: [...attributes] };
}

/** The components, directives and pipes declared in a TypeScript file. */
export function angularClasses(text: string): AngularClass[] {
  const result: AngularClass[] = [];
  for (const match of text.matchAll(DECORATOR)) {
    const open = match.index + match[0].length - 1;
    const object = objectText(text, open);
    const after = open + object.length;
    const declaration = /\bclass\s+([A-Za-z_$][\w$]*)/.exec(text.slice(after));
    if (!declaration) {
      continue;
    }
    const kind = match[1].toLowerCase() as AngularClass['kind'];
    const selector = parseSelector(stringProperty(object, 'selector') ?? '');
    result.push({
      kind,
      className: declaration[1],
      classOffset: after + declaration.index + declaration[0].length - declaration[1].length,
      elements: kind === 'pipe' ? [] : selector.elements,
      attributes: kind === 'pipe' ? [] : selector.attributes,
      pipeName: kind === 'pipe' ? stringProperty(object, 'name') : undefined,
      templateUrl: kind === 'component' ? stringProperty(object, 'templateUrl') : undefined,
      styleUrls: kind === 'component' ? [...stringList(object, 'styleUrl'), ...stringList(object, 'styleUrls')] : [],
    });
  }
  return result;
}

/** The class body: from its name to the next decorated or exported class (or the end of the file). */
function classBody(text: string, classOffset: number): { start: number; end: number } {
  // Top-level only (not indented): member decorators such as `@Input()` are inside the class.
  const next = /\n(?:@\w+\s*\(|(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\b)/g;
  next.lastIndex = classOffset;
  return { start: classOffset, end: next.exec(text)?.index ?? text.length };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Offset of the member's name in the class (field, method, accessor, constructor parameter
 * property, signal input), undefined when the class has none of that name.
 */
export function memberOffset(text: string, classOffset: number, member: string): number | undefined {
  const { start, end } = classBody(text, classOffset);
  const body = text.slice(start, end);
  const name = escape(member);
  const patterns = [
    // Fields, methods and accessors at the start of a line, after modifiers and decorators.
    new RegExp(`^[ \\t]*(?:(?:@\\w+\\([^)]*\\)|public|private|protected|readonly|static|override|async|declare|get|set)\\s+)*#?(${name})\\s*[?!]?\\s*[(:=;<]`, 'm'),
    // Constructor parameter properties.
    new RegExp(`(?:public|private|protected|readonly)\\s+(?:readonly\\s+)?(${name})\\s*[?]?\\s*:`),
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(body);
    if (match) {
      return start + match.index + match[0].lastIndexOf(match[1], match[0].length - 1);
    }
  }
  return undefined;
}

export type TemplateName =
  | { kind: 'element'; name: string }
  /** `element`: the tag the attribute is on. */
  | { kind: 'attribute'; name: string; element: string }
  | { kind: 'pipe'; name: string }
  /** A name in a binding, an event handler or an interpolation. */
  | { kind: 'expression'; name: string };

const NAME_CHAR = /[\w$-]/;

/** What the identifier at `offset` of an HTML template names. */
export function templateNameAt(html: string, offset: number): TemplateName | undefined {
  let start = offset;
  while (start > 0 && NAME_CHAR.test(html[start - 1])) {
    start--;
  }
  let end = offset;
  while (end < html.length && NAME_CHAR.test(html[end])) {
    end++;
  }
  if (start === end) {
    return undefined;
  }
  const word = html.slice(start, end);
  const tagStart = html.lastIndexOf('<', start);
  const inTag = tagStart >= 0 && html.lastIndexOf('>', start - 1) < tagStart;
  if (inTag && /^<\/?$/.test(html.slice(tagStart, start))) {
    return { kind: 'element', name: word };
  }
  const interpolation = html.lastIndexOf('{{', start);
  const inInterpolation = interpolation >= 0 && html.lastIndexOf('}}', start) < interpolation;
  const inValue = inTag && (html.slice(tagStart, start).match(/"/g)?.length ?? 0) % 2 === 1;
  if (inTag && !inValue) {
    const element = /^<([\w-]+)/.exec(html.slice(tagStart))?.[1] ?? '';
    // `[value]`, `(change)`, `[(ngModel)]`, `*ngIf`, `appUser`, `[attr.x]`: the name before any `.`.
    const name = word.split('.')[0];
    return /[\s[(*]$/.test(html.slice(tagStart, start)) ? { kind: 'attribute', name, element } : undefined;
  }
  // Control flow blocks: `@if (user) {`, `@for (item of items; track item.id) {`, `@let total = sum();`.
  const inBlock = !inTag && /@(?:if|else if|for|switch|case|defer|let)\b[^{};]*$/.test(html.slice(0, start));
  if (!inValue && !inInterpolation && !inBlock) {
    return undefined;
  }
  if (/(?:^|[^|])\|\s*$/.test(html.slice(0, start))) {
    return { kind: 'pipe', name: word };
  }
  // `user.name`: only the first name is the component's.
  if (html[start - 1] === '.' || word.includes('-')) {
    return undefined;
  }
  return { kind: 'expression', name: word };
}

/** Offsets of the element's start tags and the attribute's uses in a template. */
export function selectorUsages(html: string, cls: Pick<AngularClass, 'elements' | 'attributes' | 'pipeName'>): number[] {
  const offsets: number[] = [];
  for (const element of cls.elements) {
    for (const match of html.matchAll(new RegExp(`<(${escape(element)})(?=[\\s/>])`, 'g'))) {
      offsets.push(match.index + 1);
    }
  }
  for (const attribute of cls.attributes) {
    for (const match of html.matchAll(new RegExp(`(?<=[\\s[(*])${escape(attribute)}(?=[\\s=\\])>/])`, 'g'))) {
      if (templateNameAt(html, match.index)?.kind === 'attribute') {
        offsets.push(match.index);
      }
    }
  }
  if (cls.pipeName) {
    for (const match of html.matchAll(new RegExp(`(?<!\\|)\\|\\s*(${escape(cls.pipeName)})\\b`, 'g'))) {
      offsets.push(match.index + match[0].length - cls.pipeName.length);
    }
  }
  return [...new Set(offsets)].sort((a, b) => a - b);
}

/** Offsets of a component member's uses in its template: in bindings, handlers and interpolations. */
export function memberUsages(html: string, member: string): number[] {
  const offsets: number[] = [];
  for (const match of html.matchAll(new RegExp(`(?<![\\w$.-])${escape(member)}(?![\\w$-])`, 'g'))) {
    const name = templateNameAt(html, match.index);
    if (name?.kind === 'expression' && name.name === member) {
      offsets.push(match.index);
    }
  }
  return offsets;
}
