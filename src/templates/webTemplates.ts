import { tokenize, Token } from '../indexing/lexer';

/** Where a template fits: top of the file, class body, a statement, a tag being written, between HTML tags. */
export type WebPlace = 'file' | 'member' | 'statement' | 'attribute' | 'content';

export interface WebTemplate {
  name: string;
  description: string;
  places: readonly WebPlace[];
  /** Body in VS Code's snippet syntax. */
  body: string;
  /** Module → names the body needs. */
  imports?: Readonly<Record<string, readonly string[]>>;
  /** Only in Angular projects. */
  angular?: true;
}

const CARET = 'zCaretz';
const CODE = ['file', 'statement'] as const;

/** Place in TypeScript or JavaScript; `before` stops where the word being typed starts. */
export function scriptPlace(before: string): WebPlace | undefined {
  const tokens = tokenize(`${before}${CARET}`, 'ts');
  if (tokens.at(-1)?.t !== CARET) {
    return undefined; // In a comment or a string.
  }
  tokens.pop();
  const blocks: ('class' | 'code' | 'data')[] = [];
  let start = 0; // First token of the current statement.
  tokens.forEach((token, i) => {
    if (token.k !== 'p') {
      return;
    }
    if (token.t === '{') {
      blocks.push(blockKind(tokens, start, i));
      start = i + 1;
    } else if (token.t === '(' || token.t === '[') {
      blocks.push('data');
    } else if (token.t === '}' || token.t === ')' || token.t === ']') {
      blocks.pop();
      start = token.t === '}' ? i + 1 : start;
    } else if (token.t === ';') {
      start = i + 1;
    }
  });
  const block = blocks.at(-1);
  // Semicolons are optional: a word that starts its line starts a statement, unless the line before goes on.
  const previous = tokens.at(-1);
  const startsLine = /(^|\n)[ \t]*$/.test(before);
  const starts = !previous || (previous.k === 'p' && ['{', '}', ';', '=>'].includes(previous.t)) || (startsLine && !(previous.k === 'p' && /^([.,=+\-*/&|?:<(]|&&|\|\||\?\?)$/.test(previous.t)));
  if (!starts || block === 'data') {
    return undefined;
  }
  return block === undefined ? 'file' : block === 'class' ? 'member' : 'statement';
}

function blockKind(tokens: readonly Token[], start: number, open: number): 'class' | 'code' | 'data' {
  const header = tokens.slice(start, open).map((t) => t.t);
  const previous = tokens[open - 1];
  if (header.includes('class') && !header.includes('=>')) {
    return 'class';
  }
  if (header.includes('interface') || header.includes('import') || header.includes('enum')) {
    return 'data';
  }
  return previous?.k === 'p' && ['=', '(', ',', ':', '[', '?'].includes(previous.t) ? 'data' : previous?.t === 'return' ? 'data' : 'code';
}

/** Place in an HTML template: inside a tag after a space, or between tags. */
export function htmlPlace(before: string): WebPlace | undefined {
  const text = before.replace(/<!--[\s\S]*?-->/g, '');
  if (text.includes('<!--') || /<(script|style)\b[^>]*>(?![\s\S]*<\/\1)/i.test(text)) {
    return undefined;
  }
  // Attribute values may hold `>`: they are taken out first.
  const open = /<[a-zA-Z][\w-]*((?:\s+[^\s"'=<>]+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*)(\s*)$/.exec(text);
  if (open) {
    return open[2] ? 'attribute' : undefined;
  }
  const tagless = text.replace(/"[^"<]*"/g, '');
  return tagless.lastIndexOf('<') > tagless.lastIndexOf('>') || /\{\{[^}]*$/.test(text) ? undefined : 'content';
}

const CORE = '@angular/core';

export const SCRIPT_TEMPLATES: readonly WebTemplate[] = [
  { name: 'iter', description: 'Iterate with for…of', places: CODE, body: 'for (const ${1:item} of ${2:items}) {\n\t$0\n}' },
  { name: 'itar', description: 'Iterate an array by index', places: CODE, body: 'for (let ${1:i} = 0; $1 < ${2:array}.length; $1++) {\n\tconst ${3:item} = $2[$1];\n\t$0\n}' },
  { name: 'itin', description: 'Iterate with for…in', places: CODE, body: 'for (const ${1:key} in ${2:object}) {\n\t$0\n}' },
  { name: 'fori', description: 'Create iteration loop', places: CODE, body: 'for (let ${1:i} = 0; $1 < $2; $1++) {\n\t$0\n}' },
  { name: 'log', description: 'Print a value to the console', places: CODE, body: 'console.log($0);' },
  { name: 'logv', description: 'Print the name and the value to the console', places: CODE, body: "console.log('$1', ${1:value});" },

  {
    name: 'a-component',
    description: 'Angular component',
    places: ['file'],
    angular: true,
    imports: { [CORE]: ['Component'] },
    body: "@Component({\n\tselector: '${1:app-name}',\n\ttemplateUrl: './${2:name}.component.html',\n\tstyleUrls: ['./$2.component.${3:css}'],\n})\nexport class ${4:Name}Component {\n\t$0\n}",
  },
  {
    name: 'a-component-inline',
    description: 'Angular component with its template in the class file',
    places: ['file'],
    angular: true,
    imports: { [CORE]: ['Component'] },
    body: "@Component({\n\tselector: '${1:app-name}',\n\ttemplate: `$2`,\n})\nexport class ${3:Name}Component {\n\t$0\n}",
  },
  {
    name: 'a-service',
    description: 'Angular service',
    places: ['file'],
    angular: true,
    imports: { [CORE]: ['Injectable'] },
    body: "@Injectable({ providedIn: 'root' })\nexport class ${1:Name}Service {\n\t$0\n}",
  },
  {
    name: 'a-directive',
    description: 'Angular directive',
    places: ['file'],
    angular: true,
    imports: { [CORE]: ['Directive'] },
    body: "@Directive({ selector: '[${1:appName}]' })\nexport class ${2:Name}Directive {\n\t$0\n}",
  },
  {
    name: 'a-pipe',
    description: 'Angular pipe',
    places: ['file'],
    angular: true,
    imports: { [CORE]: ['Pipe', 'PipeTransform'] },
    body: "@Pipe({ name: '${1:name}' })\nexport class ${2:Name}Pipe implements PipeTransform {\n\ttransform(value: ${3:string}): ${4:string} {\n\t\treturn ${0:value};\n\t}\n}",
  },
  {
    name: 'a-module',
    description: 'Angular module',
    places: ['file'],
    angular: true,
    imports: { [CORE]: ['NgModule'] },
    body: '@NgModule({\n\timports: [$2],\n\tdeclarations: [$3],\n\texports: [$4],\n})\nexport class ${1:Name}Module {}',
  },
  {
    name: 'a-guard',
    description: 'Angular guard (function)',
    places: ['file'],
    angular: true,
    imports: { '@angular/router': ['CanActivateFn'] },
    body: 'export const ${1:name}Guard: CanActivateFn = (route, state) => {\n\treturn ${0:true};\n};',
  },
  {
    name: 'a-http-interceptor',
    description: 'Angular HTTP interceptor (function)',
    places: ['file'],
    angular: true,
    imports: { '@angular/common/http': ['HttpInterceptorFn'] },
    body: 'export const ${1:name}Interceptor: HttpInterceptorFn = (req, next) => {\n\t$0\n\treturn next(req);\n};',
  },
  { name: 'a-input', description: 'Angular @Input', places: ['member'], angular: true, imports: { [CORE]: ['Input'] }, body: '@Input() ${1:name}: ${2:string};' },
  { name: 'a-output', description: 'Angular @Output', places: ['member'], angular: true, imports: { [CORE]: ['EventEmitter', 'Output'] }, body: '@Output() ${1:name} = new EventEmitter<${2:void}>();' },
  { name: 'a-inject', description: 'Angular inject()', places: ['member'], angular: true, imports: { [CORE]: ['inject'] }, body: 'private readonly ${1:service} = inject(${2:Service});' },
  { name: 'a-viewchild', description: 'Angular @ViewChild', places: ['member'], angular: true, imports: { [CORE]: ['ElementRef', 'ViewChild'] }, body: "@ViewChild('${1:ref}') $1?: ElementRef<${2:HTMLElement}>;" },
  { name: 'a-ngOnInit', description: 'Angular ngOnInit', places: ['member'], angular: true, body: 'ngOnInit(): void {\n\t$0\n}' },
  { name: 'a-ngOnDestroy', description: 'Angular ngOnDestroy', places: ['member'], angular: true, body: 'ngOnDestroy(): void {\n\t$0\n}' },
  { name: 'a-ngOnChanges', description: 'Angular ngOnChanges', places: ['member'], angular: true, imports: { [CORE]: ['SimpleChanges'] }, body: 'ngOnChanges(changes: SimpleChanges): void {\n\t$0\n}' },
  { name: 'a-subscribe', description: 'Subscribe to an observable', places: ['statement'], angular: true, body: '${1:source\\$}.subscribe({\n\tnext: (${2:value}) => {\n\t\t$0\n\t},\n\terror: (error) => {},\n});' },
];

const HTML = (name: string, description: string, place: WebPlace, body: string): WebTemplate => ({ name, description, places: [place], body, angular: true });

export const HTML_TEMPLATES: readonly WebTemplate[] = [
  HTML('a-ngFor', 'Angular *ngFor', 'attribute', '*ngFor="let ${1:item} of ${2:items}"$0'),
  HTML('a-ngForAs', 'Angular *ngFor with its index', 'attribute', '*ngFor="let ${1:item} of ${2:items}; let ${3:i} = index"$0'),
  HTML('a-ngIf', 'Angular *ngIf', 'attribute', '*ngIf="${1:condition}"$0'),
  HTML('a-ngIfElse', 'Angular *ngIf with else', 'attribute', '*ngIf="${1:condition}; else ${2:elseBlock}"$0'),
  HTML('a-ngModel', 'Angular two-way binding', 'attribute', '[(ngModel)]="${1:value}"$0'),
  HTML('a-class', 'Angular class binding', 'attribute', '[class.${1:name}]="${2:condition}"$0'),
  HTML('a-style', 'Angular style binding', 'attribute', '[style.${1:property}]="${2:value}"$0'),
  HTML('a-event', 'Angular event binding', 'attribute', '(${1:click})="${2:handler}(${3:\\$event})"$0'),
  HTML('a-routerLink', 'Angular router link', 'attribute', 'routerLink="/${1:path}" routerLinkActive="${2:active}"$0'),
  HTML('a-if', 'Angular @if block', 'content', '@if (${1:condition}) {\n\t$0\n}'),
  HTML('a-ifElse', 'Angular @if … @else block', 'content', '@if (${1:condition}) {\n\t$2\n} @else {\n\t$0\n}'),
  HTML('a-for', 'Angular @for block', 'content', '@for (${1:item} of ${2:items}; track ${3:$1.id}) {\n\t$0\n} @empty {\n\t\n}'),
  HTML('a-switch', 'Angular @switch block', 'content', '@switch (${1:value}) {\n\t@case (${2:first}) {\n\t\t$0\n\t}\n\t@default {\n\t\t\n\t}\n}'),
  HTML('a-ngContainer', 'Angular ng-container', 'content', '<ng-container *ngIf="${1:condition}">\n\t$0\n</ng-container>'),
  HTML('a-ngTemplate', 'Angular ng-template', 'content', '<ng-template #${1:name}>\n\t$0\n</ng-template>'),
];

export function webTemplatesAt(language: 'script' | 'html', before: string, angular: boolean): WebTemplate[] {
  const place = language === 'html' ? htmlPlace(before) : scriptPlace(before);
  const all = language === 'html' ? HTML_TEMPLATES : SCRIPT_TEMPLATES;
  return place ? all.filter((t) => t.places.includes(place) && (angular || !t.angular)) : [];
}

/** Adds the names to the import of their module, or a new import after the last one. */
export function scriptImportEdit(text: string, module: string, names: readonly string[]): { offset: number; text: string } | undefined {
  const quoted = module.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const existing = new RegExp(`^import\\s*\\{([^}]*)\\}\\s*from\\s*(['"])${quoted}\\2`, 'm').exec(text);
  const present = new Set(existing?.[1].split(',').map((n) => n.trim().replace(/^type /, '')));
  const missing = names.filter((n) => !present.has(n));
  if (missing.length === 0) {
    return undefined;
  }
  if (existing) {
    const list = existing[1].trimEnd();
    const separator = !list.trim() || list.endsWith(',') ? ' ' : ', ';
    return { offset: existing.index + existing[0].indexOf('{') + 1 + list.length, text: `${separator}${missing.join(', ')}` };
  }
  const line = `import { ${missing.join(', ')} } from '${module}';\n`;
  const last = [...text.matchAll(/^import\b[^;]*?['"][^'"\n]+['"];?[^\n]*\n/gm)].at(-1);
  return last ? { offset: last.index + last[0].length, text: line } : { offset: 0, text: `${line}\n` };
}
