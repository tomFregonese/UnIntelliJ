import { describe, expect, it } from 'vitest';
import { arrangeMenu, npmCommandLine, parseEnv, rememberStart, togglePin, uniqueName } from '../../src/run/runConfigLogic';

describe('runConfigLogic', () => {
  it('parses IntelliJ-style environment variables', () => {
    expect(parseEnv('A=1; B = two ;bad;C=x=y')).toEqual({ A: '1', B: 'two', C: 'x=y' });
    expect(parseEnv('')).toEqual({});
  });

  it('passes arguments the way each package manager expects', () => {
    expect(npmCommandLine('npm', 'start')).toBe('npm run start');
    expect(npmCommandLine('npm', 'start', '--port 4300')).toBe('npm run start -- --port 4300');
    expect(npmCommandLine('yarn', 'start', '--port 4300')).toBe('yarn start --port 4300');
    expect(npmCommandLine('pnpm', 'start', ' ')).toBe('pnpm run start');
  });

  it('names copies like IntelliJ', () => {
    expect(uniqueName('start', [])).toBe('start');
    expect(uniqueName('start', ['start', 'start (1)'])).toBe('start (2)');
  });

  it('keeps the last starts, and pins in order', () => {
    expect(rememberStart(['b', 'a'], 'a', 0)).toEqual(['a', 'b']);
    expect(rememberStart(Array.from({ length: 12 }, (_, i) => `c${i}`), 'new', 1)).toHaveLength(11);
    expect(togglePin(togglePin(['a'], 'b'), 'a')).toEqual(['b']);
  });

  it('shows five recent configurations at most, without those pinned or deleted, and folds the others', () => {
    const all = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((id) => ({ id }));
    const ids = (list: { id: string }[]) => list.map(({ id }) => id).join('');
    const menu = arrangeMenu(all, ['g', 'gone'], ['f', 'g', 'gone', 'e', 'd', 'c', 'b', 'a']);
    expect([ids(menu.pinned), ids(menu.recent), menu.folds]).toEqual(['g', 'fedcb', true]);
  });

  it('shows all the configurations while there are few, or none was started', () => {
    const few = [{ id: 'a' }, { id: 'b' }];
    expect(arrangeMenu(few, ['b'], ['a'])).toEqual({ pinned: [{ id: 'b' }], recent: [], folds: false });
    expect(arrangeMenu(['a', 'b', 'c', 'd', 'e'].map((id) => ({ id })), [], []).folds).toBe(false);
  });
});
