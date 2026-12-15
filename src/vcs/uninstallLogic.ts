/** Is an extension still registered? Pure: no `vscode` import. */

/**
 * VS Code lists the installed extensions in `<extensions folder>/extensions.json`; uninstalling removes
 * the entry at once (the folder itself is deleted later), while an update replaces it by the new
 * version's. `undefined` when the text cannot be read as that list: nothing can be said then.
 */
export function isRegistered(extensionsJson: string, id: string): boolean | undefined {
  let list: unknown;
  try {
    list = JSON.parse(extensionsJson);
  } catch {
    return undefined;
  }
  if (!Array.isArray(list)) {
    return undefined;
  }
  return list.some((entry) => typeof entry?.identifier?.id === 'string' && entry.identifier.id.toLowerCase() === id.toLowerCase());
}
