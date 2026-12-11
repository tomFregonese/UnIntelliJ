import { mkdtempSync, promises as fs, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { IndexEngine } from '../../src/indexing/engine';
import { Exclusions, globToRegExp } from '../../src/indexing/glob';
import { charMask, IndexStore } from '../../src/indexing/store';
import { parseQuery } from '../../src/search/matcher';
import { SK } from '../../src/indexing/symbols';

describe('glob exclusions', () => {
  it('follows VS Code glob syntax', () => {
    const match = (glob: string, p: string) => new RegExp(`^${globToRegExp(glob)}$`).test(p);
    expect(match('**/node_modules', 'node_modules')).toBe(true);
    expect(match('**/node_modules', 'web/node_modules')).toBe(true);
    expect(match('**/node_modules', 'web/node_modules2')).toBe(false);
    expect(match('**/target/**', 'api/target')).toBe(true);
    expect(match('**/target/**', 'api/target/classes/A.class')).toBe(true);
    expect(match('**/*.class', 'a/b/C.class')).toBe(true);
    expect(match('**/*.{js,map}', 'out/x.map')).toBe(true);
    expect(match('build', 'build')).toBe(true);
    expect(match('build', 'src/build')).toBe(false);
    expect(match('src/**/gen?.ts', 'src/a/b/gen1.ts')).toBe(true);
    expect(match('**/[Bb]in', 'x/Bin')).toBe(true);
    expect(match('**/.DS_Store', 'a/.DS_Store')).toBe(true);
  });

  it('excludes what is inside an excluded folder', () => {
    const exclusions = new Exclusions(['**/node_modules', 'dist']);
    expect(exclusions.excludes('web/node_modules/lib/index.js')).toBe(true);
    expect(exclusions.excludes('dist/main.js')).toBe(true);
    expect(exclusions.excludes('src/dist.ts')).toBe(false);
    expect(new Exclusions([]).excludes('a')).toBe(false);
  });
});

describe('index store', () => {
  const store = (roots = [{ path: path.resolve('/w/app'), name: 'app' }]) => {
    const s = new IndexStore(false);
    s.setRoots(roots);
    return s;
  };

  it('finds files by name and folder, the folder name included', () => {
    const s = store();
    s.put(path.resolve('/w/app/src/user.service.ts'), 1, 1, 0, undefined);
    s.put(path.resolve('/w/app/bridge/application.properties'), 1, 1, 0, undefined);
    s.put(path.resolve('/w/outside.ts'), 1, 1, 0, undefined);
    expect(s.size).toBe(2);
    expect(s.queryFiles(parseQuery('usvc'), 10)).toEqual([{ path: path.resolve('/w/app/src/user.service.ts'), name: 'user.service.ts', relativeDir: 'src' }]);
    expect(s.queryFiles(parseQuery('app application.properties'), 10).map((f) => f.name)).toEqual(['application.properties']);
  });

  it('prefixes paths with the folder name in multi-root workspaces', () => {
    const s = store([
      { path: path.resolve('/w/api'), name: 'api' },
      { path: path.resolve('/w/web'), name: 'web' },
    ]);
    s.put(path.resolve('/w/web/src/main.ts'), 1, 1, 1, [{ name: 'bootstrap', kind: SK.Function, line: 0, character: 0 }]);
    expect(s.queryFiles(parseQuery('main'), 10)[0].relativeDir).toBe('web/src');
    expect(s.querySymbols('boot', false, 10)[0].relativePath).toBe('web/src/main.ts');
  });

  it('narrows symbol searches as the text grows, with the same results as a full search', () => {
    const s = store();
    const names = ['UserService', 'UserRepository', 'useState', 'Users', 'OrderService', 'userServiceMock', 'ServiceUser'];
    s.put(
      path.resolve('/w/app/a.ts'),
      1,
      1,
      1,
      names.map((name, line) => ({ name, kind: name.startsWith('use') ? SK.Function : SK.Class, line, character: 0 })),
    );
    const names_ = (typed: string, classesOnly = false) => s.querySymbols(typed, classesOnly, 10).map((h) => h.name);
    expect(names_('u')).toHaveLength(6); // OrderService has no u
    expect(names_('us')).toEqual(['Users', 'useState', 'UserService', 'UserRepository', 'userServiceMock', 'ServiceUser']);
    expect(names_('USvc')).toEqual(['UserService', 'userServiceMock']);
    const fresh = store();
    fresh.put(path.resolve('/w/app/a.ts'), 1, 1, 1, names.map((name, line) => ({ name, kind: SK.Class, line, character: 0 })));
    expect(fresh.querySymbols('USvc', false, 10).map((h) => h.name)).toEqual(['UserService', 'userServiceMock']);
    expect(names_('user', true)).toEqual(['Users', 'UserService', 'UserRepository', 'ServiceUser']);
  });

  it('computes letter masks', () => {
    expect(charMask('Ab')).toBe(charMask('ba'));
    expect(charMask('a') & charMask('xyz')).toBe(0);
  });
});

describe('index engine', () => {
  let dir: string;
  let workspace: string;
  let storage: string;

  beforeEach(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'unintellij-index-'));
    workspace = path.join(dir, 'shop');
    storage = path.join(dir, 'storage');
    await write('src/main/java/com/acme/OrderService.java', 'package com.acme;\npublic class OrderService {\n  public void placeOrder() {}\n}\n');
    await write('web/src/app/user.service.ts', 'export class UserService {\n  load() {}\n}\n');
    await write('web/node_modules/lib/index.ts', 'export class Hidden {}\n');
    await write('target/classes/OrderService.class', 'binary');
    await write('README.md', '# Shop\n');
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  async function write(rel: string, text: string): Promise<string> {
    const file = path.join(workspace, rel);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
    return file;
  }

  function engine(logs: string[] = []): IndexEngine {
    const e = new IndexEngine(storage, { log: (_level, message) => logs.push(message) });
    e.configure({ roots: [{ path: workspace, name: 'shop' }], excludes: ['**/.git/**', '**/node_modules/**', '**/target/**'] });
    return e;
  }

  const fileNames = async (e: IndexEngine, typed: string) => (await e.queryFiles(parseQuery(typed), 50)).map((f) => f.name).sort();
  const symbolNames = async (e: IndexEngine, typed: string) => (await e.querySymbols(typed, false, 50)).map((s) => s.name).sort();

  it('indexes project files and their declarations, without excluded folders', async () => {
    const e = engine();
    await e.idle();
    expect(e.status()).toEqual({ complete: true, files: 3, symbols: 4 });
    expect(await fileNames(e, 'service')).toEqual(['OrderService.java', 'user.service.ts']);
    expect(await symbolNames(e, 'Hidden')).toEqual([]);
    const [order] = await e.querySymbols('OrdSer', true, 10);
    expect(order).toMatchObject({ name: 'OrderService', kind: SK.Class, line: 1, character: 13, container: 'com.acme', relativePath: 'src/main/java/com/acme/OrderService.java' });
    await e.dispose();
  });

  it('loads the saved index and reads again only what changed while closed', async () => {
    const first = engine();
    await first.idle();
    await first.dispose();

    await write('web/src/app/user.service.ts', 'export class UserService {\n  save() {}\n}\n// longer now\n');
    await fs.rm(path.join(workspace, 'README.md'));
    await write('docs/guide.md', '# Guide\n');

    const logs: string[] = [];
    const second = engine(logs);
    await second.idle();
    expect(logs.find((l) => l.startsWith('Index loaded'))).toContain('3 files');
    expect(logs.find((l) => l.startsWith('Index up to date'))).toContain('(2 files read');
    expect(await symbolNames(second, 'save')).toEqual(['save']);
    expect(await symbolNames(second, 'load')).toEqual([]);
    expect(await fileNames(second, 'readme')).toEqual([]);
    expect(await fileNames(second, 'guide')).toEqual(['guide.md']);
    await second.dispose();
  });

  it('follows file events and replays the journal after a restart', async () => {
    const e = engine();
    await e.idle();
    const created = await write('web/src/app/cart.component.ts', 'export class CartComponent {}\n');
    e.notify([{ kind: 'created', path: created }]);
    await e.idle();
    expect(await symbolNames(e, 'CartComp')).toEqual(['CartComponent']);

    // A folder moved in at once: one event for the folder.
    await write('lib/util/strings.ts', 'export function capitalize() {}\n');
    e.notify([{ kind: 'created', path: path.join(workspace, 'lib') }]);
    await e.idle();
    expect(await symbolNames(e, 'capitalize')).toEqual(['capitalize']);

    await fs.rm(path.join(workspace, 'web'), { recursive: true });
    e.notify([{ kind: 'deleted', path: path.join(workspace, 'web') }]);
    await e.idle();
    expect(await fileNames(e, 'ts')).toEqual(['strings.ts']);
    await e.dispose();

    // Journal cut short by a crash: the broken line is ignored.
    await fs.appendFile(path.join(storage, 'journal.jsonl'), '["p","/broken');
    const logs: string[] = [];
    const restarted = engine(logs);
    await restarted.idle();
    expect(logs.find((l) => l.startsWith('Index up to date'))).toContain('(0 files read');
    expect(await symbolNames(restarted, 'capitalize')).toEqual(['capitalize']);
    expect(await symbolNames(restarted, 'CartComponent')).toEqual([]);
    await restarted.dispose();
  });

  it('drops files of a newly excluded folder and rebuilds on invalidation', async () => {
    const e = engine();
    await e.idle();
    e.configure({ roots: [{ path: workspace, name: 'shop' }], excludes: ['**/node_modules/**', '**/target/**', 'web'] });
    await e.idle();
    expect(await fileNames(e, 'service')).toEqual(['OrderService.java']);

    await e.invalidate();
    expect(e.status().complete).toBe(false);
    await e.idle();
    expect(e.status()).toMatchObject({ complete: true, files: 2 });
    await e.dispose();
  });
});
