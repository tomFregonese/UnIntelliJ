# UnIntelliJ

Make VS Code look and behave like **IntelliJ IDEA's New UI (Islands)** — for when you have to use VS Code but your
fingers still think in JetBrains shortcuts.

![The same file in VS Code, then with UnIntelliJ in Islands Dark and Islands Light](docs/images/look.gif)

No other extension is required. Java (Red Hat), Debugger for Java and Angular Language Service are used when installed.
The captures below were recorded on macOS with Islands Dark; Windows has its own keymap
(see [Everyday use](#everyday-use)).

## Search and navigation

**Search Everywhere** opens on double Shift, in a window like IntelliJ's: All, Classes, Files, Symbols, Actions and
Text tabs, IntelliJ-style matching (`USvc` → `UserService`, `app/user/serv`, `file.ts:42`), the letters found
highlighted and test files on green. A line of code selected before double Shift is found in the project.

![Search Everywhere: tabs, matching, go to a line](docs/images/search-everywhere.gif)

It relies on a **project index** like IntelliJ's: files, classes and symbols (Java, Kotlin, TypeScript/JavaScript, C#,
Go, Swift, Python) are indexed in the background, outside the workspace, and kept up to date. Java classes are found
without a language server. *Invalidate Caches…* rebuilds it.

**Recent Files**, **Recent Locations** and **File Structure** are one shortcut away. `Ctrl+B` / `⌘B` or `Ctrl` / `⌘` +
click goes to a declaration, and on a declaration shows its **usages**: code in its colors, a filter, imports behind
their own row.

![Recent files, file structure and usages](docs/images/navigation.gif)

The **Project** tool window shows modules, source and excluded folders, Git colors and test files on green. *Select
Opened File* finds the current file, and the menu of the title shows Packages, Project Files, Open Files or Changed Files.

![The Project tool window: folders, keyboard, Select Opened File, Changed Files](docs/images/project-view.gif)

IntelliJ's **Windows and macOS keymaps** (~110 actions) are chosen by OS; each shortcut can be disabled or reassigned.

## Look

**Islands Dark / Islands Light** themes with *Sync with OS*, New UI **file and UI icons**, IntelliJ symbol colors and
JetBrains Mono. Confirmations, names and choices are asked in dialogs like IntelliJ's, with buttons named after the
action.

## Git and Commit

### Commit like in IntelliJ

The Commit tool window replaces VS Code's Source Control view (its Changes and Graph views are hidden; run
*UnIntelliJ: Show VS Code's Source Control Views Again* to get them back). It ignores Git's staging area:
**check the files to commit** and press Commit. New changes go to the **active changelist** and nothing is checked
until you check it. Right-click a file or changelist for Show Diff, Rollback, Move to Another Changelist, Set Active…
Changelists can be turned off in Settings › Version Control › Git.

Two checks before the commit: **Optimize imports**, a box next to Commit, removes the unused imports of the checked files
(Java, TypeScript, JavaScript) and nothing else, and **Analyze code before commit** (in Settings) warns about the errors
and unused code the language servers found in them.

![Commit tool window: diff, changelists, Optimize imports, commit](docs/images/commit.gif)

### Change bars

Click a colored bar next to the line numbers to see the former code under the new one, go to the previous or next
change, open the diff or **roll back this change only**.

![Change bars: former code, previous and next change, rollback](docs/images/change-bars.gif)

### Git log

The **Git** tool window has the graph, the branches on the left, filters by text, user and date, and the files of each
commit. Right-click a commit to check it out, cherry-pick or revert it, create a branch or a tag there, reset the current
branch to it, edit its message, undo it (its changes come back to your local changes) or drop it. Select several commits
to squash or cherry-pick them together.

![Git log: graph, diff, branches, checkout, filters](docs/images/git-log.gif)

### Branches, update and push

The **branch widget** shows the incoming ↙ and outgoing ↗ commits. Its menu has Update Project, Commit, Push, a search
and every branch with its actions in a submenu. **Push Commits** shows what is about to be sent, with the files, message
and diffs of each commit.

![Branches menu, Update Project and Push Commits](docs/images/branches.gif)

### Compare branches

*Compare with…*, in the actions of a branch, lists the commits each branch has and the other does not, and the total
difference between the two.

![Comparison of two branches: commits, files, diff](docs/images/compare.gif)

### Conflicts

When a merge, rebase, cherry-pick or revert stops on conflicts, the **Conflicts** window lists the files: Accept Yours,
Accept Theirs or **Merge…**, IntelliJ's three-column merge tool with yours, the result (which you can edit) and theirs.
Continue and Abort are next to the branch name.

![Conflicts window and three-column merge tool](docs/images/conflicts.gif)

## Tools

### Run widget

npm scripts, `launch.json` configurations, Eclipse `.launch` files, Maven goals and database scripts in one menu: pinned
and recent first, then all by type, with a search. Each row has Run, Debug and a ⋮ menu. **Edit Configurations…** saves
npm scripts with their arguments, and **Database Script** configurations: a `.sql` file run on the data source of your
choice.

![Run menu: recent and all configurations, search, database script](docs/images/run.gif)

### Tests

*Run All Tests* on a project, module, folder, package or test file (Maven, Vitest, Jest, Karma), or the ▶ next to a test.
The **Tests** tab shows each result as it comes, with the expected and actual values and a stack trace with links;
double-click a failed test to open the line that failed. Rerun Failed Tests, Toggle Auto-Test and Test History are in its
toolbar.

![Tests: run, open the line that failed, fix, rerun failed tests](docs/images/tests.gif)

### Maven

Lifecycle, Plugins, Dependencies, Profiles, Execute Maven Goal, offline / skip tests. `test` shows its results in the
Tests tab.

![Maven tool window](docs/images/maven.gif)

### Database

Data sources for **PostgreSQL** and **H2**, a tree of schemas, tables, views and routines, SQL files and consoles with a
results panel, and a table editor: filter with `WHERE`, sort with `ORDER BY`, edit cells, then **Submit** everything in
one transaction. Passwords stay in the system keychain. H2 needs a Java runtime and its driver, which can be downloaded
from Maven Central. The partitions of a PostgreSQL table are under it, in their own folder. `UPDATE` and `DELETE` without `WHERE` are confirmed first.

![Database tool window, table editor, WHERE and ORDER BY](docs/images/database.gif)

### PDF files

`.pdf` files open in UnIntelliJ's own viewer, entirely local (pdf.js is bundled: nothing is downloaded and the page has
no network access). No toolbar: the document fills the editor. Two fingers on the trackpad scroll it, a pinch or
`Ctrl` + wheel zooms around the pointer, `Ctrl`/`⌘` `+` `-` `0` zoom in, out and back to 100 %. `Ctrl+F` / `⌘F`
searches the text (`Enter` / `Shift+Enter` for the next / previous match, `Esc` closes). The PDF is shown again when it
changes on disk. It replaces VS Code's own PDF preview for `.pdf` (a default of `workbench.editorAssociations`:
*Reopen Editor With…* switches back).

