import * as vscode from 'vscode';
import { jumpToNavigationBar } from './navigationBar';
import { selectIn } from './selectIn';
import { t } from '../i18n/i18n';
import { ProjectIndex } from '../indexing/projectIndex';
import { ChosenResults } from '../search/chosen';
import { registerRelatedSymbol } from './related';
import { FileIndex } from '../search/fileIndex';
import { NavigationHistory } from '../search/history';
import { RecentPopups, showFileStructure } from '../search/popups';
import { SearchEverywhere, TabId } from '../search/searchEverywhere';
import { JavaServer } from '../settings/javaServer';
import { AngularNavigation } from './angular';
import { PopupBridge } from './popupBridge';
import { Usages } from './usages';

export interface Navigation {
  searchEverywhere: SearchEverywhere;
  history: NavigationHistory;
  disposables: vscode.Disposable[];
}

/** Search Everywhere, Go to Class/File/Symbol, Find Action, Recent Files/Locations, File Structure. */
export function registerNavigationCommands(context: vscode.ExtensionContext, log: vscode.LogOutputChannel, javaServer: JavaServer, bridge?: PopupBridge): Navigation {
  const projectIndex = new ProjectIndex(context.extensionUri, context.storageUri, log);
  if (context.storageUri) {
    // The file list saved by 0.7.2 and 0.7.3, replaced by the project index.
    void vscode.workspace.fs.delete(vscode.Uri.joinPath(context.storageUri, 'file-index.json')).then(undefined, () => undefined);
  }
  const fileIndex = new FileIndex();
  const history = new NavigationHistory(context.workspaceState);
  const chosen = new ChosenResults(context.workspaceState);
  const searchEverywhere = new SearchEverywhere(context.extensionUri, fileIndex, history, log, () => javaServer.searchHint(), chosen, projectIndex);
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
      registerRelatedSymbol(context.extensionUri),
      vscode.commands.registerCommand('unintellij.searchEverywhere', open('all')),
      vscode.commands.registerCommand('unintellij.gotoClass', open('classes')),
      vscode.commands.registerCommand('unintellij.gotoFile', open('files')),
      vscode.commands.registerCommand('unintellij.gotoSymbol', open('symbols')),
      vscode.commands.registerCommand('unintellij.findAction', open('actions')),
      vscode.commands.registerCommand('unintellij.searchEverywhere.text', open('text')),
      vscode.commands.registerCommand('unintellij.searchEverywhere.nextTab', () => searchEverywhere.cycleTab(1)),
      vscode.commands.registerCommand('unintellij.searchEverywhere.previousTab', () => searchEverywhere.cycleTab(-1)),
      vscode.commands.registerCommand('unintellij.recentFiles', () => recent.showRecentFiles()),
      vscode.commands.registerCommand('unintellij.selectIn', selectIn),
      vscode.commands.registerCommand('unintellij.jumpToNavigationBar', () => jumpToNavigationBar(context.extensionUri)),
      vscode.commands.registerCommand('unintellij.recentLocations', () => recent.showRecentLocations()),
      vscode.commands.registerCommand('unintellij.fileStructure', () => showFileStructure(context.extensionUri)),
      vscode.commands.registerCommand('unintellij.invalidateCaches', () => invalidateCaches(projectIndex)),
      ...new Usages(context.extensionUri, bridge).register(),
      new AngularNavigation(),
    ],
  };
}

/** IntelliJ's File › Invalidate Caches…: the project index is deleted and built again. */
async function invalidateCaches(projectIndex: ProjectIndex): Promise<void> {
  const rebuild = t('Invalidate and Rebuild');
  const answer = await vscode.window.showWarningMessage(
    t('Invalidate Caches'),
    { modal: true, detail: t('The project index (files, classes and symbols for Search Everywhere) is deleted and built again from the files on disk.') },
    rebuild,
  );
  if (answer === rebuild) {
    await projectIndex.invalidate();
  }
}
