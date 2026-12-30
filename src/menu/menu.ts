import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { ModalPage, ModalWindows } from '../window/modalWindows';
import type { FromMenuPage, MenuRow, RowButton, RowGroup, ToMenuPage } from './menuProtocol';

const SIZE = { width: 560, height: 560 };
/** Heights in the page (`media/menu.css`). */
const ROW = 24;
const FIELD = 40;
const PADDING = 13;
/** Enough for a submenu. */
const MIN_HEIGHT = 340;

/** What a choice does: one of the two. */
interface Action {
  /** Once the menu is closed: the caller runs it. */
  run?: () => unknown;
  /** The menu stays open, with the groups given back. */
  update?: () => Promise<MenuGroup[]>;
}

export interface MenuButton extends RowButton, Action {}

export interface MenuItem extends Omit<MenuRow, 'hasSubmenu' | 'hasMore' | 'keys' | 'inert' | 'buttons'>, Action {
  /** Not in a submenu. */
  buttons?: MenuButton[];
  submenu?: () => MenuGroup[];
  /** In a submenu: the key that chooses it from the row (`KeyboardEvent.key`). */
  key?: string;
}

export interface MenuGroup extends Omit<RowGroup, 'rows' | 'folded'> {
  items: MenuItem[];
  /** Until the user unfolds it. */
  foldedAtFirst?: boolean;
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

/** `toggled`: the titles of the groups that the user folded, or unfolded when they are folded at first. */
const isFolded = ({ label, foldedAtFirst = false }: MenuGroup, toggled: readonly string[]): boolean => label !== undefined && toggled.includes(label) !== foldedAtFirst;

function rowOf({ run, update, submenu, key: _, buttons, ...row }: MenuItem): MenuRow {
  const acts = run !== undefined || update !== undefined;
  const hasMore = acts && submenu !== undefined;
  return {
    ...row,
    buttons: buttons?.map(({ icon, label, key }) => ({ icon, label, key })),
    hasSubmenu: submenu !== undefined && !acts,
    hasMore,
    keys: hasMore ? itemsOf(submenu()).flatMap(({ key }) => key ?? []) : undefined,
    inert: !acts && !submenu,
  };
}

const rowsOf = (groups: readonly MenuGroup[], toggled: readonly string[] = []): RowGroup[] =>
  groups
    .filter((group) => group.items.length > 0)
    .map((group) => ({ label: group.label, fixed: group.fixed, count: group.count, folded: isFolded(group, toggled), rows: group.items.map(rowOf) }));

/** Of what shows when it opens. */
function contentHeight(groups: readonly MenuGroup[], toggled: readonly string[]): number {
  const shown = groups.filter((group) => group.items.length > 0);
  const open = shown.filter((group) => !isFolded(group, toggled));
  const rows = itemsOf(open).length + shown.filter((group) => group.label).length;
  const sections = open.flatMap(({ items }) => items.filter(({ section }, i) => i > 0 && section !== items[i - 1].section)).length;
  return Math.max(MIN_HEIGHT, FIELD + rows * ROW + (shown.length + sections) * PADDING);
}

/**
 * A popup menu like IntelliJ's: a field that searches, groups to fold, submenus. Resolves to the item chosen, once the
 * menu is closed: the caller runs it. A Quick Pick takes its place where VS Code cannot open our pages.
 */
export async function chooseInMenu(windows: ModalWindows, menu: Menu): Promise<MenuItem | undefined> {
  let { groups } = menu;
  let items = itemsOf(groups);
  const foldedKey = `menu.folded.${menu.id}`;
  const toggled = () => windows.state.get<string[]>(foldedKey, []);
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
        choose(message.sub === undefined ? items[message.row] : submenu?.row === message.row ? submenu.items[message.sub] : undefined);
        break;
      case 'button':
        choose(items[message.row]?.buttons?.[message.button]);
        break;
      case 'key':
        choose(itemsOf(items[message.row]?.submenu?.() ?? []).find(({ key }) => key === message.key));
        break;
      case 'fold':
        if (menu.id) {
          const atFirst = groups.find(({ label }) => label === message.label)?.foldedAtFirst ?? false;
          void windows.state.update(foldedKey, [...toggled().filter((label) => label !== message.label), ...(message.folded !== atFirst ? [message.label] : [])]);
        }
        break;
    }
  };
  const choose = (choice: MenuItem | MenuButton | undefined): void => {
    if (choice?.update) {
      void refresh(choice.update);
    } else {
      chosen = choice && { label: choice.label, run: choice.run };
      void page.close();
    }
  };
  // The page waits for the answer: its rows are always those of `items`.
  const refresh = async (update: () => Promise<MenuGroup[]>): Promise<void> => {
    try {
      groups = await update();
    } finally {
      items = itemsOf(groups);
      page.post({ type: 'update', groups: rowsOf(groups, toggled()) });
    }
  };
  const place = menu.entry ? { ...(await windows.placeOf(menu.entry)), height: contentHeight(groups, toggled()) } : undefined;
  const page = new ModalPage<ToMenuPage, FromMenuPage>(windows, 'menu', SIZE, receive, place);
  page.post({ type: 'menu', placeholder: menu.placeholder, groups: rowsOf(groups, toggled()) });
  if (!(await page.open(menu.title))) {
    return chooseInQuickPick(groups, menu.title, menu.placeholder);
  }
  await page.whenClosed;
  await page.close(); // the editor behind is the active one again
  return chosen;
}

