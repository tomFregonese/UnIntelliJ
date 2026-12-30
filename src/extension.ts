import { watch } from 'node:fs';
import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { getSetting, onSettingsChanged } from './config/settings';
import { setLanguage, t } from './i18n/i18n';
import { ThemeSync } from './appearance/themeSync';
import { registerDatabase } from './database/database';
import { PdfEditorProvider } from './pdf/pdfEditor';
import { registerEditorCommands } from './editor/commands';
import { registerTodoHighlight } from './editor/todoHighlight';
import { StatusDetails } from './editor/statusDetails';
import { detectIntegrations, formatIntegrations, IntegrationStatus } from './integrations';
import { syncDisabledActions } from './keymap/disabledActions';
import { UserKeybindings } from './keymap/userKeybindings';
import { offerIntelliJDialogs } from './appearance/dialogStyle';
import { IslandsPlus } from './islandsPlus/islandsPlus';
import { ProjectWidget } from './project/projectWidget';
import { SpringProperties } from './spring/springProperties';
import { registerNavigationCommands } from './navigation/commands';
import { PopupBridge } from './navigation/popupBridge';
import { JavaServer } from './settings/javaServer';
import type { ChangePopup } from './vcs/changePopup';
import type { SearchEverywhere, TabId } from './search/searchEverywhere';
import { registerSettingsCommands } from './settings/commands';
import { SetupPrompt } from './settings/setupPrompt';
import { ExtensionPacks, setExtensionsFolder } from './settings/packInstaller';
import { MavenView } from './maven/mavenView';
import { revertPreset } from './settings/preset';
import { applyChanges } from './settings/settingsPanel';
import { ProjectView } from './project/projectView';
import { reopenSideView } from './appearance/sideView';
import { RunWidget } from './run/runWidget';
import { registerLaunchFileActions } from './run/launchFile';
import { TestsView } from './testing/testsView';
import { GutterRunner } from './testing/gutterRunner';
import { registerVcsCommands } from './vcs/commands';
import { ModalWindows } from './window/modalWindows';
import { isRegistered } from './vcs/uninstallLogic';
import type { CommitViewState } from './vcs/commitProtocol';
import type { CommitView } from './vcs/commitView';
import type { GitLogView } from './vcs/gitLogView';
import type { VcsService } from './vcs/vcsService';

export interface UnIntelliJApi {
  integrations(): IntegrationStatus[];
  /** Resolves once pending appearance synchronizations are done (used by tests). */
  appearanceIdle(): Promise<void>;
  /** Search Everywhere results for a tab and query, without UI (used by tests). */
  search(tab: TabId, query: string): Promise<vscode.QuickPickItem[]>;
  /** The Search Everywhere popup (used by tests). */
  searchEverywhere: SearchEverywhere;
  /** Version control service and Commit tool window (used by tests). */
  vcs: { service: VcsService; commitState(): CommitViewState; commitView: CommitView; gitLog: GitLogView; changePopup: ChangePopup; restoreNativeViews(): Promise<void> };
  /** Project tool window (used by tests). */
  project: ProjectView;
  /** Tests tool window (used by tests). */
  tests: TestsView;
  /** Run widget (used by tests). */
  run: RunWidget;
  /** User keybindings written for reassigned shortcuts (used by tests). */
  keymap: { file: string; sync(): Promise<void> };
  /** Settings window operations (used by tests). */
  settings: {
    applyChanges(changes: Record<string, unknown>): Promise<void>;
    revertPreset(): Promise<void>;
  };
}

/** Extension id before the publisher became TomFregonese (≤ 0.5.2). */
const OLD_EXTENSION_ID = 'unintellij.unintellij';

