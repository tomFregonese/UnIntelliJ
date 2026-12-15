import * as vscode from 'vscode';
import { CONFIG_NAMESPACE, SettingKey } from '../config/schema';
import { getSetting, setSetting } from '../config/settings';
import {
  AppearanceSettings,
  appearanceUpdatesFor,
  FILE_ICON_THEME,
  lookToReplace,
  OwnLook,
  PRODUCT_ICON_THEME,
  themeIdFromLabel,
  vsCodeUpdatesFor,
  VsCodeThemeSettings,
} from './themeLogic';

const INITIALIZED_KEY = 'appearance.themeInitialized';
/** The theme, file icons and product icons the user had before UnIntelliJ took over (given back on uninstall). */
const PREVIOUS_LOOK_KEY = 'appearance.previousLook';
const LOOK_KEYS = ['colorTheme', 'iconTheme', 'productIconTheme'] as const;

const APPEARANCE_KEYS = {
  theme: 'appearance.theme',
  syncWithOs: 'appearance.syncWithOs',
  preferredDarkTheme: 'appearance.preferredDarkTheme',
  preferredLightTheme: 'appearance.preferredLightTheme',
} as const satisfies Record<keyof AppearanceSettings, SettingKey>;

/** Where each VS Code theme setting lives: [section, key]. */
const VSCODE_KEYS = {
  colorTheme: ['workbench', 'colorTheme'],
  autoDetectColorScheme: ['window', 'autoDetectColorScheme'],
  preferredDarkColorTheme: ['workbench', 'preferredDarkColorTheme'],
  preferredLightColorTheme: ['workbench', 'preferredLightColorTheme'],
} as const satisfies Record<keyof VsCodeThemeSettings, readonly [string, string]>;

function readAppearance(): AppearanceSettings {
  return {
    theme: getSetting('appearance.theme'),
    syncWithOs: getSetting('appearance.syncWithOs'),
    preferredDarkTheme: getSetting('appearance.preferredDarkTheme'),
    preferredLightTheme: getSetting('appearance.preferredLightTheme'),
  };
}

function readVsCode(): VsCodeThemeSettings {
  const get = <T>([section, key]: readonly [string, string]): T | undefined =>
    vscode.workspace.getConfiguration(section).get<T>(key);
  return {
    colorTheme: get<string>(VSCODE_KEYS.colorTheme),
    autoDetectColorScheme: get<boolean>(VSCODE_KEYS.autoDetectColorScheme) ?? false,
    preferredDarkColorTheme: get<string>(VSCODE_KEYS.preferredDarkColorTheme),
    preferredLightColorTheme: get<string>(VSCODE_KEYS.preferredLightColorTheme),
  };
}

/**
 * Keeps VS Code's theme settings and `unintellij.appearance.*` in sync, both ways.
 * UnIntelliJ's settings win; theme changes made through VS Code are reflected back
 * when they involve an Islands theme.
 */
