import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { superTypes } from './superLogic';

const TYPES = new Set([vscode.SymbolKind.Class, vscode.SymbolKind.Interface]);

interface Target {
  type: string;
  uri: vscode.Uri;
  range: vscode.Range;
}

/** IntelliJ's Go to Super Method (Ctrl+U) for TypeScript and JavaScript: the server has no such request. */
export async function gotoSuperMethod(): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return;
  }
  const { document, selection } = editor;
  const type = enclosingType(await symbolsOf(document.uri), selection.active);
  const member = type?.children.find((c) => c.range.contains(selection.active));
  const targets = type ? await inSuperTypes(document, type, member?.name, new Set()) : [];
  if (targets.length === 0) {
    vscode.window.setStatusBarMessage(member ? t('No super method found') : t('No super class found'), 4000);
    return;
  }
  const picked =
    targets.length === 1
      ? targets[0]
      : (await vscode.window.showQuickPick(
          targets.map((target) => ({ label: target.type, description: vscode.workspace.asRelativePath(target.uri), target })),
          { placeHolder: t('Choose Super Class or Interface') },
        ))?.target;
  if (picked) {
    await vscode.window.showTextDocument(picked.uri, { selection: new vscode.Range(picked.range.start, picked.range.start) });
  }
}

/** The member in the closest super types that declare it; without a member, the super types themselves. */
async function inSuperTypes(document: vscode.TextDocument, type: vscode.DocumentSymbol, member: string | undefined, seen: Set<string>): Promise<Target[]> {
  const found = await Promise.all(
    superTypes(document.getText(), type.selectionRange.start.line).map(async ({ line, character }): Promise<Target[]> => {
      const definitions = (await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', document.uri, new vscode.Position(line, character))) ?? [];
      const all = await Promise.all(
        definitions.map(async (definition): Promise<Target[]> => {
          const [uri, range] = 'targetUri' in definition ? [definition.targetUri, definition.targetSelectionRange ?? definition.targetRange] : [definition.uri, definition.range];
          const key = `${uri.toString()}#${range.start.line}`;
          const parent = seen.has(key) ? undefined : enclosingType(await symbolsOf(uri), range.start);
          seen.add(key);
          if (!parent) {
            return [];
          }
          const target = member === undefined ? parent : parent.children.find((c) => c.name === member);
          return target ? [{ type: parent.name, uri, range: target.selectionRange }] : inSuperTypes(await vscode.workspace.openTextDocument(uri), parent, member, seen);
        }),
      );
      return all.flat();
    }),
  );
  return found.flat();
}

async function symbolsOf(uri: vscode.Uri): Promise<vscode.DocumentSymbol[]> {
  return (await vscode.commands.executeCommand<vscode.DocumentSymbol[] | undefined>('vscode.executeDocumentSymbolProvider', uri)) ?? [];
}

/** The innermost class or interface around a position. */
function enclosingType(symbols: readonly vscode.DocumentSymbol[], position: vscode.Position): vscode.DocumentSymbol | undefined {
  for (const symbol of symbols) {
    if (symbol.range?.contains(position)) {
      return enclosingType(symbol.children, position) ?? (TYPES.has(symbol.kind) ? symbol : undefined);
    }
  }
  return undefined;
}