export async function activate(context: vscode.ExtensionContext): Promise<UnIntelliJApi | undefined> {
  // Before anything shows text: every UI string goes through t().
  setLanguage(getSetting('appearance.language'));
  // Both copies would register the same commands: remove the old one and wait for the reload.
  // TODO: remove once nobody runs ≤ 0.5.2 any more.
  if (vscode.extensions.getExtension(OLD_EXTENSION_ID)) {
    await vscode.commands.executeCommand('workbench.extensions.uninstallExtension', OLD_EXTENSION_ID);
    const reload = t('Reload Window');
    if ((await vscode.window.showInformationMessage(t('UnIntelliJ now comes from the publisher TomFregonese: the previous copy was uninstalled. Reload the window to finish.'), reload)) === reload) {
      await vscode.commands.executeCommand('workbench.action.reloadWindow');
    }
    return undefined;
  }
  const log = vscode.window.createOutputChannel('UnIntelliJ', { log: true });
  context.subscriptions.push(log);
  context.subscriptions.push(
    onSettingsChanged(['appearance.language'], async () => {
      setLanguage(getSetting('appearance.language'));
      const reload = t('Reload Window');
      if ((await vscode.window.showInformationMessage(t('UnIntelliJ language changed. Reload the window to apply it everywhere.'), reload)) === reload) {
        await vscode.commands.executeCommand('workbench.action.reloadWindow');
      }
    }),
  );

  const version = (context.extension.packageJSON as { version: string }).version;
  log.info(`UnIntelliJ ${version} activated on VS Code ${vscode.version} (${process.platform})`);

  const logIntegrations = (): void => log.info(`Integrations:\n${formatIntegrations(detectIntegrations())}`);
  logIntegrations();
  context.subscriptions.push(vscode.extensions.onDidChange(logIntegrations));

  // Commands first: a keybinding may be what activated the extension.
  const userKeybindings = new UserKeybindings(context, log);
  void userKeybindings.sync();
  setExtensionsFolder(context.extensionPath);
  const javaServer = new JavaServer(context.workspaceState);
  // Islands+ draws IntelliJ popups VS Code's API cannot (Show Usages); only a local desktop window has it.
  const popupBridge = IslandsPlus.supported() && context.extensionMode !== vscode.ExtensionMode.Test ? new PopupBridge() : undefined;
  if (popupBridge) {
    context.subscriptions.push(popupBridge);
  }
  const windows = new ModalWindows(context, log, popupBridge);
  const navigation = registerNavigationCommands(context, log, javaServer, windows, popupBridge);
  const vcs = registerVcsCommands(context, log, windows);
  let givenBack = false;
  uninstallCleanup = async () => {
    // The extensions folder lists what is installed: an uninstalled UnIntelliJ is no longer in it (an update is).
    const list = await readFile(path.join(path.dirname(context.extensionPath), 'extensions.json'), 'utf8').catch(() => undefined);
    if (!givenBack && list !== undefined && isRegistered(list, context.extension.id) === false) {
      givenBack = true;
      await vcs.restoreNativeViews();
      await uninstallTheme?.();
    }
  };
  // VS Code unlists the extension as soon as it is uninstalled, while the window is still alive and can be changed:
  // give back what was changed then (at shutdown it is too late for the window).
  let pending: NodeJS.Timeout | undefined;
  try {
    const watcher = watch(path.dirname(context.extensionPath), (_event, file) => {
      if (file === 'extensions.json') {
        clearTimeout(pending);
        pending = setTimeout(() => void uninstallCleanup?.().catch((error) => log.warn(`Uninstall cleanup failed: ${String(error)}`)), 1500);
      }
    });
    context.subscriptions.push({ dispose: () => { clearTimeout(pending); watcher.close(); } });
  } catch (error) {
    log.warn(`Cannot watch the extensions folder: ${String(error)}`);
  }
  const tests = new TestsView(context.extensionUri, log);
  const project = new ProjectView(context, vcs.service, log, windows);
  const setup = new SetupPrompt(context, log);
  const packs = new ExtensionPacks();
  const database = registerDatabase(context, windows);
  const maven = new MavenView(context.workspaceState, windows);
  const run = new RunWidget(context.workspaceState, context.extensionUri, database.scripts, windows);
  context.subscriptions.push(
    javaServer,
    windows,
    ...navigation.disposables,
    ...registerEditorCommands(),
    ...registerTodoHighlight(),
    ...registerSettingsCommands(context, log, setup, packs),
    ...vcs.disposables,
    syncDisabledActions(),
    userKeybindings,
    run,
    tests,
    new GutterRunner(log, project, tests),
    registerLaunchFileActions(),
    new StatusDetails(),
    ...database.disposables,
    new PdfEditorProvider(context.extensionUri),
    project,
    new ProjectWidget(windows),
    maven,
    new SpringProperties(log),
  );
  // The Maven view exists only once the pom.xml files are found.
  void reopenSideView(context.workspaceState, { 'unintellij.maven': () => maven.load() }).then(undefined, (error) => log.warn(`Cannot reopen the side bar view: ${String(error)}`));
  const islandsPlus = IslandsPlus.create(context, log);
  context.subscriptions.push(islandsPlus);
  void popupBridge?.address.then((address) => islandsPlus.publishBridge(address));
  // Not awaited: patching may prompt the user and must not delay activation. Extension tests never
  // patch the VS Code installation running them.
  if (context.extensionMode !== vscode.ExtensionMode.Test) {
    islandsPlus.start();
  }

  const themeSync = new ThemeSync(context.globalState, log);
  context.subscriptions.push(themeSync);
  uninstallTheme = () => themeSync.onUninstall();
  await themeSync.initialize();
  // Not awaited: the notification stays until the user answers. Skipped in extension tests.
  if (context.extensionMode !== vscode.ExtensionMode.Test) {
    void setup.onStartup();
    void packs.onStartup();
    javaServer.onStartup();
    void offerIntelliJDialogs(context.globalState);
  }

  return {
    integrations: detectIntegrations,
    appearanceIdle: () => themeSync.idle(),
    search: (tab, query) => navigation.searchEverywhere.search(tab, query),
    searchEverywhere: navigation.searchEverywhere,
    vcs: { service: vcs.service, commitState: () => vcs.commitView.state(), commitView: vcs.commitView, gitLog: vcs.gitLog, changePopup: vcs.changePopup, restoreNativeViews: () => vcs.restoreNativeViews() },
    project,
    tests,
    run,
    keymap: { file: userKeybindings.file, sync: () => userKeybindings.sync() },
    settings: {
      applyChanges,
      revertPreset: () => revertPreset(context.globalState),
    },
  };
}

/** Set on activation: gives back what UnIntelliJ hid in VS Code when it is being uninstalled. */
let uninstallTheme: (() => Promise<void>) | undefined;
let uninstallCleanup: (() => Promise<void>) | undefined;

export async function deactivate(): Promise<void> {
  // Everything else is registered through context.subscriptions.
  await uninstallCleanup?.().catch(() => undefined);
}