export class ThemeSync implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  /** Serializes writes and lets us ignore the change events our own writes trigger. */
  private queue: Promise<void> = Promise.resolve();
  private writing = 0;

  constructor(
    private readonly state: vscode.Memento,
    private readonly log: vscode.LogOutputChannel,
  ) {
    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (this.writing > 0) {
          return;
        }
        if (Object.values(APPEARANCE_KEYS).some((k) => event.affectsConfiguration(`${CONFIG_NAMESPACE}.${k}`))) {
          void this.enqueue(() => this.applyToVsCode());
        } else if (Object.values(VSCODE_KEYS).some(([s, k]) => event.affectsConfiguration(`${s}.${k}`))) {
          void this.enqueue(() => this.reflectFromVsCode());
        }
      }),
    );
  }

  /** On first activation, switch VS Code to Islands, keeping the user's "follow OS" preference. */
  async initialize(): Promise<void> {
    await this.enqueue(async () => {
      if (this.state.get<boolean>(INITIALIZED_KEY)) {
        return;
      }
      const syncInspect = vscode.workspace
        .getConfiguration(CONFIG_NAMESPACE)
        .inspect(APPEARANCE_KEYS.syncWithOs);
      const syncExplicit = syncInspect?.globalValue !== undefined || syncInspect?.workspaceValue !== undefined;
      if (!syncExplicit && readVsCode().autoDetectColorScheme) {
        await this.write(() => setSetting('appearance.syncWithOs', true));
      }
      // Activating UnIntelliJ gives the IntelliJ look at once: the theme, file icons and product icons the user
      // had set themselves are replaced (and remembered, to be given back when UnIntelliJ is uninstalled).
      const own = this.readOwnLook();
      const replaced = lookToReplace(own);
      if (Object.keys(replaced).length > 0) {
        await this.state.update(PREVIOUS_LOOK_KEY, replaced);
      }
      if (replaced.iconTheme !== undefined || replaced.productIconTheme !== undefined) {
        // No user value: the icon themes contributed as defaults apply.
        for (const key of ['iconTheme', 'productIconTheme'] as const) {
          if (replaced[key] !== undefined) {
            await this.write(() => vscode.workspace.getConfiguration('workbench').update(key, undefined, vscode.ConfigurationTarget.Global));
          }
        }
      }
      if (own.colorTheme !== undefined && themeIdFromLabel(own.colorTheme)) {
        // Already on an Islands theme chosen by the user: adopt it rather than replace it.
        await this.reflectFromVsCode();
      } else {
        await this.applyToVsCode();
      }
      await this.state.update(INITIALIZED_KEY, true);
    });
  }

  /**
   * Called when UnIntelliJ is being uninstalled: gives back the look the user had and forgets the one-time
   * setup, so that installing it again starts afresh.
   */
  async onUninstall(): Promise<void> {
    const previous = this.state.get<OwnLook>(PREVIOUS_LOOK_KEY) ?? {};
    const workbench = vscode.workspace.getConfiguration('workbench');
    const own = this.readOwnLook();
    const ours: Record<(typeof LOOK_KEYS)[number], (value: string | undefined) => boolean> = {
      colorTheme: (value) => themeIdFromLabel(value) !== undefined,
      iconTheme: (value) => value === FILE_ICON_THEME,
      productIconTheme: (value) => value === PRODUCT_ICON_THEME,
    };
    for (const key of LOOK_KEYS) {
      // Only what is still UnIntelliJ's: a theme the user picked since is theirs.
      if (ours[key](own[key])) {
        await workbench.update(key, previous[key], vscode.ConfigurationTarget.Global);
      }
    }
    await this.state.update(PREVIOUS_LOOK_KEY, undefined);
    await this.state.update(INITIALIZED_KEY, undefined);
  }

  private readOwnLook(): OwnLook {
    const workbench = vscode.workspace.getConfiguration('workbench');
    return {
      colorTheme: workbench.inspect<string>('colorTheme')?.globalValue,
      iconTheme: workbench.inspect<string>('iconTheme')?.globalValue,
      productIconTheme: workbench.inspect<string>('productIconTheme')?.globalValue,
    };
  }

  /** Waits for pending synchronizations (used by tests). */
  idle(): Promise<void> {
    return this.queue;
  }

  dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }

  private async applyToVsCode(): Promise<void> {
    const updates = vsCodeUpdatesFor(readAppearance(), readVsCode());
    for (const [name, value] of Object.entries(updates) as [keyof VsCodeThemeSettings, unknown][]) {
      const [section, key] = VSCODE_KEYS[name];
      this.log.info(`Appearance: setting ${section}.${key} = ${JSON.stringify(value)}`);
      await this.write(() =>
        vscode.workspace.getConfiguration(section).update(key, value, vscode.ConfigurationTarget.Global),
      );
    }
  }

  private async reflectFromVsCode(): Promise<void> {
    const updates = appearanceUpdatesFor(readVsCode(), readAppearance());
    for (const [name, value] of Object.entries(updates) as [keyof AppearanceSettings, never][]) {
      this.log.info(`Appearance: reflecting VS Code change, ${APPEARANCE_KEYS[name]} = ${JSON.stringify(value)}`);
      await this.write(() => setSetting(APPEARANCE_KEYS[name], value));
    }
  }

  private async write(action: () => Thenable<void>): Promise<void> {
    this.writing++;
    try {
      await action();
    } finally {
      this.writing--;
    }
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    this.queue = this.queue.then(task).catch((error: unknown) => {
      this.log.error(`Appearance synchronization failed: ${String(error)}`);
    });
    return this.queue;
  }
}
