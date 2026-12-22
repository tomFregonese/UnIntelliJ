import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { openLocation } from '../search/searchEverywhere';
import { methodHierarchy, sameMethod, signature } from './methodHierarchyLogic';

const MAX_TYPES = 300;
const METHODS = [vscode.SymbolKind.Method, vscode.SymbolKind.Function, vscode.SymbolKind.Constructor];

interface Method {
  name: string;
  uri: vscode.Uri;
  /** The type declaring it. */
  type: vscode.DocumentSymbol;
}

const symbolsOf = async (uri: vscode.Uri): Promise<vscode.DocumentSymbol[]> =>
  ((await vscode.commands.executeCommand<(vscode.DocumentSymbol | vscode.SymbolInformation)[]>('vscode.executeDocumentSymbolProvider', uri)) ?? []).filter((s): s is vscode.DocumentSymbol => 'children' in s);

const typeName = (name: string): string => name.replace(/<.*/, '');

function findSymbol(symbols: readonly vscode.DocumentSymbol[], matches: (symbol: vscode.DocumentSymbol) => boolean): vscode.DocumentSymbol | undefined {
  for (const symbol of symbols) {
    const found = matches(symbol) ? symbol : findSymbol(symbol.children, matches);
    if (found) {
      return found;
    }
  }
  return undefined;
}

/** The innermost method around the position; only on its name with `onName`. */
function methodAt(symbols: readonly vscode.DocumentSymbol[], uri: vscode.Uri, position: vscode.Position, onName: boolean): Method | undefined {
  for (const type of symbols) {
    if (!type.range.contains(position)) {
      continue;
    }
    const inner = methodAt(type.children, uri, position, onName);
    const method = inner ? undefined : type.children.find((s) => METHODS.includes(s.kind) && (onName ? s.selectionRange : s.range).contains(position));
    return inner ?? (method && { name: method.name, uri, type });
  }
  return undefined;
}

/** The method named under the caret (at its declaration or a call), else the one around the caret. */
async function methodAtCaret(document: vscode.TextDocument, position: vscode.Position): Promise<Method | undefined> {
  const found = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', document.uri, position);
  for (const definition of found ?? []) {
    const [uri, range] = 'targetUri' in definition ? [definition.targetUri, definition.targetSelectionRange ?? definition.targetRange] : [definition.uri, definition.range];
    const method = methodAt(await symbolsOf(uri), uri, range.start, true);
    if (method) {
      return method;
    }
  }
  return methodAt(await symbolsOf(document.uri), document.uri, position, false);
}

/** IntelliJ's Method Hierarchy (Ctrl+Shift+H): the supertypes and subtypes of a method's class, and which of them define it. */
export async function showMethodHierarchy(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return;
  }
  const method = await methodAtCaret(editor.document, editor.selection.active);
  if (!method) {
    void vscode.window.showInformationMessage(t('Place the caret on a method to see its hierarchy.'));
    return;
  }
  const { name } = signature(method.name);
  const [start] = (await vscode.commands.executeCommand<vscode.TypeHierarchyItem[]>('vscode.prepareTypeHierarchy', method.uri, method.type.selectionRange.start)) ?? [];
  if (!start) {
    void vscode.window.showInformationMessage(t('The language support of this file does not give type hierarchies.'));
    return;
  }

  const key = (type: vscode.TypeHierarchyItem): string => `${type.uri.toString()}#${type.selectionRange.start.line}:${type.selectionRange.start.character}`;
  // Where each type defines the method.
  const definitions = new Map<string, vscode.Position>();
  const related = async (command: string, type: vscode.TypeHierarchyItem) => (await vscode.commands.executeCommand<vscode.TypeHierarchyItem[]>(command, type)) ?? [];
  const locate = async (type: vscode.TypeHierarchyItem): Promise<boolean> => {
    const symbols = await symbolsOf(type.uri);
    // The Java extension places library types at the start of their file: then found by name.
    const symbol = findSymbol(symbols, (s) => s.selectionRange.contains(type.selectionRange.start)) ?? findSymbol(symbols, (s) => typeName(s.name) === typeName(type.name));
    const defined = symbol?.children.find((s) => METHODS.includes(s.kind) && sameMethod(s.name, method.name));
    if (defined) {
      definitions.set(key(type), defined.selectionRange.start);
    }
    return defined !== undefined;
  };
  const rows = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: t('Searching for the hierarchy of {0}…', name) }, async () => {
    await locate(start);
    return methodHierarchy(
      start,
      {
        key,
        name: (type) => type.name,
        // Every class would be listed under Object.
        supertypes: async (type) => (await related('vscode.provideSupertypes', type)).filter((s) => !(s.name === 'Object' && s.detail === 'java.lang')),
        subtypes: (type) => related('vscode.provideSubtypes', type),
        defines: locate,
        inProject: (type) => vscode.workspace.getWorkspaceFolder(type.uri) !== undefined,
      },
      MAX_TYPES,
    );
  });

  type Item = vscode.QuickPickItem & { type: vscode.TypeHierarchyItem };
  const quickPick = vscode.window.createQuickPick<Item>();
  (quickPick as unknown as { sortByLabel: boolean }).sortByLabel = false;
  quickPick.title = t('Hierarchy of {0}', name);
  quickPick.placeholder = t('Type to filter · Enter opens');
  quickPick.matchOnDescription = true;
  quickPick.items = rows.map(({ type, depth, defined }) => ({
    label: `${'\u2003'.repeat(depth)}$(${defined ? 'symbol-method' : 'dash'}) ${type.name}`,
    description: [type.detail, defined ? '' : t('inherited')].filter(Boolean).join(' · '),
    type,
  }));
  quickPick.activeItems = quickPick.items.filter(({ type }) => key(type) === key(start)).slice(0, 1);
  quickPick.onDidAccept(() => {
    const type = quickPick.activeItems[0]?.type;
    if (type) {
      quickPick.hide();
      void openLocation(type.uri, false, definitions.get(key(type)) ?? type.selectionRange.start);
    }
  });
  quickPick.onDidHide(() => quickPick.dispose());
  quickPick.show();
}
