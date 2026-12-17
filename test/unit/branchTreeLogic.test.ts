import { describe, expect, it } from 'vitest';
import { buildBranchTree, filterBranchTree, firstBranch, matchRange } from '../../src/vcs/branchTreeLogic';

const shape = (nodes: ReturnType<typeof buildBranchTree>): unknown[] => nodes.map((n) => (n.ref === undefined ? { [n.name]: shape(n.children) } : n.name));

describe('buildBranchTree', () => {
  it('groups branches by their prefix, folders before branches', () => {
    const tree = buildBranchTree(['main', 'feature/login', 'feature/payment', 'bugfix/MCE-12/typo', 'develop']);
    expect(shape(tree)).toEqual([{ bugfix: [{ 'MCE-12': ['typo'] }] }, { feature: ['login', 'payment'] }, 'develop', 'main']);
  });

  it('puts remote branches under their remote', () => {
    expect(shape(buildBranchTree(['origin/main', 'origin/feature/login', 'upstream/main']))).toEqual([{ origin: [{ feature: ['login'] }, 'main'] }, { upstream: ['main'] }]);
  });

  it('keeps the full name on a branch and a unique key on every node', () => {
    const [folder] = buildBranchTree(['feature/login']);
    expect(folder.key).toBe('feature');
    expect(folder.children[0]).toMatchObject({ name: 'login', key: 'feature/login', ref: 'feature/login' });
  });

  it('sorts naturally and ignoring case', () => {
    expect(shape(buildBranchTree(['v10', 'v2', 'Alpha', 'beta']))).toEqual(['Alpha', 'beta', 'v2', 'v10']);
  });

  it('is empty without branches', () => {
    expect(buildBranchTree([])).toEqual([]);
  });
});

describe('filterBranchTree', () => {
  const tree = buildBranchTree(['main', 'feature/MCE-6524-boutons', 'feature/other', 'bugfix/MCE-12']);

  it('keeps the branches whose name contains the text, with their folders', () => {
    expect(shape(filterBranchTree(tree, 'mce'))).toEqual([{ bugfix: ['MCE-12'] }, { feature: ['MCE-6524-boutons'] }]);
  });

  it('matches a folder name too: all its branches stay', () => {
    expect(shape(filterBranchTree(tree, 'feature'))).toEqual([{ feature: ['MCE-6524-boutons', 'other'] }]);
  });

  it('keeps everything for an empty search, nothing when nothing matches', () => {
    expect(filterBranchTree(tree, '  ')).toHaveLength(tree.length);
    expect(filterBranchTree(tree, 'zzz')).toEqual([]);
  });
});

describe('firstBranch and matchRange', () => {
  it('finds the first branch top to bottom', () => {
    expect(firstBranch(filterBranchTree(buildBranchTree(['main', 'feature/a', 'feature/b']), 'feature'))).toBe('feature/a');
    expect(firstBranch([])).toBeUndefined();
  });

  it('finds where the text matches in a name', () => {
    expect(matchRange('MCE-6524-boutons', 'mce')).toEqual([0, 3]);
    expect(matchRange('login', 'gin')).toEqual([2, 5]);
    expect(matchRange('login', 'x')).toBeUndefined();
    expect(matchRange('login', '')).toBeUndefined();
  });
});
