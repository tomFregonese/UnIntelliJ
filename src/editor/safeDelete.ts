import * as path from 'node:path';
import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { angularClasses, memberUsages } from '../navigation/angularLogic';
import { contains, deletedLines } from './safeDeleteLogic';

interface Declaration {
  symbol: vscode.DocumentSymbol;
  /** The other declarations next to it. */
  others: vscode.DocumentSymbol[];
  /** Alone at the top of the file. */
  onlyOne: boolean;
}

/** IntelliJ's Safe Delete: removes the declaration at the caret after looking for its usages. */
export function registerSafeDelete(): vscode.Disposable {
  return vscode.commands.registerCommand('unintellij.safeDelete', async () => {
    const editor = vscode.window.activeTextEditor;
    if (editor) {
      await safeDelete(editor.document, editor.selection.active);
    }
  });
}

async function safeDelete(from: vscode.TextDocument, caret: vscode.Position): Promise<void> {
  const place = await declarationPlace(from, caret);
  const document = place && (await vscode.workspace.openTextDocument(place.uri));
  const declaration = document && findDeclaration(await symbolsOf(document.uri), place.range.start);
  if (!declaration || !vscode.workspace.getWorkspaceFolder(document.uri)) {
    void vscode.window.showInformationMessage(t('Put the caret on the name of a class, method, function or variable of the project.'));
    return;
  }
  const { symbol } = declaration;
  const { version } = document;
  const references = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: t('Searching for usages of {0}…', symbol.name) }, () =>
    vscode.commands.executeCommand<vscode.Location[]>('vscode.executeReferenceProvider', document.uri, symbol.selectionRange.start),
  );
  const here = document.uri.toString();
  // The declaration is always among the answers: without it, the language server was not ready.
  if (!references?.some((r) => r.uri.toString() === here && r.range.intersection(symbol.selectionRange))) {
    void vscode.window.showWarningMessage(t('Usages of {0} cannot be searched yet: the language server is not ready. Nothing was deleted.', symbol.name));
    return;
  }
  const usages = references.filter((r) => r.uri.toString() !== here || !symbol.range.contains(r.range));
  const inTemplate = await templateUsages(document, symbol, usages);
  const wholeFile = declaration.onlyOne && document.languageId === 'java' && path.parse(document.uri.fsPath).name === symbol.name;
  const lines = wholeFile ? undefined : deletedLines(document.getText().split(/\r?\n/), symbol.range, declaration.others.map((o) => o.range));
  if (!wholeFile && !lines) {
    void vscode.window.showWarningMessage(t('{0} shares its lines with other code: delete it by hand.', symbol.name));
    return;
  }
  const count = usages.length + inTemplate;
  const remove = count > 0 ? t('Delete Anyway') : t('Delete');
  const view = t('View Usages');
  const details = [
    count === 0 ? t('No usages were found.') : count === 1 ? t('1 usage was found.') : t('{0} usages were found.', count),
    ...(inTemplate > 0 ? [t('{0} of them in the Angular template.', inTemplate)] : []),
    ...(/@Override\b|\boverride\s/.test(document.getText(new vscode.Range(symbol.range.start, symbol.selectionRange.start))) ? [t('It overrides another method, through which it can be called.')] : []),
    ...(wholeFile ? [t('The file {0} is moved to the trash.', path.basename(document.uri.fsPath))] : []),
  ];
  const answer = await vscode.window.showWarningMessage(t('Delete {0}?', symbol.name), { modal: true, detail: details.join('\n') }, ...(usages.length > 0 ? [view, remove] : [remove]));
  if (answer === view) {
    await vscode.window.showTextDocument(document, { selection: new vscode.Range(symbol.selectionRange.start, symbol.selectionRange.start) });
    await vscode.commands.executeCommand('unintellij.showUsages');
  }
  if (answer !== remove || document.version !== version) {
    return;
  }
  const edit = new vscode.WorkspaceEdit();
  if (lines) {
    const end = lines.last + 1 < document.lineCount ? new vscode.Position(lines.last + 1, 0) : document.lineAt(lines.last).range.end;
    edit.delete(document.uri, new vscode.Range(new vscode.Position(lines.first, 0), end));
  } else {
    edit.deleteFile(document.uri);
  }
  await vscode.workspace.applyEdit(edit);
}

/** Where the name at the caret is declared: right there, or where a usage leads. */
async function declarationPlace(document: vscode.TextDocument, caret: vscode.Position): Promise<vscode.Location | undefined> {
  if (findDeclaration(await symbolsOf(document.uri), caret)) {
    return new vscode.Location(document.uri, caret);
  }
  const found = await vscode.commands.executeCommand<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', document.uri, caret);
  if (found?.length !== 1) {
    return undefined;
  }
  const [target] = found;
  return 'targetUri' in target ? new vscode.Location(target.targetUri, target.targetSelectionRange ?? target.targetRange) : target;
}

const symbolsOf = async (uri: vscode.Uri): Promise<vscode.DocumentSymbol[]> =>
  ((await vscode.commands.executeCommand<(vscode.DocumentSymbol | vscode.SymbolInformation)[] | undefined>('vscode.executeDocumentSymbolProvider', uri)) ?? []).filter((s) => 'children' in s);

function findDeclaration(top: vscode.DocumentSymbol[], position: vscode.Position): Declaration | undefined {
  // Java gives the package as a symbol too.
  const onlyOne = top.filter((s) => s.kind !== vscode.SymbolKind.Package).length === 1;
  const search = (symbols: vscode.DocumentSymbol[], depth: number): Declaration | undefined => {
    for (const symbol of symbols) {
      const inside = contains(symbol.range, position) ? search(symbol.children, depth + 1) : undefined;
      if (inside) {
        return inside;
      }
      if (contains(symbol.selectionRange, position)) {
        return { symbol, others: symbols.filter((s) => s !== symbol), onlyOne: onlyOne && depth === 0 };
      }
    }
    return undefined;
  };
  return search(top, 0);
}

/** Usages of a component member in its template, which only the Angular extension reports. */
async function templateUsages(document: vscode.TextDocument, symbol: vscode.DocumentSymbol, known: readonly vscode.Location[]): Promise<number> {
  if (document.languageId !== 'typescript') {
    return 0;
  }
  let count = 0;
  const text = document.getText();
  for (const { templateUrl } of angularClasses(text)) {
    const uri = templateUrl && vscode.Uri.file(path.resolve(path.dirname(document.uri.fsPath), templateUrl));
    if (uri && !known.some((k) => k.uri.toString() === uri.toString())) {
      const html = await vscode.workspace.fs.readFile(uri).then(
        (bytes) => new TextDecoder().decode(bytes),
        () => '',
      );
      count += memberUsages(html, symbol.name).length;
    }
  }
  for (const { 0: whole, 1: html, index } of text.matchAll(/\btemplate\s*:\s*`((?:[^`\\]|\\.)*)`/g)) {
    const range = new vscode.Range(document.positionAt(index), document.positionAt(index + whole.length));
    if (!known.some((k) => k.uri.toString() === document.uri.toString() && range.contains(k.range))) {
      count += memberUsages(html, symbol.name).length;
    }
  }
  return count;
}
