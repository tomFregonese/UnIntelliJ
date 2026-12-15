import { describe, expect, it } from 'vitest';
import { accept, sortOf, suggest, toggleSort } from '../../src/database/filterLogic';

const columns = ['id', 'name', 'createdAt', 'status'];

describe('suggest', () => {
  it('proposes columns then keywords for the typed word', () => {
    const s = suggest('where', 'na', 2, columns)!;
    expect(s.from).toBe(0);
    expect(s.items.map((i) => i.label)).toEqual(['name']);
  });

  it('quotes names that need it', () => {
    const s = suggest('where', 'cre', 3, columns)!;
    expect(s.items[0]).toEqual({ label: 'createdAt', insert: '"createdAt"', kind: 'column' });
  });

  it('works on the word at the caret, after other text', () => {
    const s = suggest('where', 'id = 1 AND st', 13, columns)!;
    expect(s.from).toBe(11);
    expect(s.items[0].label).toBe('status');
  });

  it('proposes keywords of the box', () => {
    expect(suggest('where', 'id = 1 an', 9, columns)!.items[0].label).toBe('AND');
    expect(suggest('orderBy', 'id de', 5, columns)!.items[0].label).toBe('DESC');
  });

  it('says nothing for an empty word unless forced, nor inside a string', () => {
    expect(suggest('where', 'id = ', 5, columns)).toBeUndefined();
    expect(suggest('where', 'id = ', 5, columns, true)!.items.length).toBeGreaterThan(columns.length);
    expect(suggest('where', "name = 'na", 11, columns)).toBeUndefined();
  });

  it('replaces a typed quote', () => {
    const s = suggest('where', '"cre', 4, columns)!;
    expect(s.from).toBe(0);
    expect(accept('"cre', 4, s, s.items[0])).toEqual({ text: '"createdAt" ', caret: 12 });
  });

  it('keeps the text after the caret', () => {
    const s = suggest('where', 'na = 3', 2, columns)!;
    expect(accept('na = 3', 2, s, s.items[0])).toEqual({ text: 'name = 3', caret: 5 });
  });
});

describe('toggleSort', () => {
  it('cycles ASC, DESC, none', () => {
    expect(toggleSort('', 'name', false)).toBe('name');
    expect(toggleSort('name', 'name', false)).toBe('name DESC');
    expect(toggleSort('name DESC', 'name', false)).toBe('');
  });

  it('replaces the others unless additive', () => {
    expect(toggleSort('id', 'name', false)).toBe('name');
    expect(toggleSort('id', 'name', true)).toBe('id, name');
    expect(toggleSort('id, name DESC', 'name', true)).toBe('id');
    expect(toggleSort('id, name', 'name', true)).toBe('id, name DESC');
  });

  it('reads quoted names, any case and extra clauses', () => {
    expect(sortOf('"createdAt" desc nulls last', 'createdAt')).toBe('desc');
    expect(sortOf('NAME', 'name')).toBe('asc');
    expect(sortOf('lower(name)', 'name')).toBeUndefined();
  });

  it('keeps items that are not plain columns', () => {
    expect(toggleSort('lower(name), id', 'status', true)).toBe('lower(name), id, status');
  });
});
