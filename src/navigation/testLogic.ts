/** Pairs a class or module with its tests, by name and folder like IntelliJ's Go to Test. */

const JVM = /^(.+)\.(java|kt|groovy|scala)$/;
const SCRIPT = /^(.+?)(?:\.(spec|test))?\.([cm]?[jt]sx?)$/;
/** `FooTest`, `FooTests`, `FooIT`, `FooTestCase`, `FooSpec`, `TestFoo`. */
const JVM_SUFFIX = /(?:Tests?|TestCase|IT|ITCase|Spec)$/;
const JVM_PREFIX = /^Test(?=\p{Lu})/u;

export interface Subject {
  /** Name of the class or module tested. */
  name: string;
  isTest: boolean;
  family: 'jvm' | 'script';
}

const baseName = (path: string): string => path.slice(path.lastIndexOf('/') + 1);
const folder = (path: string): string => path.slice(0, path.lastIndexOf('/'));

/** What a file is about; undefined for the files Go to Test does not handle. */
export function subject(path: string): Subject | undefined {
  const file = baseName(path);
  const jvm = JVM.exec(file);
  if (jvm) {
    const name = jvm[1].replace(JVM_SUFFIX, '').replace(JVM_PREFIX, '');
    return name && name !== jvm[1] ? { name, isTest: true, family: 'jvm' } : { name: jvm[1], isTest: false, family: 'jvm' };
  }
  const script = SCRIPT.exec(file);
  if (script && !script[1].endsWith('.d')) {
    return { name: script[1], isTest: script[2] !== undefined, family: 'script' };
  }
  return undefined;
}

/** Files that may be the other side of the pair: `counterparts` keeps the right ones. */
export function candidatesGlob(from: Subject): string {
  const extensions = from.family === 'jvm' ? '{java,kt,groovy,scala}' : '{ts,tsx,js,jsx,mts,cts,mjs,cjs}';
  if (from.family === 'script') {
    return from.isTest ? `**/${from.name}.${extensions}` : `**/${from.name}.{spec,test}.${extensions}`;
  }
  if (!from.isTest) {
    return `**/*${from.name}*.${extensions}`;
  }
  // `UserServiceSave` may test `UserServiceSave`, `UserService` or `User`.
  const words = from.name.match(/\p{Lu}?[^\p{Lu}]+|\p{Lu}+/gu) ?? [from.name];
  const names = words.map((_, i) => words.slice(0, i + 1).join(''));
  return `**/${names.length > 1 ? `{${names.join(',')}}` : names[0]}.${extensions}`;
}

/** `/a/src/test/java/com/acme` → `/a/com/acme`: the same for a class and its tests. */
function neutral(path: string): string {
  return folder(path)
    .replace(/\/src\/(?:main|test|it|integrationTest)\/(?:java|kotlin|groovy|scala)(?=\/|$)/, '')
    .replace(/\/(?:__tests__|tests?)(?=\/|$)/g, '');
}

function commonStart(a: string, b: string): number {
  let i = 0;
  while (i < a.length && a[i] === b[i]) {
    i++;
  }
  return i;
}

/** The tests of a class, or the classes of a test, best match first. */
export function counterparts(path: string, files: Iterable<string>): string[] {
  const from = subject(path);
  if (!from) {
    return [];
  }
  const found: { path: string; exact: boolean; near: boolean; name: string; common: number }[] = [];
  const here = neutral(path);
  for (const file of files) {
    const to = subject(file);
    if (!to || to.family !== from.family || to.isTest === from.isTest || file === path) {
      continue;
    }
    const exact = to.name === from.name;
    // `UserServiceSaveTest` is about `UserService` too, in the same package.
    const [test, tested] = from.isTest ? [from.name, to.name] : [to.name, from.name];
    const near = neutral(file) === here;
    if (exact || (near && from.family === 'jvm' && test.startsWith(tested) && /^\p{Lu}/u.test(test.slice(tested.length)))) {
      found.push({ path: file, exact, near, name: to.name, common: commonStart(neutral(file), here) });
    }
  }
  // Modules named alike everywhere (`index.ts`): only those next to it when there are.
  const kept = from.family === 'script' && found.some((f) => f.exact && f.near) ? found.filter((f) => f.near) : found;
  return kept.sort((a, b) => Number(b.exact) - Number(a.exact) || Number(b.near) - Number(a.near) || b.name.length - a.name.length || b.common - a.common || a.path.localeCompare(b.path)).map((f) => f.path);
}

/** Where a new test goes, and what it starts with (as a snippet). */
export function newTest(path: string, text: string, scriptSuffix: 'spec' | 'test'): { path: string; body: string } | undefined {
  const from = subject(path);
  if (!from || from.isTest) {
    return undefined;
  }
  if (from.family === 'script') {
    const extension = /\.([cm]?[jt]sx?)$/.exec(path)![1];
    return { path: `${folder(path)}/${from.name}.${scriptSuffix}.${extension}`, body: `describe('${from.name}', () => {\n\tit('\${1:works}', () => {\n\t\t$0\n\t});\n});\n` };
  }
  if (!path.endsWith('.java')) {
    return undefined;
  }
  const target = `${folder(path).replace(/\/src\/main\/java(?=\/|$)/, '/src/test/java')}/${from.name}Test.java`;
  const pack = /^\s*package\s+([\w.]+)\s*;/m.exec(text)?.[1];
  return { path: target, body: `${pack ? `package ${pack};\n\n` : ''}import org.junit.jupiter.api.Test;\n\nclass ${from.name}Test {\n\n\t@Test\n\tvoid \${1:works}() {\n\t\t$0\n\t}\n}\n` };
}