![PDF viewer: zoom and search](docs/images/pdf.gif)

### Extension packs

The extensions that give Ctrl+click and completion are grouped in packs: **Java** (Red Hat Java, Debugger, Test Runner, XML),
**Web** (Angular Language Service, CSS Navigation, HTML CSS Support) and **C# / .NET** (C#, XML, EditorConfig; not C# Dev Kit, which needs a sign-in and a Visual Studio license).
When the project has files a pack is for (`.java`, `pom.xml`, `.html`, `.cs`…), UnIntelliJ offers to install the whole pack; nothing is installed without your click and *Not Now* asks again at the next start.
*UnIntelliJ: Extension Packs…* (Command Palette) and Settings › Plugins list every pack, with what is installed, and install a pack on demand.

![UnIntelliJ offers the Java and Web packs](docs/images/extension-packs.png)

## Settings window

IntelliJ-style **Settings** window (`Ctrl+Alt+S` / `⌘,`): appearance, keymap, editor, Git, extension packs, with a search.

![Settings window](docs/images/settings.gif)

## Islands+

Optional, **off by default** (offered once). It changes what VS Code's extension API cannot:

**Widgets in the title bar**: project, branch (with colored incoming / outgoing counts) and Run widgets, and a leaner
left stripe.

![Without and with Islands+: the widgets, and the run menu under its widget](docs/images/islands-plus-window.gif)

**Menus where you click**: the project, branch and run menus open under their widget.

![Without and with Islands+: the branches menu](docs/images/islands-plus-branches.gif)

**IntelliJ's Show Usages popup**, next to the code instead of in a window.

