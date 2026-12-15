import { describe, expect, it } from 'vitest';
import {
  AppearanceSettings,
  appearanceUpdatesFor,
  lookToReplace,
  themeIdFromLabel,
  vsCodeUpdatesFor,
  VsCodeThemeSettings,
} from '../../src/appearance/themeLogic';
import { overlayOn } from '../../src/theme/build';

const appearance = (overrides: Partial<AppearanceSettings> = {}): AppearanceSettings => ({
  theme: 'islandsDark',
  syncWithOs: false,
  preferredDarkTheme: 'islandsDark',
  preferredLightTheme: 'islandsLight',
  ...overrides,
});

const vscode = (overrides: Partial<VsCodeThemeSettings> = {}): VsCodeThemeSettings => ({
  colorTheme: 'Default Dark Modern',
  autoDetectColorScheme: false,
  preferredDarkColorTheme: 'Default Dark Modern',
  preferredLightColorTheme: 'Default Light Modern',
  ...overrides,
});

describe('themeIdFromLabel', () => {
  it('maps Islands labels to theme ids', () => {
    expect(themeIdFromLabel('Islands Dark')).toBe('islandsDark');
    expect(themeIdFromLabel('Islands Light')).toBe('islandsLight');
  });

  it('ignores other themes', () => {
    expect(themeIdFromLabel('Default Dark Modern')).toBeUndefined();
    expect(themeIdFromLabel(undefined)).toBeUndefined();
  });
});

describe('vsCodeUpdatesFor', () => {
  it('sets the color theme and disables OS detection without sync', () => {
    expect(vsCodeUpdatesFor(appearance({ theme: 'islandsLight' }), vscode({ autoDetectColorScheme: true }))).toEqual({
      autoDetectColorScheme: false,
      colorTheme: 'Islands Light',
    });
  });

  it('enables OS detection with the preferred themes when syncing', () => {
    expect(
      vsCodeUpdatesFor(appearance({ syncWithOs: true, preferredLightTheme: 'islandsDark' }), vscode()),
    ).toEqual({
      autoDetectColorScheme: true,
      preferredDarkColorTheme: 'Islands Dark',
      preferredLightColorTheme: 'Islands Dark',
    });
  });

  it('does not touch workbench.colorTheme when syncing', () => {
    expect(vsCodeUpdatesFor(appearance({ syncWithOs: true }), vscode())).not.toHaveProperty('colorTheme');
  });

  it('returns nothing when VS Code already matches', () => {
    expect(vsCodeUpdatesFor(appearance(), vscode({ colorTheme: 'Islands Dark' }))).toEqual({});
  });
});

describe('appearanceUpdatesFor', () => {
  it('reflects an Islands theme picked in VS Code', () => {
    expect(appearanceUpdatesFor(vscode({ colorTheme: 'Islands Light' }), appearance())).toEqual({
      theme: 'islandsLight',
    });
  });

  it('ignores non-Islands themes', () => {
    expect(appearanceUpdatesFor(vscode({ colorTheme: 'Monokai' }), appearance())).toEqual({});
  });

  it('reflects OS detection and preferred themes', () => {
    expect(
      appearanceUpdatesFor(
        vscode({ autoDetectColorScheme: true, preferredLightColorTheme: 'Islands Dark' }),
        appearance(),
      ),
    ).toEqual({ syncWithOs: true, preferredLightTheme: 'islandsDark' });
  });

  it('does not change the main theme while OS detection is on', () => {
    expect(
      appearanceUpdatesFor(vscode({ autoDetectColorScheme: true, colorTheme: 'Islands Light' }), appearance({ syncWithOs: true })),
    ).toEqual({});
  });

  it('is the inverse of vsCodeUpdatesFor (no ping-pong)', () => {
    for (const a of [appearance(), appearance({ theme: 'islandsLight' }), appearance({ syncWithOs: true, preferredDarkTheme: 'islandsLight' })]) {
      const synced = { ...vscode(), ...vsCodeUpdatesFor(a, vscode()) };
      expect(appearanceUpdatesFor(synced, a)).toEqual({});
    }
  });
});

describe('overlayOn', () => {
  const blend = (overlay: string, background: string) => {
    const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
    const a = parseInt(overlay.slice(7, 9), 16) / 255;
    const o = rgb(overlay);
    return rgb(background).map((b, i) => Math.round(o[i] * a + b * (1 - a)));
  };

  it('looks like the opaque color on the editor background, and lets a selection show through', () => {
    for (const [color, background, selection] of [
      ['#EDEBFC', '#FFFFFF', '#A6D2FF'],
      ['#FCE8F4', '#FFFFFF', '#A6D2FF'],
      ['#373B39', '#191A1C', '#214283'],
      ['#402F33', '#191A1C', '#214283'],
    ]) {
      const overlay = overlayOn(color, background);
      expect(overlay).toMatch(/^#[0-9A-F]{8}$/);
      const expected = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
      blend(overlay, background).forEach((v, i) => expect(Math.abs(v - expected[i])).toBeLessThanOrEqual(1));
      // Over the selection, still close to the selection (not the highlight color).
      const onSelection = blend(overlay, selection);
      const sel = [1, 3, 5].map((i) => parseInt(selection.slice(i, i + 2), 16));
      onSelection.forEach((v, i) => expect(Math.abs(v - sel[i])).toBeLessThan(40));
    }
    expect(overlayOn('#FFFFFF', '#FFFFFF')).toBe('#00000000');
  });
});

describe('lookToReplace', () => {
  it('keeps what the user set that is not UnIntelliJ\'s look', () => {
    expect(lookToReplace({ colorTheme: 'Dark Modern', iconTheme: 'vs-seti', productIconTheme: 'Default' })).toEqual({
      colorTheme: 'Dark Modern',
      iconTheme: 'vs-seti',
      productIconTheme: 'Default',
    });
  });

  it('ignores what is already UnIntelliJ\'s or unset', () => {
    expect(lookToReplace({ colorTheme: 'Islands Light', iconTheme: 'unintellij-file-icons' })).toEqual({});
    expect(lookToReplace({})).toEqual({});
  });
});
