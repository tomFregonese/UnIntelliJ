import fileIconTheme from '../../icons/file-icon-theme.json';

/** One side (dark or light) of `icons/file-icon-theme.json`. Pure: shared by the Quick Pick icons and the Project view. */
export type IconSection = {
  fileNames: Record<string, string>;
  fileExtensions: Record<string, string>;
  folderNames: Record<string, string>;
  file: string;
  folder: string;
  rootFolder: string;
};
export const iconTheme = fileIconTheme as unknown as IconSection & { iconDefinitions: Record<string, { iconPath: string }>; light: IconSection };

/** The value for a key of one of the theme's maps, not what every object has (`constructor`, `toString`: names of real files). */
function own(map: Record<string, string>, key: string): string | undefined {
  return Object.hasOwn(map, key) ? map[key] : undefined;
}

/** Icon id for a file name, resolved like VS Code does: full name, then longest extension, then default. */
export function fileIconId(fileName: string, section: IconSection = iconTheme): string {
  const lower = fileName.toLowerCase();
  const named = own(section.fileNames, lower);
  if (named) {
    return named;
  }
  const parts = lower.split('.');
  for (let i = 1; i < parts.length; i++) {
    const ext = parts.slice(i).join('.');
    const byExtension = own(section.fileExtensions, ext);
    if (byExtension) {
      return byExtension;
    }
  }
  return section.file;
}

/** Icon id for a folder name: special names (test, node_modules…), else the plain or root folder. */
export function folderIconId(name: string, root: boolean, section: IconSection = iconTheme): string {
  return own(section.folderNames, name.toLowerCase()) ?? (root ? section.rootFolder : section.folder);
}

/** Path of an icon, relative to the extension's `icons` folder (`files/java.svg`). */
export function iconFile(id: string): string {
  return iconTheme.iconDefinitions[id].iconPath.replace(/^\.\//, '');
}

export interface IconPair {
  dark: string;
  light: string;
}

/** The dark and light icons of a file, relative to the `icons` folder. */
export function fileIcons(fileName: string): IconPair {
  return { dark: iconFile(fileIconId(fileName)), light: iconFile(fileIconId(fileName, iconTheme.light)) };
}

/** The dark and light icons of a folder, relative to the `icons` folder. */
export function folderIcons(name: string, root: boolean): IconPair {
  return { dark: iconFile(folderIconId(name, root)), light: iconFile(folderIconId(name, root, iconTheme.light)) };
}
