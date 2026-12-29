import * as vscode from 'vscode';
import * as path from 'node:path';
import { targetName } from '../database/dataSourceLogic';
import type { SqlScripts } from '../database/sqlScript';
import { confirm } from '../dialog/confirm';
import { chooseInMenu, MenuGroup, MenuItem } from '../menu/menu';
import { shortcutFor } from '../search/actions';
import { packageScripts } from '../testing/discovery';
import type { ModalWindows } from '../window/modalWindows';
import { collectRunConfigurations, configurationIcon, configurationImage, RunConfiguration, startConfiguration } from './configurations';
import { EditConfigurationsPanel, openLaunchJson, SavedConfigurations } from './editConfigurations';
import { MAVEN_RUNS_KEY, MavenRunData } from './runConfigLogic';
import { t } from '../i18n/i18n';

const SELECTED_KEY = 'run.selectedConfiguration';
/** Where the menu opens. */
const SELECTOR_ENTRY = 'unintellij.run.selector';

/** There is nothing to debug in a script. */
const canDebug = (configuration: RunConfiguration): boolean => configuration.kind !== 'sql';

/** Kept by the extension: the others are in files of the project. */
const isOwned = (configuration: RunConfiguration): boolean => configuration.kind === 'maven' || configuration.kind === 'sql' || (configuration.kind === 'npm' && !!configuration.saved);

/**
 * IntelliJ's Run widget: selected run configuration with Run, Debug and Stop. Shown in the status
 * bar (the title bar is not extensible without Islands+).
 */
export class RunWidget implements vscode.Disposable {
  private readonly selector: vscode.StatusBarItem;
  private readonly runButton: vscode.StatusBarItem;
  private readonly debugButton: vscode.StatusBarItem;
  private readonly stopButton: vscode.StatusBarItem;
  private readonly running = new Map<string, { terminate(): void }>();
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
        for (const [id, execution] of this.running) {
          if (execution === e.execution) {
            this.running.delete(id);
          }
        }
        this.render();
      }),
      vscode.debug.onDidStartDebugSession(() => this.render()),
      vscode.debug.onDidTerminateDebugSession(() => this.render()),
    );
    void this.restoreSelection();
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
  private async pick(then: 'select' | 'run' | 'debug'): Promise<void> {
    const configurations = (await this.configurations()).filter((c) => then !== 'debug' || canDebug(c));
    const start = configurations.find((c) => c.id === this.selected?.id) ?? configurations[0];
    const group = (label: string, kind: RunConfiguration['kind'], saved?: boolean): MenuGroup => ({
      label,
      items: configurations.filter((c) => c.kind === kind && (c.kind !== 'npm' || !!c.saved === !!saved)).map((c) => this.menuItem(c, c === start, then)),
    });
    const item = await chooseInMenu(this.windows, {
      id: 'run',
      title: then === 'select' ? t('Run/Debug Configurations') : then === 'run' ? t('Run') : t('Debug'),
      placeholder: t('Type to filter'),
      groups: [
        group('Maven', 'maven'),
        group('npm', 'npm', true),
        group(t('Database Script'), 'sql'),
        group('npm scripts', 'npm'),
        group(t('Eclipse Launch Configurations'), 'eclipse'),
        group(t('Launch Configurations'), 'launch'),
        { items: [{ label: t('Edit Configurations…'), icon: 'edit', run: () => this.editor.show(this.selected?.id) }] },
      ],
      entry: SELECTOR_ENTRY,
    });
    await item?.run?.();
  }

  private menuItem(configuration: RunConfiguration, selected: boolean, then: 'select' | 'run' | 'debug'): MenuItem {
    const run = () => this.startConfiguration(configuration, false);
    const debug = () => this.startConfiguration(configuration, true);
    const edit = this.editAction(configuration);
    return {
      label: configuration.name,
      icon: configurationIcon(configuration).id,
      image: configurationImage(configuration),
      badges: configuration.id === this.selected?.id ? [{ text: '✓', color: 'foreground' }] : undefined,
      detail: this.description(configuration),
      selected,
      buttons: [
        { closes: true, icon: 'play', label: t('Run'), run },
        canDebug(configuration) ? { closes: true, icon: 'debug-alt', label: t('Debug'), run: debug } : null,
        edit ? { closes: true, icon: 'edit', label: t('Edit'), key: 'F4', run: edit } : null,
        isOwned(configuration) ? { closes: true, icon: 'trash', label: t('Delete'), key: 'Delete', run: () => this.delete(configuration) } : null,
      ],
      run: { select: () => this.select(configuration), run, debug }[then],
    };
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
    const question = t('Delete the configuration \'{0}\'?', configuration.name);
    if (!(await confirm(this.windows, { title: t('Delete'), question, button: t('Delete'), irreversible: true }))) {
      return;
    }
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
    previous?.terminate();
    if (configuration.kind === 'sql') {
      const cancellation = new vscode.CancellationTokenSource();
      const run = { terminate: () => cancellation.cancel() };
      this.running.set(configuration.id, run);
      this.render();
      try {
        await this.scripts.run(configuration.config, cancellation.token);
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
      this.running.set(configuration.id, execution);
    }
    this.render();
  }

  private async stop(): Promise<void> {
    if (vscode.debug.activeDebugSession) {
      await vscode.debug.stopDebugging(vscode.debug.activeDebugSession);
    }
    for (const execution of this.running.values()) {
      execution.terminate();
    }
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
