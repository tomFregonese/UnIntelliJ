import { describe, expect, it } from 'vitest';
import type { ProjectNode } from '../../src/project/projectProtocol';
import { click, flatten, folderStatuses, isIgnored, onKey, Row, scrollToCenter, scrollToShow, typeAhead, visibleRange } from '../../src/project/treeLogic';

const file = (id: string): ProjectNode => ({ id, name: id.split('/').pop()!, kind: 'file', dir: false });
const folder = (id: string): ProjectNode => ({ id, name: id.split('/').pop()!, kind: 'folder', dir: true });
const none = { shift: false, mod: false };

const roots = [folder('file:///p')];
const children = {
  'file:///p': [folder('file:///p/src'), folder('file:///p/doc'), file('file:///p/pom.xml')],
  'file:///p/src': [file('file:///p/src/A.java'), file('file:///p/src/B.java')],
};

function rowsOf(open: string[]): Row[] {
  return flatten(roots, children, new Set(open));
}
const ids = (rows: Row[]) => rows.map((r) => r.node.id.replace('file:///p', '').replace(/^\//, '') || 'p');

describe('flatten', () => {
  it('shows only the children of open folders, in order, with their depth', () => {
    expect(ids(rowsOf([]))).toEqual(['p']);
    const rows = rowsOf(['file:///p', 'file:///p/src']);
    expect(ids(rows)).toEqual(['p', 'src', 'src/A.java', 'src/B.java', 'doc', 'pom.xml']);
    expect(rows.map((r) => r.depth)).toEqual([0, 1, 2, 2, 1, 1]);
    expect(rows[2].parent).toBe('file:///p/src');
  });

  it('keeps an open folder whose children have not arrived as a leaf', () => {
    expect(ids(flatten(roots, {}, new Set(['file:///p'])))).toEqual(['p']);
  });
});

describe('selection', () => {
  const rows = rowsOf(['file:///p', 'file:///p/src']);
  it('selects one row, toggles with Ctrl/Cmd and ranges with Shift', () => {
    let state = click(rows, { selected: [] }, 'file:///p/src/A.java', none);
    expect(state.selected).toEqual(['file:///p/src/A.java']);
    state = click(rows, state, 'file:///p/doc', { shift: true, mod: false });
    expect(state.selected).toEqual(['file:///p/src/A.java', 'file:///p/src/B.java', 'file:///p/doc']);
    state = click(rows, state, 'file:///p/pom.xml', { shift: false, mod: true });
    expect(state.selected).toHaveLength(4);
    state = click(rows, state, 'file:///p/doc', { shift: false, mod: true });
    expect(state.selected).not.toContain('file:///p/doc');
  });
});

describe('keyboard', () => {
  const rows = rowsOf(['file:///p', 'file:///p/src']);
  const at = (id: string) => ({ selected: [id], anchor: id, focus: id });

  it('moves the selection with the arrows, Home, End and the pages', () => {
    expect(onKey(rows, at('file:///p/src'), 'ArrowDown', none, 5)!.state.focus).toBe('file:///p/src/A.java');
    expect(onKey(rows, at('file:///p/src'), 'ArrowUp', none, 5)!.state.focus).toBe('file:///p');
    expect(onKey(rows, at('file:///p'), 'End', none, 5)!.state.focus).toBe('file:///p/pom.xml');
    expect(onKey(rows, at('file:///p/pom.xml'), 'Home', none, 5)!.state.focus).toBe('file:///p');
    expect(onKey(rows, at('file:///p'), 'PageDown', none, 3)!.state.focus).toBe('file:///p/src/B.java');
    expect(onKey(rows, at('file:///p/pom.xml'), 'ArrowDown', none, 5)!.state.focus).toBe('file:///p/pom.xml');
  });

  it('extends the selection with Shift', () => {
    const out = onKey(rows, at('file:///p/src'), 'ArrowDown', { shift: true, mod: false }, 5)!;
    expect(out.state.selected).toEqual(['file:///p/src', 'file:///p/src/A.java']);
    expect(out.state.anchor).toBe('file:///p/src');
  });

  it('opens with Right, enters, closes with Left and goes up to the parent', () => {
    expect(onKey(rows, at('file:///p/doc'), 'ArrowRight', none, 5)!.expand).toEqual({ id: 'file:///p/doc', open: true });
    expect(onKey(rows, at('file:///p/src'), 'ArrowRight', none, 5)!.state.focus).toBe('file:///p/src/A.java');
    expect(onKey(rows, at('file:///p/src'), 'ArrowLeft', none, 5)!.expand).toEqual({ id: 'file:///p/src', open: false });
    expect(onKey(rows, at('file:///p/src/B.java'), 'ArrowLeft', none, 5)!.state.focus).toBe('file:///p/src');
    expect(onKey(rows, at('file:///p/src/B.java'), 'ArrowRight', none, 5)).toBeUndefined();
  });

  it('opens a file and toggles a folder with Enter', () => {
    expect(onKey(rows, at('file:///p/pom.xml'), 'Enter', none, 5)!.open).toBe('file:///p/pom.xml');
    expect(onKey(rows, at('file:///p/doc'), 'Enter', none, 5)!.expand).toEqual({ id: 'file:///p/doc', open: true });
    expect(onKey(rows, at('file:///p/src'), 'Enter', none, 5)!.expand).toEqual({ id: 'file:///p/src', open: false });
  });

  it('selects everything with Ctrl/Cmd+A and ignores other keys', () => {
    expect(onKey(rows, at('file:///p'), 'a', { shift: false, mod: true }, 5)!.state.selected).toHaveLength(6);
    expect(onKey(rows, at('file:///p'), 'a', none, 5)).toBeUndefined();
    expect(onKey(rows, at('file:///p'), 'F2', none, 5)).toBeUndefined();
  });

  it('jumps to a name typed', () => {
    expect(typeAhead(rows, 0, 'po')).toBe(5);
    expect(typeAhead(rows, 2, 'b')).toBe(3);
    expect(typeAhead(rows, 2, 'a')).toBe(2);
    expect(typeAhead(rows, 0, 'zz')).toBe(-1);
  });
});

describe('window of rows', () => {
  it('draws the visible rows with a margin', () => {
    expect(visibleRange(0, 220, 22, 1000, 2)).toEqual([0, 12]);
    expect(visibleRange(2200, 220, 22, 1000, 2)).toEqual([98, 112]);
    expect(visibleRange(0, 220, 22, 5, 8)).toEqual([0, 5]);
    expect(visibleRange(0, 220, 22, 0)).toEqual([0, 0]);
  });

  it('scrolls only as far as needed to show a row', () => {
    expect(scrollToShow(0, 220, 22, 3)).toBe(0);
    expect(scrollToShow(0, 220, 22, 20)).toBe(242);
    expect(scrollToShow(440, 220, 22, 5)).toBe(110);
  });

  it('puts a row in the middle, the first ones where they are', () => {
    expect(scrollToCenter(220, 22, 20)).toBe(341);
    expect(scrollToCenter(220, 22, 2)).toBe(0);
  });
});

describe('Git colors', () => {
  it('colors the folders that contain changes with the strongest status', () => {
    const folders = folderStatuses({ 'file:///p/src/a/A.java': 'U', 'file:///p/src/B.java': 'M', 'file:///p/doc/x.md': 'D' });
    expect(folders.get('file:///p/src')).toBe('M');
    expect(folders.get('file:///p/src/a')).toBe('U');
    expect(folders.get('file:///p')).toBe('M');
    expect(folders.has('file:///p/doc')).toBe(false);
  });

  it('knows what an ignored folder covers', () => {
    const ignored = new Set(['file:///p/target']);
    expect(isIgnored('file:///p/target', ignored)).toBe(true);
    expect(isIgnored('file:///p/target/classes/A.class', ignored)).toBe(true);
    expect(isIgnored('file:///p/targets', ignored)).toBe(false);
    expect(isIgnored('file:///p/src', ignored)).toBe(false);
  });
});
