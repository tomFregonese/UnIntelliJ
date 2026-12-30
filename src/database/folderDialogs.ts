import * as vscode from 'vscode';
import { askText, showDialog } from '../dialog/dialog';
import { t } from '../i18n/i18n';
import { chooseInMenu, type MenuItem } from '../menu/menu';
import type { ModalWindows } from '../window/modalWindows';
import type { DataSource } from './dataSourceLogic';
import { folderOf, FolderPath, formatFolder, parseFolder } from './folderLogic';

const nameLabel = () => t('Folder name; a/b creates a folder b in a folder a');
const newFolderTitle = (parent: FolderPath) => (parent.length ? t('New folder in {0}', formatFolder(parent)) : t('New Folder'));
const checkName = (value: string) => (parseFolder(value).length ? undefined : t('Enter a folder name'));

/** Asks a folder name (`a/b` for sub-folders), created under `parent`. */
async function askFolderName(windows: ModalWindows, parent: FolderPath, value = ''): Promise<string[] | undefined> {
  const answer = await askText(windows, { title: newFolderTitle(parent), label: nameLabel(), value, validate: checkName, button: t('Create') });
  return answer && [...parent, ...parseFolder(answer.text)];
}

/** Asks for a folder to create under `parent`, and the ids of the data sources to put in it. */
export async function askNewFolder(windows: ModalWindows, sources: readonly DataSource[], parent: FolderPath, checked?: string): Promise<{ path: string[]; ids: string[] } | undefined> {
  const field = (id: string) => `source ${id}`;
  const items = sources.map((source) => ({ name: field(source.id), label: source.name, detail: formatFolder(folderOf(source)), value: source.id === checked }));
  const answer = await showDialog(
    windows,
    {
      title: newFolderTitle(parent),
      fields: [
        { type: 'text', name: 'name', label: nameLabel(), value: '' },
        { type: 'checklist', name: 'sources', label: t('Data sources to put in it'), items },
      ],
      buttons: [t('Create')],
      validate: {
        name: checkName,
        sources: (_, values) => (items.some(({ name }) => values[name]) ? undefined : t('Check at least one data source: a folder holds at least one')),
      },
    },
    async ({ name }) => {
      const path = await askFolderName(windows, parent, String(name));
      const picked =
        path &&
        (await vscode.window.showQuickPick(
          items.map(({ name, label, detail, value }) => ({ label, description: detail, picked: value, name })),
          { canPickMany: true, title: t('New folder {0}', formatFolder(path)), placeHolder: t('Check the data sources to put in it (a folder holds at least one)') },
        ));
      return picked?.length ? { button: 0, values: { name: formatFolder(path!.slice(parent.length)), ...Object.fromEntries(picked.map((item) => [item.name, true])) } } : undefined;
    },
  );
  if (!answer) {
    return undefined;
  }
  const { values } = answer;
  return { path: [...parent, ...parseFolder(String(values.name))], ids: sources.map(({ id }) => id).filter((id) => values[field(id)]) };
}

/** Asks for the folder to move something to, from its `current` one. */
export async function askDestination(windows: ModalWindows, name: string, current: FolderPath, folders: readonly FolderPath[]): Promise<FolderPath | undefined> {
  let destination: FolderPath | undefined;
  const to = (path: FolderPath) => () => (destination = path);
  const item = await chooseInMenu(windows, {
    title: t('Move {0} to', name),
    placeholder: t('Type to filter'),
    groups: [
      {
        items: [
          ...(current.length > 0 ? [{ label: t('No Folder'), run: to([]) }] : []),
          ...folders.map((path): MenuItem => ({ label: path[path.length - 1], icon: 'symbol-folder', image: 'folder', detail: formatFolder(path.slice(0, -1)), run: to(path) })),
        ],
      },
      {
        items: [
          {
            label: t('New Folder…'),
            icon: 'new-folder',
            run: async () => (destination = await askFolderName(windows, [])),
          },
        ],
      },
    ],
  });
  await item?.run?.();
  return destination;
}
