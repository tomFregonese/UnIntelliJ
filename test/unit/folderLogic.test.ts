import { describe, expect, it } from 'vitest';
import type { DataSource } from '../../src/database/dataSourceLogic';
import { allFolders, folderContent, folderOf, formatFolder, moveFolder, moveSources, parseFolder, removeFolder, renameFolder, sourcesUnder } from '../../src/database/folderLogic';

const source = (id: string, folder?: string[]): DataSource => ({ id, name: id, host: 'h', port: 5432, database: 'd', user: 'u', ssl: 'prefer', readOnly: false, color: 'none', ...(folder && { folder }) });
const folders = (sources: DataSource[]) => Object.fromEntries(sources.map((s) => [s.id, formatFolder(folderOf(s))]));

// 50 levels deep, to be sure nothing depends on the depth.
const deep = Array.from({ length: 50 }, (_, i) => `l${i}`);
const sources = [source('top'), source('bridge-dev', ['Bridge', 'dev']), source('bridge-prod', ['Bridge']), source('gaa', ['GAA']), source('deep', deep)];

describe('folder paths', () => {
  it('parses and formats a/b, ignoring blanks', () => {
    expect(parseFolder(' Bridge / dev //')).toEqual(['Bridge', 'dev']);
    expect(formatFolder(['Bridge', 'dev'])).toBe('Bridge/dev');
    expect(folderOf(source('x', [' a ', '', 'b']))).toEqual(['a', 'b']);
  });
});

describe('folderContent', () => {
  it('lists sub-folders by name, then the data sources of the folder', () => {
    expect(folderContent(sources, [])).toEqual({ folders: ['Bridge', 'GAA', 'l0'], sources: [sources[0]] });
    expect(folderContent(sources, ['Bridge'])).toEqual({ folders: ['dev'], sources: [sources[2]] });
    expect(folderContent(sources, deep).sources.map((s) => s.id)).toEqual(['deep']);
    expect(sourcesUnder(sources, ['Bridge']).map((s) => s.id)).toEqual(['bridge-dev', 'bridge-prod']);
  });

  it('lists every folder in tree order, at any depth', () => {
    const all = allFolders(sources);
    expect(all.slice(0, 3)).toEqual([['Bridge'], ['Bridge', 'dev'], ['GAA']]);
    expect(all).toHaveLength(3 + 50);
  });
});

describe('moving', () => {
  it('moves data sources in and out of folders', () => {
    expect(folders(moveSources(sources, ['top'], ['GAA', 'qualif'])).top).toBe('GAA/qualif');
    expect(moveSources(sources, ['gaa'], [])[3]).not.toHaveProperty('folder');
  });

  it('moves a folder with its content, never into itself', () => {
    const moved = moveFolder(sources, ['Bridge'], ['GAA'])!;
    expect(folders(moved)).toMatchObject({ 'bridge-dev': 'GAA/Bridge/dev', 'bridge-prod': 'GAA/Bridge', gaa: 'GAA' });
    expect(moveFolder(sources, ['Bridge'], ['Bridge', 'dev'])).toBeUndefined();
    expect(folders(moveFolder(sources, ['Bridge', 'dev'], [])!)['bridge-dev']).toBe('dev');
  });

  it('renames a folder (merging with a sibling of that name) and removes one, its content moving up', () => {
    expect(folders(renameFolder(sources, ['Bridge'], 'Pont')!)).toMatchObject({ 'bridge-dev': 'Pont/dev', 'bridge-prod': 'Pont' });
    expect(folders(renameFolder(sources, ['Bridge'], 'GAA')!)).toMatchObject({ 'bridge-prod': 'GAA', gaa: 'GAA' });
    expect(renameFolder(sources, ['Bridge'], ' ')).toBeUndefined();
    expect(renameFolder(sources, ['Bridge'], 'a/b')).toBeUndefined();
    expect(folders(removeFolder(sources, ['Bridge']))).toMatchObject({ 'bridge-dev': 'dev', 'bridge-prod': '' });
  });
});
