import * as vscode from 'vscode';
import { confirm } from '../dialog/confirm';
import { t } from '../i18n/i18n';
import { ProjectIndex } from '../indexing/projectIndex';
import { ChosenResults } from '../search/chosen';
import { FileIndex } from '../search/fileIndex';
import { NavigationHistory } from '../search/history';
import { RecentPopups, showFileStructure } from '../search/popups';
import { SearchEverywhere, TabId } from '../search/searchEverywhere';
import { SearchWindows } from '../search/searchWindow';
import { JavaServer } from '../settings/javaServer';
import { AngularNavigation } from './angular';
import { EarlyTyping } from '../window/earlyTyping';
import { ModalWindows } from '../window/modalWindows';
import { PopupBridge } from './popupBridge';
import { Usages } from './usages';

export interface Navigation {
  searchEverywhere: SearchEverywhere;
  history: NavigationHistory;
  disposables: vscode.Disposable[];
}

/** Search Everywhere, Go to Class/File/Symbol, Find Action, Recent Files/Locations, File Structure. */
export function registerNavigationCommands(context: vscode.ExtensionContext, log: vscode.LogOutputChannel, javaServer: JavaServer, windows: ModalWindows, bridge?: PopupBridge): Navigation {
  const projectIndex = new ProjectIndex(context.extensionUri, context.storageUri, log);
  if (context.storageUri) {
    // The file list saved by 0.7.2 and 0.7.3, replaced by the project index.
    void vscode.workspace.fs.delete(vscode.Uri.joinPath(context.storageUri, 'file-index.json')).then(undefined, () => undefined);
  }
  const fileIndex = new FileIndex();
  const history = new NavigationHistory(context.workspaceState);
  const chosen = new ChosenResults(context.workspaceState);
  const searchEverywhere = new SearchEverywhere(context.extensionUri, fileIndex, history, log, () => javaServer.searchHint(), chosen, projectIndex, new SearchWindows(windows));
  const recent = new RecentPopups(context.extensionUri, history);
  const open = (tab: TabId) => () => searchEverywhere.show(tab);
  return {
    searchEverywhere,
    history,
    disposables: [
      projectIndex,
      fileIndex,
      history,
      chosen,
      searchEverywhere,
      vscode.commands.registerCommand('unintellij.searchEverywhere', open('all')),
      vscode.commands.registerCommand('unintellij.gotoClass', open('classes')),
      vscode.commands.registerCommand('unintellij.gotoFile', open('files')),
      vscode.commands.registerCommand('unintellij.gotoSymbol', open('symbols')),
      vscode.commands.registerCommand('unintellij.findAction', open('actions')),
      vscode.commands.registerCommand('unintellij.searchEverywhere.text', open('text')),
      vscode.commands.registerCommand('unintellij.searchEverywhere.type', (letter: string) => EarlyTyping.type(letter)),
      vscode.commands.registerCommand('unintellij.searchEverywhere.nextTab', () => searchEverywhere.cycleTab(1)),
      vscode.commands.registerCommand('unintellij.searchEverywhere.previousTab', () => searchEverywhere.cycleTab(-1)),
      vscode.commands.registerCommand('unintellij.recentFiles', () => recent.showRecentFiles()),
      vscode.commands.registerCommand('unintellij.recentLocations', () => recent.showRecentLocations()),
      vscode.commands.registerCommand('unintellij.fileStructure', () => showFileStructure(context.extensionUri)),
      vscode.commands.registerCommand('unintellij.invalidateCaches', () => invalidateCaches(windows, projectIndex)),
      ...new Usages(context.extensionUri, windows, bridge).register(),
      new AngularNavigation(),
    ],
  };
}

/** IntelliJ's File › Invalidate Caches…: the project index is deleted and built again. */
async function invalidateCaches(windows: ModalWindows, projectIndex: ProjectIndex): Promise<void> {
  const confirmed = await confirm(windows, {
    title: t('Invalidate Caches'),
    question: t('Invalidate the caches?'),
    detail: t('The project index (files, classes and symbols for Search Everywhere) is deleted and built again from the files on disk.'),
    button: t('Invalidate and Rebuild'),
  });
  if (confirmed) {
    await projectIndex.invalidate();
  }
}
