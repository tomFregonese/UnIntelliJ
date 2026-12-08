/** Whether `uri` is `root` itself or inside it (URIs as strings). */
export function isUnder(uri: string, root: string): boolean {
  return uri === root || uri.startsWith(root.endsWith('/') ? root : `${root}/`);
}

/** Where `uri` is once `from` (a file or a folder) is renamed to `to`; undefined when not concerned. */
export function movedUri(uri: string, from: string, to: string): string | undefined {
  if (uri === from) {
    return to;
  }
  return isUnder(uri, from) ? to + uri.slice(from.length) : undefined;
}

/** Applies the renames to `items`, keeping the first of entries that end up on the same `uri`. */
export function applyRenames<T extends { uri: string }>(items: readonly T[], renames: readonly { from: string; to: string }[], unique: boolean): T[] {
  const moved = items.map((item) => {
    let uri = item.uri;
    for (const { from, to } of renames) {
      uri = movedUri(uri, from, to) ?? uri;
    }
    return uri === item.uri ? item : { ...item, uri };
  });
  return unique ? moved.filter((item, i) => moved.findIndex((other) => other.uri === item.uri) === i) : moved;
}
