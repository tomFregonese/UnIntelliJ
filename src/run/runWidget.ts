import * as vscode from 'vscode';
import * as path from 'node:path';
import { targetName } from '../database/dataSourceLogic';
import type { SqlScripts } from '../database/sqlScript';
import { confirm } from '../dialog/confirm';
import { chooseInMenu, MenuButton, MenuGroup, MenuItem } from '../menu/menu';
import { shortcutFor } from '../search/actions';
import { packageScripts } from '../testing/discovery';
import type { ModalWindows } from '../window/modalWindows';
import { collectRunConfigurations, configurationIcon, configurationImage, RunConfiguration, startConfiguration } from './configurations';
import { EditConfigurationsPanel, openLaunchJson, SavedConfigurations } from './editConfigurations';
import { arrangeMenu, HISTORY_KEY, MAVEN_RUNS_KEY, MavenRunData, PINNED_KEY, rememberStart, togglePin } from './runConfigLogic';
import { t } from '../i18n/i18n';

const SELECTED_KEY = 'run.selectedConfiguration';
/** Where the menu opens. */
const SELECTOR_ENTRY = 'unintellij.run.selector';

/** What a click on a configuration does. */
type Then = 'select' | 'run' | 'debug';

/** In the order of the menu. */
const KINDS: readonly RunConfiguration['kind'][] = ['maven', 'npm', 'sql', 'eclipse', 'launch'];

/** There is nothing to debug in a script. */
const canDebug = (configuration: RunConfiguration): boolean => configuration.kind !== 'sql';

/** Kept by the extension: the others are in files of the project. */
const isOwned = (configuration: RunConfiguration): boolean => configuration.kind === 'maven' || configuration.kind === 'sql' || (configuration.kind === 'npm' && !!configuration.saved);

interface Run {
  terminate(): unknown;
  debug: boolean;
  /** The task or the debug session. */
  source?: unknown;
}

/**
 * IntelliJ's Run widget: selected run configuration with Run, Debug and Stop. Shown in the status
 * bar (the title bar is not extensible without Islands+).
 */
export class RunWidget implements vscode.Disposable {
  private readonly selector: vscode.StatusBarItem;
  private readonly runButton: vscode.StatusBarItem;
  private readonly debugButton: vscode.StatusBarItem;
  private readonly stopButton: vscode.StatusBarItem;
  /** By id of their configuration. */
  private readonly running = new Map<string, Run>();
  /** Id of the configuration last started under each name: a debug session only has the name. */
  private readonly started = new Map<string, string>();
  private readonly disposables: vscode.Disposable[] = [];
  private selected: RunConfiguration | undefined;

  private readonly saved: SavedConfigurations;
  private readonly editor: EditConfigurationsPanel;

