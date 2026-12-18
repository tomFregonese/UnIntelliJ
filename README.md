# UnIntelliJ

Make VS Code look and behave like **IntelliJ IDEA's New UI (Islands)** — for when you have to use VS Code but your
fingers still think in JetBrains shortcuts.

- **Search Everywhere** on double Shift, with All · Classes · Files · Symbols · Actions · Text tabs and IntelliJ-style
  matching (`USvc` → `UserService`, `app/user/serv`, `file.ts:42`)
- A **project index** like IntelliJ's: files, classes and symbols (Java, Kotlin, TypeScript/JavaScript, C#, Go, Swift,
  Python) indexed in the background, saved outside the workspace and kept up to date as files change; Java classes are found
  without a language server. *Invalidate Caches…* rebuilds it
- IntelliJ **Windows and macOS keymaps** (~110 actions), chosen by OS; each shortcut can be disabled or reassigned
- **Islands Dark / Islands Light** themes with *Sync with OS*, New UI **file and UI icons**, IntelliJ symbol colors
- Tool windows: **Commit** (changelists, check-to-commit, amend), **Git** log with graph, **Structure**, **npm**,
  **Run widget** (npm scripts and launch configurations)
- **Branches** popup, **Push** dialog, **VCS Operations** popup, **Conflicts** resolver
- **Recent Files**, **Recent Locations**, **File Structure** popups
- IntelliJ-style **Settings** window (Ctrl+Alt+S / ⌘,)
- **Maven** tool window: Lifecycle, Plugins, Dependencies, Profiles, Execute Maven Goal, offline / skip tests
- Optional **Islands+** (off by default, offered once): rounded islands and title bar widgets (patches a VS Code file, see below)

No other extension is required. Java (Red Hat), Debugger for Java and Angular Language Service are used when installed.

## Install

From the Visual Studio Marketplace: **Extensions** view › search `UnIntelliJ` › **Install**
(or `code --install-extension TomFregonese.UnIntelliJ`). VS Code then updates it by itself.

