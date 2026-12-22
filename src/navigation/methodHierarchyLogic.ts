/** IntelliJ's Method Hierarchy: which types define a method, from the topmost one down. Pure: no `vscode` import. */

/** `add(int, Map<String, Long>)` → `add` and 2; without parentheses (TypeScript…) only the name is known. */
export function signature(symbol: string): { name: string; parameters?: number } {
  const open = symbol.indexOf('(');
  if (open < 0) {
    return { name: symbol };
  }
  const inside = symbol.slice(open + 1, symbol.lastIndexOf(')'));
  let depth = 0;
  let parameters = inside.trim() ? 1 : 0;
  for (const char of inside) {
    if (char === '<') {
      depth++;
    } else if (char === '>') {
      depth--;
    } else if (char === ',' && depth === 0) {
      parameters++;
    }
  }
  return { name: symbol.slice(0, open), parameters };
}

/** Same name and number of parameters: their types are not compared, as `T` in a type is `String` in another. */
export function sameMethod(a: string, b: string): boolean {
  const [first, second] = [signature(a), signature(b)];
  return first.name === second.name && (first.parameters === undefined || second.parameters === undefined || first.parameters === second.parameters);
}

export interface Types<T> {
  key(type: T): string;
  name(type: T): string;
  supertypes(type: T): Promise<T[]>;
  subtypes(type: T): Promise<T[]>;
  defines(type: T): Promise<boolean>;
  /** Library types are listed only when the starting type descends from them: `Runnable` has hundreds of subtypes. */
  inProject(type: T): boolean;
}

export interface Row<T> {
  type: T;
  depth: number;
  defined: boolean;
}

/** The types under the topmost ones defining the method, each before its subtypes. At most `limit` rows. */
export async function methodHierarchy<T>(start: T, types: Types<T>, limit: number): Promise<Row<T>[]> {
  const parents = new Map<string, T[]>();
  const ancestors = new Map<string, T>();
  const climb = async (type: T): Promise<void> => {
    const key = types.key(type);
    if (ancestors.has(key)) {
      return;
    }
    ancestors.set(key, type);
    const found = await types.supertypes(type);
    parents.set(key, found);
    await Promise.all(found.map(climb));
  };
  await climb(start);

  const defining = new Set<string>();
  await Promise.all([...ancestors].map(async ([key, type]) => (key === types.key(start) || (await types.defines(type))) && defining.add(key)));
  const definedAbove = (key: string, seen = new Set([key])): boolean =>
    (parents.get(key) ?? []).some((parent) => {
      const above = types.key(parent);
      return !seen.has(above) && (seen.add(above), defining.has(above) || definedAbove(above, seen));
    });

  const rows: Row<T>[] = [];
  const descend = async (type: T, depth: number, path: readonly string[]): Promise<void> => {
    const key = types.key(type);
    if (rows.length >= limit || path.includes(key)) {
      return;
    }
    rows.push({ type, depth, defined: defining.has(key) || (!ancestors.has(key) && (await types.defines(type))) });
    const children = (await types.subtypes(type)).filter((child) => types.inProject(child) || ancestors.has(types.key(child)));
    for (const child of children.sort((a, b) => types.name(a).localeCompare(types.name(b)))) {
      await descend(child, depth + 1, [...path, key]);
    }
  };
  for (const [key, type] of ancestors) {
    if (defining.has(key) && !definedAbove(key)) {
      await descend(type, 0, []);
    }
  }
  return rows;
}