  constructor(
    private readonly state: vscode.Memento,
    extensionUri: vscode.Uri,
    private readonly scripts: SqlScripts,
    private readonly windows: ModalWindows,
  ) {
    this.saved = new SavedConfigurations(state);
    this.editor = new EditConfigurationsPanel(extensionUri, this.saved, scripts);
    const item = (id: string, priority: number) => vscode.window.createStatusBarItem(`unintellij.run.${id}`, vscode.StatusBarAlignment.Left, priority);
    this.selector = item('selector', 103);
    this.runButton = item('run', 102);
    this.debugButton = item('debug', 101);
    this.stopButton = item('stop', 100);
    this.selector.name = t('Run Configuration');
    this.selector.command = 'unintellij.run.selectConfiguration';
    this.runButton.name = t('Run');
    this.runButton.command = 'unintellij.run';
    this.runButton.text = '$(play)';
    this.debugButton.name = t('Debug');
    this.debugButton.command = 'unintellij.debug';
    this.debugButton.text = '$(debug-alt)';
    this.stopButton.name = t('Stop');
    this.stopButton.command = 'unintellij.stop';
    this.stopButton.text = '$(debug-stop)';
    this.stopButton.color = new vscode.ThemeColor('errorForeground');

    this.disposables.push(
      this.selector,
      this.runButton,
      this.debugButton,
      this.stopButton,
      this.saved,
      this.editor,
      this.saved.onDidChange(() => void this.restoreSelection()),
      vscode.commands.registerCommand('unintellij.run.refreshConfigurations', () => this.restoreSelection()),
      vscode.commands.registerCommand('unintellij.run.selectConfiguration', () => this.pick('select')),
      vscode.commands.registerCommand('unintellij.run.editConfigurations', () => this.editor.show(this.selected?.id)),
      // The Rerun button of a script's results.
      vscode.commands.registerCommand('unintellij.run.rerun', async (id: string) => {
        const configuration = (await this.configurations()).find((c) => c.id === id);
        if (configuration) {
          await this.startConfiguration(configuration, false);
        }
      }),
      vscode.commands.registerCommand('unintellij.run', () => this.start(false)),
      vscode.commands.registerCommand('unintellij.debug', () => this.start(true)),
      vscode.commands.registerCommand('unintellij.runAnything', () => this.pick('run')),
      vscode.commands.registerCommand('unintellij.debugAnything', () => this.pick('debug')),
      vscode.commands.registerCommand('unintellij.stop', () => this.stop()),
      vscode.commands.registerCommand('unintellij.runConfiguration', (configuration: RunConfiguration, debug = false) => this.startConfiguration(configuration, debug)),
      vscode.tasks.onDidEndTask((e) => {
        this.ended(e.execution);
      }),
      vscode.debug.onDidStartDebugSession((session) => {
        const id = session.parentSession ? undefined : this.started.get(session.name);
        if (id) {
          this.running.set(id, { terminate: () => vscode.debug.stopDebugging(session), debug: !session.configuration.noDebug, source: session });
          this.remember(id);
        }
        this.render();
      }),
      vscode.debug.onDidTerminateDebugSession((session) => this.ended(session)),
      // Only then is a session that ended no longer the active one.
      vscode.debug.onDidChangeActiveDebugSession(() => this.render()),
    );
    void this.restoreSelection();
  }

  private ended(source: unknown): void {
    for (const [id, run] of this.running) {
      if (run.source === source) {
        this.running.delete(id);
      }
    }
    this.render();
  }

  private get pinned(): string[] {
    return this.state.get<string[]>(PINNED_KEY, []);
  }

  private get history(): string[] {
    return this.state.get<string[]>(HISTORY_KEY, []);
  }

  private remember(id: string): void {
    void this.state.update(HISTORY_KEY, rememberStart(this.history, id, this.pinned.length));
  }

  private configurations(): Promise<RunConfiguration[]> {
    return collectRunConfigurations(this.saved.all, this.state.get<MavenRunData[]>(MAVEN_RUNS_KEY, []));
  }

  private async restoreSelection(): Promise<void> {
    const id = this.state.get<string>(SELECTED_KEY);
    const configurations = await this.configurations();
    this.selected = configurations.find((c) => c.id === id) ?? configurations.find((c) => c.kind === 'npm' && c.script === 'start') ?? configurations[0];
    this.render();
  }

  private render(): void {
    if (!this.selected) {
      this.selector.text = t('$(play) Add Configuration…');
      this.selector.tooltip = t('No run configuration: add npm scripts or a launch.json configuration');
      this.selector.show();
      this.runButton.hide();
      this.debugButton.hide();
      this.stopButton.hide();
      return;
    }
    this.selector.text = t('$({0}) {1} $(chevron-down)', configurationIcon(this.selected).id, this.selected.name);
    this.selector.tooltip = t('Select Run/Debug Configuration');
    this.runButton.tooltip = t('Run \'{0}\'{1}', this.selected.name, hint(shortcutFor('unintellij.run')));
    this.debugButton.tooltip = t('Debug \'{0}\'{1}', this.selected.name, hint(shortcutFor('unintellij.debug')));
    this.stopButton.tooltip = t('Stop{0}', hint(shortcutFor('unintellij.stop')));
    this.selector.show();
    this.runButton.show();
    if (canDebug(this.selected)) {
      this.debugButton.show();
    } else {
      this.debugButton.hide();
    }
    if (this.running.size > 0 || vscode.debug.activeDebugSession) {
      this.stopButton.show();
    } else {
      this.stopButton.hide();
    }
  }