![Without and with Islands+: usages](docs/images/islands-plus-usages.gif)

**Notifications like IntelliJ's**, also those of VS Code and of the other extensions: rounded frame, filled icons, bold
title, actions as links.

### What it changes on your machine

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

## Install

From the Visual Studio Marketplace: **Extensions** view › search `UnIntelliJ` › **Install**
(or `code --install-extension TomFregonese.UnIntelliJ`). VS Code then updates it by itself.

Without access to the Marketplace: download `UnIntelliJ-<version>.vsix` from the
[latest release](https://github.com/tomFregonese/UnIntelliJ/releases/latest), then **Extensions** view › `…` menu ›
**Install from VSIX…** (or `code --install-extension UnIntelliJ-<version>.vsix`).

Requires VS Code 1.100 or later; **1.113 or later is recommended**. Search Everywhere, the menus, the dialogs and the merge
tool are drawn in windows that older versions do not have (or that `workbench.editor.useModal` set to `off` disables):
VS Code's own lists, dialogs and merge editor are used there instead.

### What changes on first start

Everything applies by itself and goes away with the extension:

- **IntelliJ-like VS Code settings** (Islands Dark theme, JetBrains Mono at IntelliJ's size, continuous autosave,
  no minimap, ruler at 120, no rainbow brackets…) are contributed as VS Code *defaults*: they apply while UnIntelliJ
  is enabled and disappear when it is disabled or uninstalled. A value you set yourself always wins; the list is in
  **Settings › Editor › General**.
- **JetBrains Mono** is installed for your account (no admin rights) when it is missing.
- **Islands+** is offered once (a message with its explanation); it is off until you accept (see [Islands+](#islands)).

A theme or icon theme you had chosen yourself is replaced, remembered, and given back when UnIntelliJ is uninstalled.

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

## Settings

Everything is under **Settings** (`Ctrl+Alt+S`), or `unintellij.*` in VS Code's settings:

| Setting | Default | |
|---|---|---|
| `unintellij.appearance.theme` | `islandsDark` | Islands Dark or Light |
| `unintellij.appearance.syncWithOs` | `false` | Follow the OS light/dark mode with the preferred themes |
| `unintellij.appearance.islandsPlus.enabled` | `false` | See [Islands+](#islands) |
| `unintellij.appearance.openProjectIn` | `newWindow` | Where a project chosen in the project widget opens |
| `unintellij.keymap.layout` | `auto` | `auto` (by OS), `windows` or `macos` keymap |
| `unintellij.keymap.disabledActions` | `[]` | IntelliJ action IDs whose shortcut is disabled |
| `unintellij.keymap.customShortcuts` | `{}` | Reassigned shortcuts (edited in Settings › Keymap, written to keybindings.json) |
| `unintellij.searchEverywhere.includeNonProjectItems` | `false` | Search libraries and excluded folders by default |
| `unintellij.searchEverywhere.excludePatterns` | `[]` | Extra globs excluded from Search Everywhere |
| `unintellij.vcs.updateMethod` | `merge` | Update Project with merge or rebase |
| `unintellij.vcs.changelists.enabled` | `true` | Changelists in the Commit tool window |
| `unintellij.vcs.commit.analyzeCode` | `true` | Warn about errors and unused code in the files being committed |
| `unintellij.vcs.backgroundFetchMinutes` | `5` | Background fetch, for the incoming commits of the branch widget (`0`: off) |

## Language

UnIntelliJ is in English by default. French is available in **Settings › Appearance › Language** (`unintellij.appearance.language`).
Command titles in VS Code's Command Palette follow VS Code's own display language.

## Known limitations

VS Code's extension API cannot reproduce everything; see [docs/SUIVI.md](docs/SUIVI.md) (in French) for the full list.
The main ones:

- Recent Files, File Structure and the choice of the Project view still use VS Code's list, at the top of the window.
- The project, branch and Run widgets are in the status bar unless Islands+ is on.
- Partial (line-level) commits are not supported.
- VS Code's own branch entry cannot be hidden by an extension: right-click the status bar and uncheck **Source Control**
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

MIT. IntelliJ icons © JetBrains s.r.o., Apache 2.0 (see `NOTICE`).

UnIntelliJ is an independent project. It is not affiliated with or endorsed by JetBrains. IntelliJ IDEA is a trademark
of JetBrains s.r.o.
