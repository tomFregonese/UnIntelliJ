/**
 * Regenerates every generated artifact from its TypeScript source of truth:
 *   package.json  contributes.configuration   ← src/config/schema.ts
 *   package.json  contributes.commands        ← src/commands/catalog.ts
 *   package.json  views, menus, tasks         ← src/commands/contributions.ts
 *   package.json  contributes.keybindings     ← src/keymap/keymap.ts
 *   docs/KEYMAP.md                            ← src/keymap/keymap.ts
 *   media/product-icons.css                   ← icons/product-icon-theme.json
 *   package.nls.json, package.nls.fr.json     ← texts of the contributions (src/i18n)
 *   package.json  contributes.colors          ← src/theme/build.ts
 *   package.json  contributes.icons           ← icons/product-icon-theme.json
 *   themes/*.json                             ← src/theme/palettes.ts (+ icons/symbol-colors.json)
 *
 * `--check` writes nothing and exits non-zero when something is out of date (used in CI).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { buildCommandContribution, buildCommandPaletteMenu } from '../src/commands/catalog';
import { CUSTOM_EDITORS, MENUS, SUBMENUS, TASK_DEFINITIONS, VIEW_CONTAINERS, VIEWS } from '../src/commands/contributions';
import { buildConfigurationContribution, CONFIGURATION_DEFAULTS } from '../src/config/schema';
import { buildKeybindings, buildKeymapMarkdown } from '../src/keymap/keymap';
import { buildColorContribution, buildColorTheme, themeFileName } from '../src/theme/build';
import { ISLANDS_DARK, ISLANDS_LIGHT, PALETTES } from '../src/theme/palettes';
import { localizeContributions } from '../src/i18n/nls';

const root = join(__dirname, '..');
const check = process.argv.includes('--check');
const outdated: string[] = [];

function emit(path: string, content: string): void {
  const current = existsSync(path) ? readFileSync(path, 'utf8') : undefined;
  if (current === content) {
    return;
  }
  outdated.push(relative(root, path));
  if (!check) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
}

const json = (data: unknown): string => `${JSON.stringify(data, null, 2)}\n`;

// package.json
const packagePath = join(root, 'package.json');
const pkg = JSON.parse(readFileSync(packagePath, 'utf8'));
pkg.contributes.configuration = buildConfigurationContribution();
pkg.contributes.commands = buildCommandContribution();
pkg.contributes.menus = { commandPalette: buildCommandPaletteMenu(), ...MENUS };
pkg.contributes.submenus = SUBMENUS;
pkg.contributes.viewsContainers = VIEW_CONTAINERS;
pkg.contributes.views = VIEWS;
pkg.contributes.customEditors = CUSTOM_EDITORS;
pkg.contributes.taskDefinitions = TASK_DEFINITIONS;
pkg.contributes.keybindings = buildKeybindings();
pkg.contributes.colors = buildColorContribution(ISLANDS_DARK, ISLANDS_LIGHT);
pkg.contributes.configurationDefaults = CONFIGURATION_DEFAULTS;
const productIcons = JSON.parse(readFileSync(join(root, 'icons', 'product-icon-theme.json'), 'utf8')) as {
  iconDefinitions: Record<string, { fontCharacter: string }>;
};
/** An icon of our own in a text of VS Code, `$(unintellij-continue)`: it is there with any icon theme. */
const ownIcon = (id: string, description: string) => ({
  [id]: { description, default: { fontPath: './icons/product-icons.woff', fontCharacter: productIcons.iconDefinitions[id].fontCharacter } },
});
pkg.contributes.icons = { ...ownIcon('unintellij-continue', 'Continue a merge, rebase, cherry-pick or revert'), ...ownIcon('unintellij-abort', 'Abort a merge, rebase, cherry-pick or revert') };
// Texts as %key% placeholders, translated in package.nls.json / package.nls.fr.json.
const localized = localizeContributions(pkg.contributes);
pkg.contributes = localized.value;
emit(packagePath, json(pkg));
emit(join(root, 'package.nls.json'), json(localized.en));
emit(join(root, 'package.nls.fr.json'), json(localized.fr));

// Keymap reference
emit(join(root, 'docs', 'KEYMAP.md'), buildKeymapMarkdown());

// Product icon font for webviews: `<span class="icon icon-refresh">`.
const iconCss = [
  '/* Generated from icons/product-icon-theme.json by `npm run gen` — do not edit. */',
  "@font-face { font-family: 'unintellij-icons'; src: url('../icons/product-icons.woff') format('woff'); }",
  ".icon { font-family: 'unintellij-icons'; font-size: 16px; line-height: 1; display: inline-block; vertical-align: middle; speak: never; }",
  ...Object.entries(productIcons.iconDefinitions).map(([id, def]) => `.icon-${id}::before { content: '${def.fontCharacter}'; }`),
  '',
].join('\n');
emit(join(root, 'media', 'product-icons.css'), iconCss);

// Color themes
for (const palette of PALETTES) {
  emit(join(root, 'themes', themeFileName(palette)), json(buildColorTheme(palette)));
}

if (outdated.length === 0) {
  console.log('Generated files are up to date.');
} else if (check) {
  console.error(`Out of date: ${outdated.join(', ')}. Run \`npm run gen\`.`);
  process.exit(1);
} else {
  console.log(`Updated: ${outdated.join(', ')}`);
}
