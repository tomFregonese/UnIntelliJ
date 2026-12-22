import * as path from 'node:path';
import { describe, expect, it } from 'vitest';
import { relatedFiles } from '../../src/navigation/relatedLogic';

const dir = path.resolve('app');
const at = (name: string) => path.resolve(dir, name);
const files: Record<string, string> = {
  'user.component.ts': `@Component({ selector: 'app-user', templateUrl: './user.component.html', styleUrls: ['./user.component.scss', "../shared/card.scss", './gone.css'] })\nexport class UserComponent {}`,
  'user.component.html': '<p></p>',
  'user.component.scss': '',
  '../shared/card.scss': '',
  'user.component.spec.ts': '',
  'menu.ts': `@Component({ templateUrl: 'odd-name.html', styleUrl: 'menu.css' })\nexport class Menu {}`,
  'odd-name.html': '',
  'menu.css': '',
  'user.service.ts': 'export class UserService {}',
  'user.service.test.ts': '',
  'alone.ts': 'export const a = 1;',
  'page.html': '',
};
const byPath = new Map(Object.entries(files).map(([name, text]) => [at(name), text]));
const siblings = Object.keys(files).filter((name) => !name.startsWith('..'));
const related = async (name: string) => (await relatedFiles(at(name), siblings, async (f) => byPath.get(f))).map((f) => `${f.kind} ${path.relative(dir, f.path).split(path.sep).join('/')}`);

describe('relatedFiles', () => {
  it('goes from a component to its template, styles and test, leaving out missing files', async () => {
    expect(await related('user.component.ts')).toEqual(['template user.component.html', 'styles user.component.scss', 'styles ../shared/card.scss', 'test user.component.spec.ts']);
  });

  it('goes back from any of them', async () => {
    expect(await related('user.component.html')).toEqual(['component user.component.ts', 'styles user.component.scss', 'styles ../shared/card.scss', 'test user.component.spec.ts']);
    expect(await related('user.component.spec.ts')).toEqual(['component user.component.ts', 'template user.component.html', 'styles user.component.scss', 'styles ../shared/card.scss']);
    expect(await related('odd-name.html')).toEqual(['component menu.ts', 'styles menu.css']);
  });

  it('links any class to its test, and finds nothing for a file on its own', async () => {
    expect(await related('user.service.ts')).toEqual(['test user.service.test.ts']);
    expect(await related('user.service.test.ts')).toEqual(['class user.service.ts']);
    expect(await related('alone.ts')).toEqual([]);
    expect(await related('page.html')).toEqual([]);
  });
});