  /** IntelliJ's menu of the configurations: a click selects one, or starts it for Run… and Debug…. */
  private async pick(then: Then): Promise<void> {
    const item = await chooseInMenu(this.windows, {
      id: 'run',
      title: then === 'select' ? t('Run/Debug Configurations') : then === 'run' ? t('Run') : t('Debug'),
      placeholder: t('Type to filter'),
      groups: await this.groups(then, this.selected?.id),
      entry: SELECTOR_ENTRY,
    });
    await item?.run?.();
  }

  /** `at`: the configuration that the menu starts from. */
  private async groups(then: Then, at: string | undefined): Promise<MenuGroup[]> {
    const all = (await this.configurations()).filter((c) => then !== 'debug' || canDebug(c));
    const { pinned, recent, folds } = arrangeMenu(all, this.pinned, this.history);
    const above = [...pinned, ...recent];
    const item = (configuration: RunConfiguration): MenuItem => this.menuItem(configuration, configuration.id === at, then);
    return [
      { label: t('Pinned'), fixed: true, items: pinned.map(item) },
      { label: t('Recent Configurations'), fixed: true, items: recent.map(item) },
      {
        ...(folds ? { label: t('All Configurations'), count: all.length, foldedAtFirst: true } : {}),
        items: KINDS.flatMap((kind) => all.filter((c) => c.kind === kind))
          .filter((c) => folds || !above.includes(c))
          .map((c) => ({ ...item(c), section: c.kind, repeated: above.includes(c) })),
      },
      { items: [{ label: t('Edit Configurations…'), icon: 'edit', run: () => this.editor.show(this.selected?.id) }] },
    ];
  }

  private menuItem(configuration: RunConfiguration, selected: boolean, then: Then): MenuItem {
    const { id, name } = configuration;
    const run = () => this.startConfiguration(configuration, false);
    const debug = () => this.startConfiguration(configuration, true);
    const running = this.running.get(id);
    const stop: MenuButton = { icon: 'debug-stop', label: t('Stop'), run: () => this.stopRun(id) };
    const detail = this.description(configuration);
    return {
      label: name,
      icon: configurationIcon(configuration).id,
      image: configurationImage(configuration),
      foundDetail: detail,
      tooltip: detail ? `${name}\n${detail}` : name,
      selected,
      buttons: [
        { icon: 'play', label: t('Run'), run },
        ...(running && !running.debug ? [stop] : []),
        ...(canDebug(configuration) ? [{ icon: 'debug-alt', label: t('Debug'), run: debug }] : []),
        ...(running?.debug ? [stop] : []),
      ],
      run: { select: () => this.select(configuration), run, debug }[then],
      submenu: () => this.actions(configuration, then),
    };
  }

  private actions(configuration: RunConfiguration, then: Then): MenuGroup[] {
    const { id } = configuration;
    const edit = this.editAction(configuration);
    const pin = async () => {
      await this.state.update(PINNED_KEY, togglePin(this.pinned, id));
      return this.groups(then, id);
    };
    return [
      {
        items: [
          ...(edit ? [{ label: t('Edit…'), key: 'F4', run: edit }] : []),
          ...(isOwned(configuration) ? [{ label: t('Delete…'), key: 'Delete', run: () => this.delete(configuration) }] : []),
          { label: this.pinned.includes(id) ? t('Unpin') : t('Pin'), update: pin },
        ],
      },
    ];
  }

  /** Where the configuration is defined. A Maven goal that was run has no such place. */
  private editAction(configuration: RunConfiguration): (() => unknown) | undefined {
    switch (configuration.kind) {
      case 'maven':
        return undefined;
      case 'eclipse':
        return () => vscode.window.showTextDocument(configuration.file);
      case 'launch':
        return () => openLaunchJson(configuration.folder);
      case 'npm':
        return configuration.saved ? () => this.editor.show(configuration.id) : () => openScript(configuration.packageJson, configuration.script);
      default:
        return () => this.editor.show(configuration.id);
    }
  }

