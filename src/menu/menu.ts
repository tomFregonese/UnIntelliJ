import * as vscode from 'vscode';
import { ModalPage, ModalWindows } from '../window/modalWindows';
import type { FromMenuPage, MenuRow, RowButton, RowGroup, ToMenuPage } from './menuProtocol';

const SIZE = { width: 560, height: 560 };
/** Heights in the page (`media/menu.css`). */
const ROW = 24;
const FIELD = 40;
const PADDING = 13;
/** Enough for a submenu. */
const MIN_HEIGHT = 340;

export interface MenuButton extends RowButton {
  /** The menu stays open, with the groups given back. */
  run: () => Promise<MenuGroup[]>;
}

export interface MenuItem extends Omit<MenuRow, 'hasSubmenu' | 'inert' | 'buttons'> {
  /** Not in a submenu. */
  buttons?: MenuButton[];
  run?: () => unknown;
  submenu?: () => MenuGroup[];
}

export interface MenuGroup extends Omit<RowGroup, 'rows' | 'folded'> {
  items: MenuItem[];
}

export interface Menu {
  /** Remembers the groups that the user folds, under this name. */
  id?: string;
  title: string;
  placeholder: string;
  groups: MenuGroup[];
  /** The status bar entry it opens at; the middle of the window when absent. */
  entry?: string;
}

const itemsOf = (groups: readonly MenuGroup[]): MenuItem[] => groups.flatMap((group) => group.items);

const rowsOf = (groups: readonly MenuGroup[], folded: readonly string[] = []): RowGroup[] =>
  groups
    .filter((group) => group.items.length > 0)
    .map(({ label, items }) => ({
      label,
      folded: label !== undefined && folded.includes(label),
      rows: items.map(({ run, submenu, buttons, ...row }) => ({ ...row, buttons: buttons?.map(({ icon, label, key }) => ({ icon, label, key })), hasSubmenu: submenu !== undefined, inert: !run && !submenu })),
    }));

function contentHeight(groups: readonly MenuGroup[]): number {
  const shown = groups.filter((group) => group.items.length > 0);
  const rows = itemsOf(shown).length + shown.filter((group) => group.label).length;
  return Math.max(MIN_HEIGHT, FIELD + rows * ROW + shown.length * PADDING);
}

/**
 * A popup menu like IntelliJ's: a field that searches, groups to fold, submenus. Resolves to the item chosen, once the
 * menu is closed: the caller runs it. A Quick Pick takes its place where VS Code cannot open our pages.
 */
export async function chooseInMenu(windows: ModalWindows, menu: Menu): Promise<MenuItem | undefined> {
  let { groups } = menu;
  let items = itemsOf(groups);
  const foldedKey = `menu.folded.${menu.id}`;
  const folded = () => windows.state.get<string[]>(foldedKey, []);
  let submenu: { row: number; items: MenuItem[] } | undefined;
  let chosen: MenuItem | undefined;

  const receive = (message: FromMenuPage): void => {
    switch (message.type) {
      case 'submenu': {
        const actions = items[message.row]?.submenu?.();
        if (actions) {
          submenu = { row: message.row, items: itemsOf(actions) };
          page.post({ type: 'submenu', row: message.row, groups: rowsOf(actions) });
        }
        break;
      }
      case 'run':
        chosen = message.sub === undefined ? items[message.row] : submenu?.row === message.row ? submenu.items[message.sub] : undefined;
        void page.close();
        break;
      case 'button':
        void press(items[message.row]?.buttons?.[message.button]);
        break;
      case 'fold':
        if (menu.id) {
          void windows.state.update(foldedKey, [...folded().filter((label) => label !== message.label), ...(message.folded ? [message.label] : [])]);
        }
        break;
    }
  };
  // The page waits for the answer: its rows are always those of `items`.
  const press = async (button: MenuButton | undefined): Promise<void> => {
    try {
      groups = (await button?.run()) ?? groups;
    } finally {
      items = itemsOf(groups);
      page.post({ type: 'update', groups: rowsOf(groups, folded()) });
    }
  };
  const place = menu.entry ? { ...(await windows.placeOf(menu.entry)), height: contentHeight(groups) } : undefined;
  const page = new ModalPage<ToMenuPage, FromMenuPage>(windows, 'menu', SIZE, receive, place);
  page.post({ type: 'menu', placeholder: menu.placeholder, groups: rowsOf(groups, folded()) });
  if (!(await page.open(menu.title))) {
    return chooseInQuickPick(groups, menu.title, menu.placeholder);
  }
  await page.whenClosed;
  await page.close(); // the editor behind is the active one again
  return chosen;
}

type Pick = vscode.QuickPickItem & { item?: MenuItem };

const picksOf = (groups: readonly MenuGroup[]): Pick[] =>
  groups.flatMap(({ label = '', items }, index): Pick[] => [
    ...(items.length > 0 && (label || index > 0) ? [{ label, kind: vscode.QuickPickItemKind.Separator }] : []),
    ...items.map((item) => ({
      label: item.icon ? `$(${item.icon}) ${item.label}` : item.label,
      description: [...(item.badges ?? []).map((badge) => badge.text), item.detail].filter(Boolean).join('  '),
      buttons: item.buttons?.map(({ icon, label }) => ({ iconPath: new vscode.ThemeIcon(icon), tooltip: label })),
      item,
    })),
  ]);

async function chooseInQuickPick(groups: readonly MenuGroup[], title: string, placeholder?: string): Promise<MenuItem | undefined> {
  const pick = vscode.window.createQuickPick<Pick>();
  Object.assign(pick, { title, placeholder, matchOnDescription: true, items: picksOf(groups) });
  pick.onDidTriggerItemButton(async ({ item, button }) => {
    const groups = await item.item?.buttons?.[item.buttons!.indexOf(button)]?.run();
    if (groups) {
      pick.items = picksOf(groups);
    }
  });
  const item = await new Promise<MenuItem | undefined>((resolve) => {
    pick.onDidAccept(() => {
      resolve(pick.selectedItems[0]?.item);
      pick.hide();
    });
    pick.onDidHide(() => resolve(undefined));
    pick.show();
  });
  pick.dispose();
  return item?.submenu ? chooseInQuickPick(item.submenu(), item.label) : item;
}
