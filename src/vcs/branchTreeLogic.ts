/**
 * The branch tree of the Git log (IntelliJ's Branches panel): `feature/login` sits in a `feature`
 * folder, `origin/feature/login` in `feature` under `origin`. Pure: no `vscode` import.
 */

export interface BranchNode {
  /** Shown name: the last part of the branch name, or the folder's name. */
  name: string;
  /** Unique among the nodes: the folder path or the full branch name. */
  key: string;
  /** Full branch name for a branch (what the log filters on), absent for a folder. */
  ref?: string;
  children: BranchNode[];
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** Folders first, then branches, each by name (natural order: v2 before v10). */
function sortNodes(nodes: BranchNode[]): BranchNode[] {
  nodes.sort((a, b) => Number(a.ref !== undefined) - Number(b.ref !== undefined) || collator.compare(a.name, b.name));
  nodes.forEach((node) => sortNodes(node.children));
  return nodes;
}

export function buildBranchTree(refs: readonly string[]): BranchNode[] {
  const roots: BranchNode[] = [];
  for (const ref of refs) {
    const parts = ref.split('/');
    let level = roots;
    parts.forEach((part, index) => {
      const key = parts.slice(0, index + 1).join('/');
      if (index === parts.length - 1) {
        level.push({ name: part, key, ref, children: [] });
        return;
      }
      let folder = level.find((node) => node.ref === undefined && node.key === key);
      if (!folder) {
        folder = { name: part, key, children: [] };
        level.push(folder);
      }
      level = folder.children;
    });
  }
  return sortNodes(roots);
}

/** What the search keeps: the branches whose full name contains the text (case-insensitive), under their folders. */
export function filterBranchTree(nodes: readonly BranchNode[], query: string): BranchNode[] {
  const text = query.trim().toLowerCase();
  if (!text) {
    return [...nodes];
  }
  const keep = (node: BranchNode): BranchNode | undefined => {
    if (node.ref !== undefined) {
      return node.ref.toLowerCase().includes(text) ? node : undefined;
    }
    const children = node.children.map(keep).filter((child): child is BranchNode => child !== undefined);
    return children.length > 0 ? { ...node, children } : undefined;
  };
  return nodes.map(keep).filter((node): node is BranchNode => node !== undefined);
}

/** The first branch of the tree, top to bottom (Enter in the search box picks it). */
export function firstBranch(nodes: readonly BranchNode[]): string | undefined {
  for (const node of nodes) {
    const ref = node.ref ?? firstBranch(node.children);
    if (ref !== undefined) {
      return ref;
    }
  }
  return undefined;
}

/** Where the text matches in a name (to highlight it), or undefined. */
export function matchRange(name: string, query: string): [number, number] | undefined {
  const text = query.trim().toLowerCase();
  const start = text ? name.toLowerCase().indexOf(text) : -1;
  return start < 0 ? undefined : [start, start + text.length];
}