type PickButton = vscode.QuickInputButton & { button?: MenuButton };
type Pick = vscode.QuickPickItem & { item?: MenuItem; buttons?: PickButton[] };

const picksOf = (groups: readonly MenuGroup[]): Pick[] =>
  groups.flatMap(({ label = '', items }, index): Pick[] => [
    ...(items.length > 0 && (label || index > 0) ? [{ label, kind: vscode.QuickPickItemKind.Separator }] : []),
    ...items
      .filter((item) => !item.repeated)
      .flatMap((item, i, all): Pick[] => [
        ...(i > 0 && item.section !== all[i - 1].section ? [{ label: '', kind: vscode.QuickPickItemKind.Separator }] : []),
        {
          label: item.icon ? `$(${item.icon}) ${item.label}` : item.label,
          description: [...(item.badges ?? []).map((badge) => badge.text), item.detail ?? item.foundDetail].filter(Boolean).join('  '),
          buttons: [
            ...(item.buttons ?? []).map((button): PickButton => ({ iconPath: new vscode.ThemeIcon(button.icon), tooltip: button.label, button })),
            ...(item.run && item.submenu ? [{ iconPath: new vscode.ThemeIcon('kebab-vertical'), tooltip: t('More Actions') }] : []),
          ],
          item,
        },
      ]),
  ]);

async function chooseInQuickPick(groups: readonly MenuGroup[], title: string, placeholder?: string): Promise<MenuItem | undefined> {
  const pick = vscode.window.createQuickPick<Pick>();
  Object.assign(pick, { title, placeholder, matchOnDescription: true });
  const fill = (groups: readonly MenuGroup[]): void => {
    pick.items = picksOf(groups);
    const start = pick.items.find(({ item }) => item?.selected);
    if (start) {
      pick.activeItems = [start];
    }
  };
  fill(groups);
  type Choice = { item?: MenuItem | MenuButton; submenu?: MenuItem };
  const { item, submenu } = await new Promise<Choice>((resolve) => {
    const done = (choice: Choice): void => {
      resolve(choice);
      pick.hide();
    };
    pick.onDidTriggerItemButton(async ({ item: { item }, button }) => {
      const pressed = (button as PickButton).button;
      if (pressed?.update) {
        fill(await pressed.update());
      } else {
        done(pressed ? { item: pressed } : { submenu: item });
      }
    });
    pick.onDidAccept(() => {
      const item = pick.selectedItems[0]?.item;
      done(item?.submenu && !item.run ? { submenu: item } : { item });
    });
    pick.onDidHide(() => resolve({}));
    pick.show();
  });
  pick.dispose();
  if (submenu) {
    return chooseInQuickPick(submenu.submenu!(), submenu.label);
  }
  return item?.update ? chooseInQuickPick(await item.update(), title, placeholder) : item && { label: item.label, run: item.run };
}
