import * as vscode from 'vscode';
import { ModalPage, ModalWindows } from '../window/modalWindows';
import type { FromMenuPage, MenuRow, RowGroup, ToMenuPage } from './menuProtocol';

const SIZE = { width: 560, height: 560 };
/** Heights in the page (`media/menu.css`). */
const ROW = 24;
const FIELD = 40;
const PADDING = 13;
/** Enough for a submenu. */
const MIN_HEIGHT = 340;

export interface MenuItem extends Omit<MenuRow, 'hasSubmenu' | 'inert'> {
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
      rows: items.map(({ run, submenu, ...row }) => ({ ...row, hasSubmenu: submenu !== undefined, inert: !run && !submenu })),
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
  const items = itemsOf(menu.groups);
  const foldedKey = `menu.folded.${menu.id}`;
  const folded = () => windows.state.get<string[]>(foldedKey, []);
  let submenu: { row: number; items: MenuItem[] } | undefined;
  let chosen: MenuItem | undefined;

  const receive = (message: FromMenuPage): void => {
    switch (message.type) {
      case 'submenu': {
        const groups = items[message.row]?.submenu?.();
        if (groups) {
          submenu = { row: message.row, items: itemsOf(groups) };
          page.post({ type: 'submenu', row: message.row, groups: rowsOf(groups) });
        }
        break;
      }
      case 'run':
        chosen = message.sub === undefined ? items[message.row] : submenu?.row === message.row ? submenu.items[message.sub] : undefined;
        void page.close();
        break;
      case 'fold':
        if (menu.id) {
          void windows.state.update(foldedKey, [...folded().filter((label) => label !== message.label), ...(message.folded ? [message.label] : [])]);
        }
        break;
    }
  };
  const place = menu.entry ? { ...(await windows.placeOf(menu.entry)), height: contentHeight(menu.groups) } : undefined;
  const page = new ModalPage<ToMenuPage, FromMenuPage>(windows, 'menu', SIZE, receive, place);
  page.post({ type: 'menu', placeholder: menu.placeholder, groups: rowsOf(menu.groups, folded()) });
  if (!(await page.open(menu.title))) {
    return chooseInQuickPick(menu.groups, menu.title, menu.placeholder);
  }
  await page.whenClosed;
  await page.close(); // the editor behind is the active one again
  return chosen;
}

type Pick = vscode.QuickPickItem & { item?: MenuItem };

async function chooseInQuickPick(groups: readonly MenuGroup[], title: string, placeHolder?: string): Promise<MenuItem | undefined> {
  const picks = groups.flatMap(({ label = '', items }, index): Pick[] => [
    ...(items.length > 0 && (label || index > 0) ? [{ label, kind: vscode.QuickPickItemKind.Separator }] : []),
    ...items.map((item) => ({
      label: item.icon ? `$(${item.icon}) ${item.label}` : item.label,
      description: [...(item.badges ?? []).map((badge) => badge.text), item.detail].filter(Boolean).join('  '),
      item,
    })),
  ]);
  const item = (await vscode.window.showQuickPick(picks, { title, placeHolder, matchOnDescription: true }))?.item;
  return item?.submenu ? chooseInQuickPick(item.submenu(), item.label) : item;
}