Without access to the Marketplace: download `UnIntelliJ-<version>.vsix` from the
[latest release](https://github.com/tomFregonese/UnIntelliJ/releases/latest), then **Extensions** view › `…` menu ›
**Install from VSIX…** (or `code --install-extension UnIntelliJ-<version>.vsix`).

Requires VS Code 1.100 or later.

### What changes on first start

Everything applies by itself and goes away with the extension:

- **IntelliJ-like VS Code settings** (Islands Dark theme, JetBrains Mono at IntelliJ's size, continuous autosave,
  no minimap, ruler at 120, no rainbow brackets…) are contributed as VS Code *defaults*: they apply while UnIntelliJ
  is enabled and disappear when it is disabled or uninstalled. A value you set yourself always wins; the list is in
  **Settings › Editor › General**.
- **JetBrains Mono** is installed for your account (no admin rights) when it is missing.
- **Islands+** is offered once (a message with its explanation); it is off until you accept (see below).

If you already chose another theme yourself, UnIntelliJ asks once instead of replacing it.

## Everyday use

| You want to… | Windows | macOS |
|---|---|---|
| Find anything | `Shift` `Shift` | `⇧` `⇧` |
| Run an action / toggle an option | `Ctrl+Shift+A` | `⌘⇧A` |
| Go to class / file | `Ctrl+N` / `Ctrl+Shift+N` | `⌘O` / `⌘⇧O` |
| Recent files | `Ctrl+E` (again: edited only) | `⌘E` |
| Context actions / quick fix | `Alt+Enter` | `⌥↩` |
| Extend selection | `Ctrl+W` | `⌥↑` |
| Project / Commit / Git / Terminal | `Alt+1` / `Alt+0` / `Alt+9` / `Alt+F12` | `⌘1` / `⌘0` / `⌘9` / `⌥F12` |
| Commit / Push / Update project | `Ctrl+K` / `Ctrl+Shift+K` / `Ctrl+T` | `⌘K` / `⌘⇧K` / `⌘T` |
| Settings | `Ctrl+Alt+S` | `⌘,` |

Full list: [docs/KEYMAP.md](docs/KEYMAP.md). In Search Everywhere, `Tab` switches tabs and double Shift again includes
non-project items (e.g. `node_modules`).

### Commit like in IntelliJ

The Commit tool window replaces VS Code's Source Control view (its Changes and Graph views are hidden; run
*UnIntelliJ: Show VS Code's Source Control Views Again* to get them back). It ignores Git's staging area: **check the files to commit** and press Commit. New changes go to
the **active changelist** and nothing is checked until you check it. Right-click a
file or changelist for Show Diff, Rollback, Move to Another Changelist, Set Active… Changelists can be turned off in
Settings › Version Control › Git.

### PDF files

`.pdf` files open in UnIntelliJ's own viewer, entirely local (pdf.js is bundled: nothing is downloaded and the page has no network access). No toolbar:
the document fills the editor. Two fingers on the trackpad scroll it, a pinch or `Ctrl` + wheel zooms around the pointer, `Ctrl`/`⌘` `+` `-` `0` zoom in, out and back to
100 %. `Ctrl+F` / `⌘F` searches the text (`Enter` / `Shift+Enter` for the next / previous match, `Esc` closes). The PDF is shown again when it changes on disk.
It replaces VS Code's own PDF preview for `.pdf` (a default of `workbench.editorAssociations`: *Reopen Editor With…* switches back).

### Extension packs

The extensions that give Ctrl+click and completion are grouped in packs: **Java** (Red Hat Java, Debugger, Test Runner, XML),
**Web** (Angular Language Service, CSS Navigation, HTML CSS Support) and **C# / .NET** (C#, XML, EditorConfig; not C# Dev Kit, which needs a sign-in and a Visual Studio license).
When the project has files a pack is for (`.java`, `pom.xml`, `.html`, `.cs`…), UnIntelliJ offers to install the whole pack; nothing is installed without your click and *Not Now* asks again at the next start.
*UnIntelliJ: Extension Packs…* (Command Palette) and Settings › Plugins list every pack, with what is installed, and install a pack on demand.

## Settings

Everything is under **Settings** (`Ctrl+Alt+S`), or `unintellij.*` in VS Code's settings:

| Setting | Default | |
|---|---|---|
| `unintellij.appearance.theme` | `islandsDark` | Islands Dark or Light |
| `unintellij.appearance.syncWithOs` | `false` | Follow the OS light/dark mode with the preferred themes |
| `unintellij.appearance.islandsPlus.enabled` | `false` | See Islands+ below |
| `unintellij.keymap.layout` | `auto` | `auto` (by OS), `windows` or `macos` keymap |
| `unintellij.keymap.disabledActions` | `[]` | IntelliJ action IDs whose shortcut is disabled |
| `unintellij.keymap.customShortcuts` | `{}` | Reassigned shortcuts (edited in Settings › Keymap, written to keybindings.json) |
| `unintellij.searchEverywhere.includeNonProjectItems` | `false` | Search libraries and excluded folders by default |
| `unintellij.searchEverywhere.excludePatterns` | `[]` | Extra globs excluded from Search Everywhere |
| `unintellij.vcs.updateMethod` | `merge` | Update Project with merge or rebase |
| `unintellij.vcs.changelists.enabled` | `true` | Changelists in the Commit tool window |

## Islands+

VS Code has no API to change the *shape* of its interface. Islands+ (off by default: UnIntelliJ offers it once, and it can be turned on in Settings › Appearance) adds a stylesheet and a small
script next to VS Code's `workbench.html`, references them from it, and updates the file checksum in `product.json`
so that VS Code does not report a corrupt installation. Windows that were already open, however, still compare the
file with the checksum they read at start, so **VS Code may say once that its installation "appears to be corrupt"**:
it is not, VS Code only noticed the change, and restarting it completely clears the notice. You get rounded islands on the window frame, rounded popups,
IntelliJ fonts, and the project / branch / Run widgets in the title bar.

- It needs **write access to VS Code's installation folder**. The Windows *System* installer (in `Program Files`)
  needs administrator rights: use the *User* installer, or start VS Code once as administrator after enabling it.
- It is re-applied automatically after VS Code updates (you are asked to reload the window).
- It switches itself off while UnIntelliJ is disabled (VS Code looks standard again, no restart needed) and is
  removed from VS Code when UnIntelliJ is uninstalled. Uninstalling also gives back VS Code's own Source Control views,
  which UnIntelliJ hides to show its Commit tool window.
- Turning the setting off removes the block and restores the original checksum exactly. While it is applied, safety copies
  (`*.unintellij-backup`) sit next to the modified files; they are deleted when it is disabled.

## Language

UnIntelliJ is in English by default. French is available in **Settings › Appearance › Language** (`unintellij.appearance.language`).
Command titles in VS Code's Command Palette follow VS Code's own display language.

## Known limitations

VS Code's extension API cannot reproduce everything; see [docs/SUIVI.md](docs/SUIVI.md) (in French) for the full list.
The main ones: Search Everywhere tabs are shown in the popup title, tool window option toggles live in the `…` menu,
the Run and branch widgets are in the status bar unless Islands+ is on,
(existing `launch.json` configurations and Eclipse `.launch` files are listed), and partial (line-level) commits are not supported.
VS Code's own branch entry cannot be hidden by an extension: right-click the status bar and uncheck **Source Control**
to keep only UnIntelliJ's branch widget (Islands+ hides it automatically).

## Development

| Command | What it does |
|---|---|
| `npm run build` / `npm run watch` | Bundle the extension and webviews into `dist/` |
| `F5` in VS Code | Launch an Extension Development Host |
| `npm run typecheck` · `npm run lint` | Static checks |
| `npm run test:unit` | Unit tests (Vitest; webviews run under jsdom) |
| `npm run test:integration` | Integration tests in a downloaded VS Code (`VSCODE_TEST_VERSION` to pick a version) |
| `npm run gen` | Regenerate package.json contributions, `docs/KEYMAP.md`, `themes/` and `media/product-icons.css` from their TypeScript sources (`check:generated` verifies, CI fails if stale) |
| `npm run package` | Build the `.vsix` |

Releases: push a `v*` tag; the Release workflow builds the `.vsix`, attaches it to a GitHub release and, once enabled, publishes it to the Visual Studio Marketplace ([docs/PUBLICATION.md](docs/PUBLICATION.md)).

### Architecture

- **Single sources of truth** — settings (`src/config/schema.ts`), commands (`src/commands/catalog.ts`), views and
  menus (`src/commands/contributions.ts`), keymap (`src/keymap/keymap.ts`), theme palettes (`src/theme/palettes.ts`)
  are TypeScript data; `npm run gen` writes what VS Code needs from them.
- **Pure logic** (matching, graph layout, changelists, patching…) lives in `*Logic.ts` modules without `vscode`
  imports and is unit-tested; integration tests drive a real VS Code, including a throwaway Git repository.
- **Icons** come from IntelliJ's New UI set (`platform/icons/src/expui` in intellij-community, Apache 2.0, see
  `NOTICE`). `icons/sources.json` maps VS Code icons to IntelliJ ones; `scripts/build-icons.py` copies the SVGs, builds
  the monochrome product icon font and extracts symbol colors (usage at the top of the script).
- **Optional integrations** — `src/integrations.ts` lists the extensions UnIntelliJ can use; features check that an
  integration is active and degrade gracefully otherwise.

## License

MIT. IntelliJ icons © JetBrains s.r.o., Apache 2.0 (see `NOTICE`). IntelliJ and JetBrains are trademarks of JetBrains
s.r.o.; this project is not affiliated with or endorsed by JetBrains.