  private async delete(configuration: RunConfiguration): Promise<void> {
    const question = t('Delete \'{0}\' from Configurations?', configuration.name);
    if (!(await confirm(this.windows, { title: t('Delete Configuration?'), question, button: t('Delete'), irreversible: true }))) {
      return;
    }
    // A Maven goal that is run again has the same id.
    await this.state.update(PINNED_KEY, this.pinned.filter((id) => id !== configuration.id));
    await this.state.update(HISTORY_KEY, this.history.filter((id) => id !== configuration.id));
    if (configuration.kind === 'maven') {
      await this.state.update(MAVEN_RUNS_KEY, this.state.get<MavenRunData[]>(MAVEN_RUNS_KEY, []).filter((run) => run.id !== configuration.id));
      await this.restoreSelection();
    } else {
      await this.editor.remove(configuration.id);
    }
  }

  private async select(configuration: RunConfiguration): Promise<void> {
    this.selected = configuration;
    await this.state.update(SELECTED_KEY, configuration.id);
    this.render();
  }

  private async start(debug: boolean): Promise<void> {
    if (!this.selected) {
      await this.pick(debug ? 'debug' : 'run');
      return;
    }
    await this.startConfiguration(this.selected, debug);
  }

  private async startConfiguration(configuration: RunConfiguration, debug: boolean): Promise<void> {
    await this.select(configuration);
    const previous = this.running.get(configuration.id);
    // IntelliJ reruns a single-instance configuration: stop the previous run first.
    await previous?.terminate();
    this.started.set(configuration.name, configuration.id);
    if (configuration.kind === 'sql') {
      const cancellation = new vscode.CancellationTokenSource();
      const run = { terminate: () => cancellation.cancel(), debug: false };
      this.running.set(configuration.id, run);
      this.render();
      try {
        await this.scripts.run(configuration.config, cancellation.token, () => this.remember(configuration.id));
      } finally {
        if (this.running.get(configuration.id) === run) {
          this.running.delete(configuration.id);
        }
        this.render();
      }
      return;
    }
    const execution = await startConfiguration(configuration, debug);
    if (execution) {
      this.running.set(configuration.id, { terminate: () => execution.terminate(), debug, source: execution });
    }
    // A debug session tells when it starts. The tests of a Maven goal run in their own view, without a task.
    if (execution || configuration.kind === 'maven') {
      this.remember(configuration.id);
    }
    this.render();
  }

  private async stopRun(id: string): Promise<void> {
    await this.running.get(id)?.terminate();
    this.running.delete(id);
    this.render();
  }

  private async stop(): Promise<void> {
    if (vscode.debug.activeDebugSession) {
      await vscode.debug.stopDebugging(vscode.debug.activeDebugSession);
    }
    await Promise.all([...this.running.values()].map((run) => run.terminate()));
    this.running.clear();
    this.render();
  }

  private description(configuration: RunConfiguration): string {
    if (configuration.kind !== 'sql') {
      return description(configuration);
    }
    const target = this.scripts.target(configuration.config);
    return `${path.basename(configuration.config.file)}${target ? ` → ${targetName(target)}` : ''}`;
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}

async function openScript(packageJson: vscode.Uri, script: string): Promise<void> {
  const document = await vscode.workspace.openTextDocument(packageJson);
  const line = packageScripts(document.getText()).find(({ name }) => name === script)?.line ?? 0;
  await vscode.window.showTextDocument(document, { selection: document.lineAt(line).range });
}

function hint(shortcut: string | undefined): string {
  return shortcut ? ` (${shortcut})` : '';
}

function description(configuration: Exclude<RunConfiguration, { kind: 'sql' }>): string {
  switch (configuration.kind) {
    case 'npm':
      return configuration.command;
    case 'maven':
      return configuration.args.join(' ');
    case 'eclipse': {
      const launch = configuration.launch;
      return launch.mainType ?? launch.goals ?? (launch.kind === 'remote' ? `${launch.host ?? 'localhost'}:${launch.port ?? ''}` : launch.type);
    }
    default:
      return configuration.type;
  }
}
