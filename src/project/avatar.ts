/** The generated icon of a project, after IntelliJ's `AvatarUtils` and `ProjectIconPalette`. Pure: no `vscode` import. */
import type { Avatar } from '../menu/menuProtocol';

/** Colors of IntelliJ's palette: `.avatar-1` to `.avatar-9` in `media/menu.css`. */
const COLORS = 9;

/** `MyProject`, `my-project` and `my old project` give MP. */
export function initials(name: string): string {
  const camelCase = (/\p{L}[\p{L}\p{Nd}]*/u.exec(name)?.[0] ?? '').replace(/(?<=.)[^\p{Lu}]/gu, '').slice(0, 2).toUpperCase();
  if (camelCase.length === 2) {
    return camelCase;
  }
  for (const separator of [' ', ',', '-', '_', '.', /[`'"]/]) {
    const words = name
      .split(separator)
      .map((word) => word.replace(/[^\p{L}\p{Nd}]/gu, ''))
      .filter(Boolean);
    if (words.length > 1) {
      return `${[...words[0]][0]}${[...words.at(-1)!][0]}`.toUpperCase();
    }
  }
  return camelCase;
}

/** The color comes from where the project is: always the same one, as for IntelliJ's remote projects. */
export function projectAvatar(name: string, uri: string): Avatar {
  let hash = 0;
  for (let i = 0; i < uri.length; i++) {
    hash = (hash * 31 + uri.charCodeAt(i)) | 0;
  }
  return { text: initials(name), color: Math.abs(hash % COLORS) + 1 };
}
