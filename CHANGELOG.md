# Changelog

## Unreleased

- Database: a partitioned table of PostgreSQL is shown once. Its partitions, listed until now like any other table, are under it in a **partitions** folder, with the values each one holds. Opening or querying the table reads all of them.
- Database: when the tree is narrow, the names are cut last, after their details.
- Database: SQL completion no longer proposes the partitions, only their table.
- Database: in a partitioned table without a primary key, the table editor finds a row by its partition too. Submit was refused when two partitions had a row at the same place, and in rare cases could have changed the wrong one.

## 0.14.4

- Security: `ws`, the library that Islands+ uses to talk to its window on this computer, is updated for four vulnerabilities published on it.
- Security: this local connection is open only while Islands+ is on and installed. Without Islands+, UnIntelliJ opens no port for it.
- Git: the two search fields, of the commits and of the branches, have a cross that empties them, like IntelliJ's. Escape does the same. Both have the same outline when the keyboard is in them.
- Git: after Checkout Revision, HEAD shows that commit and the ones before it, like in IntelliJ, and no longer every local branch. Click your branch on the left to see its newer commits and go back to it.
- Git: in the details of a commit, the file you click stays selected, and the arrows go from one to the next. As in the Commit tool window, a diff already on screen changes to the selected file; otherwise a double click or Enter opens it. A single click always opened it.
- Git: checking out a branch with changes under way asks whether to take them along or to leave them on the current branch. Taken along, they no longer have to be committed or stashed first when they are in the way; left, they come back, in their changelists, when you return to the branch. When they are in conflict with the other branch, Abort Checkout brings you back to where you were, with your changes as they were. It asks when no branch is checked out too, after Checkout Revision for instance.
- Git: what Git does is shown live in the status bar (fetch, push, update, commit, checkout, rebase…): the step and its percentage, or the last line of a hook, then the result and how long it took. **Show Details** opens a Console tab in the Git tool window, with each command and its output as it comes. The tab goes away by itself once all went well, unless you are reading it, and stays on a failure. **Git Console**, in the branches menu, opens it again with the last actions.
- Git: a fetch, a push and a commit can be cancelled while they run, hooks included.
- Git: a long operation is no longer stopped after two minutes.
- Git: the log shows where the remote branch is right after a push or a fetch.

## 0.14.3

- Islands+: no button of the title bar and no entry of the status bar is missing after a start or a reload any more, and the buttons of the title bar can be clicked up to their edges.
- Islands+: the window looks like the standard VS Code again as soon as UnIntelliJ is disabled.
- Project view: Collapse All closes every folder at once, whatever is selected. It closed only the selected folder. Like in IntelliJ, the project itself stays open when it is the only one. Expand All still acts on the selected folder.

## 0.14.2

- Islands+: a click on the project, the branch or the run buttons of the title bar is no longer lost, and Islands+ no longer uses the processor when nothing happens.
- Database: the results of consoles and scripts, and their CSV export, show each value as the database writes it, like the table editor. Dates were shifted by the time zone of the computer. Arrays of PostgreSQL are now `{a,b}`.
- Database Script: the path of the script can be relative to the project folder. When the file cannot be read, the configuration stops at once.
- Project: in Changed Files and Open Files, a file at the root of the project no longer shows the full path of the project.

## 0.14.1

- Commit: the buttons of the toolbar (Refresh, Rollback, Show Diff, New Changelist) keep their width and the space between them when the name of the branch is long. They were squeezed against each other.
- Commit: Ctrl/Cmd+A in the list of changes selects the files, and no longer the texts of the whole view (Amend, Commit, the name of the branch).
- Icons: the round parts, such as the circles of the branch icon, are round. They were drawn almost square.

## 0.14.0

- Conflicts: Merge… opens IntelliJ's merge tool: yours on the left, theirs on the right, and the result, which can be edited, in the middle. The changed blocks are colored and linked, and the three columns scroll together. Each block takes a side, both, or none, by its buttons or IntelliJ's shortcuts (F7 for the next one, Ctrl+Alt+R takes yours, Ctrl+Alt+A theirs), and the changes without conflict are applied in one go. Apply warns about what is left, writes the file and marks it as resolved, without VS Code's Source Control view. Versions of VS Code without such windows keep its merge editor. When the conflicts were resolved elsewhere, the Conflicts window has Continue and Abort.
- Git log: try an old commit, then go back to the branch. After Checkout Revision, the log keeps the newer commits of your local branches, with HEAD on the commit you are on. On a commit with local branches, the right-click menu has a Checkout submenu: Revision, or Branch…, which asks which one only when there are several. The status bar says "On commit abc12345" (or "On tag v1.0") when no branch is checked out.
- Commit: VS Code's Changes view no longer opens over the Commit tool window when a merge is completed during a rebase, a merge or a cherry-pick, nor with Show Changes in the messages of Git. "Show VS Code's Source Control Views Again" shows the Changes view again too, not only the Graph.
- Push Commits tells how many commits there really are, also above 300 (after a rebase, for example), and lists all of them, 200 at a time. The files of all the commits of a new branch are complete too.
- Notifications: with Islands+, all of them, also those of VS Code and of the other extensions, look like IntelliJ's: rounded frame, filled icons, bold title when the text has several sentences, actions as links under the text. For everybody, "installed" and "already installed" for extension packs are now short messages in the status bar.
- Commit: the Optimize imports box, as in IntelliJ, removes the unused imports of the checked files (Java, TypeScript, JavaScript) just before the commit, and only these: nothing is sorted or reformatted. It is off at first and stays as you leave it. A file that cannot be cleaned (server not ready, unsaved changes) is committed as it is and named in a warning. The counter of unused imports in the status bar and its list of files are gone; with recent versions of the Java extension, cleaning from that list turned the unused import warnings off for the whole Java project.
- Compare with (in the actions of a branch) opens IntelliJ's comparison in an editor tab: the commits of each branch that the other does not have, the files and message of the commit selected, the diff of a file in a tab with a click, and the total difference between the two branches. All the commits can be reached, 200 at a time, and the tab follows the branches when they move.
- Diffs stay side by side in a narrow editor, like IntelliJ: VS Code put both versions in one column below 900 pixels, so on a small screen or next to an open tool window. The setting `diffEditor.useInlineViewWhenSpaceIsLimited` brings that back.
- Git log: the diff of a file opens as a tab of the current editor, and no longer splits the window in two.
- Icons: each one is in the middle of its place. All of them were drawn too far to the left, by up to 7 pixels for the narrow ones (arrows of the trees, ⋮, close).
- Branch: during a merge, rebase, cherry-pick or revert, Continue and Abort in the status bar have IntelliJ's icons, larger and thicker. Continue was a small character of the text font.
- Database: the data source, database and schema of a SQL file are chosen in one tree, with a search, instead of up to three lists in a row; a database script asks for its database in the same tree. The databases shown in the tool window and their schemas are check boxes in a tree, applied at once. A server that does not answer shows its error under its name, and the rest of the menu stays usable. New Folder asks the name and the data sources in one dialog, and Move to Folder has the menu with a search. Versions of VS Code without such windows keep the previous lists.
- Run/Debug Configurations: the menu of the Run widget is now IntelliJ's, in one window above the status bar (under the widget with Islands+): pinned and recent configurations, then all of them by type, folded, and a search in everything. The row under the mouse has Run, Debug (not for a database script), Stop when it runs, and ⋮ with Edit…, Delete… and Pin (also right-click, → and Enter, F4, Delete). Versions of VS Code without such windows keep the previous list.
- Project: the menu of the project name is now IntelliJ's, in one window above the status bar (under the name with Islands+): search, foldable Open Projects and Recent Projects with the colored initials of each project, and a button (or the Delete key) that takes a project out of the recent ones. Versions of VS Code without such windows keep the previous list.
- Run/Debug Configurations: changes not saved yet stay when another tab is shown, or when Edit… is chosen in the menu for another configuration.
- Git choices are made in dialogs like IntelliJ's: Reset shows its four modes with what each one does (Mixed at first; the dialog is the only confirmation, also for Hard), New Changelist asks the name and Set active together, Move to Another Changelist takes an existing changelist or the name of a new one, and Push Commits has the choice of the remote when there are several and the branch follows none. Versions of VS Code without such windows keep the previous lists.
- Confirmations (delete, rollback, force push, drop or undo a commit, unsafe SQL and others) are asked in a dialog like IntelliJ's, with buttons named after the action. When what is lost cannot be taken back, Enter cancels and the action has to be chosen, except for Rollback, which Enter confirms as in IntelliJ. Versions of VS Code without such windows keep its own dialog.
- Names (new file or directory, rename, copy, branch, tag, revision, changelist, Maven goal, data source folder) are asked in a dialog like IntelliJ's, in the middle of the window, with the error under the field. New Branch has the Checkout branch box: unchecked, the branch is created and you stay on yours. Versions of VS Code without such windows keep the input box.
- Branches: the menu of the branch name is now IntelliJ's, in one window above the status bar (under the name with Islands+): search, foldable Recent, Local and Remote groups, incoming and outgoing commits, and the actions of a branch in a submenu (click, right-click, Enter or →). Deleting a remote branch deletes the one chosen, after a confirmation. Versions of VS Code without such windows keep the previous lists.

## 0.13.6

- Editor tabs: the tab you work in is blue again, like IntelliJ's, and the selected tab of the other groups is gray. The new interface of VS Code ignored these colors of the theme.
- Project: Select Opened File (the target) puts the file in the middle of the list, not at its edge.
- Change bars: the popup now looks and opens like IntelliJ's: under the changed lines, a short bar of buttons, then the former code in its frame. It opens at once, without waiting for the other extensions, and the text no longer jumps when a bar is clicked.
- Search Everywhere, Usages and Push Commits: when the computer was too busy to open the window in time, VS Code's former list replaced it until the next restart. It now does so for that time only, and extensions blocked for a moment no longer count as a failure.

## 0.13.5

- Search Everywhere: with a text typed, Recent Files puts the names that match best first (`UDC` finds `UserDetailController` before `audit-documents.component`), then the last opened. Recent files that only have the letters inside words come after the classes and files that match better.

## 0.13.4

- Push… opens IntelliJ's Push Commits window: the commits about to be sent, the files and message of each, and the diff of a file with a click. Cancel, Force Push (with lease) and Push are in the window.
- Push…: commits that the remote already has in another branch are marked, and those only on the remote branch are listed, with whether your branch has the same change. A force push stops when the branch has changed since the window was opened.
- Usages (Ctrl/Cmd+click, Show Usages) and Choose Declaration open in a window like Search Everywhere's: code in its colors, test code on green, a filter, imports behind their own row.
- Versions of VS Code without such windows keep the previous lists.

## 0.13.3

- Commit: a deleted file can be committed again after Undo Commit, or after `git rm`. It failed with "pathspec did not match any files" and nothing was committed.
- Commit: a renamed file left unchecked after Undo Commit is left out whole. The commit deleted its former name without saying so. Rollback of a renamed file gives the former one back.

## 0.13.2

- Maven: `test` no longer answers "No tests in…" when the modules are beside the parent project, or when the tests are inherited. Maven runs the command as asked, and the Tests tab shows what it ran. Profiles, options and `clean test` work too.
- Tests tab: tests no longer end with "Maven exited with code 1" when `@BeforeAll` fails (its error is shown), when the reports use `@DisplayName`, or when the build leaves their class out.
- Tests tab: inherited tests are listed. When the command fails without a failed test, the tab says so and shows the output.

## 0.13.1

- Search Everywhere: the first letters typed right after double Shift are no longer lost while the window opens.
- Tests tab, rebuilt after IntelliJ's: it opens when the run starts, with the output of the command and the results of each class as it ends. The terminal stays hidden. A header counts and times the tests, with a progress bar.
- Tests tab, new buttons: Toggle Auto-Test (runs again when a file is saved), Show Passed, Show Ignored, Sort By, Expand All, Collapse All, Previous and Next Failed Test, Test History; beside the output, Up and Down the Stack Trace, Soft-Wrap, Scroll to the End and Clear All.
- Tests tab: stack traces have links to the files, and the frames of the JDK and of the test libraries are folded. When the code does not compile, the first error is shown, with a link to its line.
- Tests tab: when Maven writes no report, the results are read from its output.
- Maven: `test`, from the Maven window or the Run widget, shows its results in the Tests tab. With other goals or options, it runs in the terminal as before.

## 0.13.0

- Search Everywhere (double Shift), Go to Class, Go to File, Go to Symbol and Find Action open in a window that looks like IntelliJ's popup, with the same results as before. Test files are on a green background, the letters found are highlighted and the tabs can be clicked. Shift+Enter opens beside.
- When VS Code cannot open this window (before 1.113, or `workbench.editor.useModal` set to `off`, or any failure), the previous popup takes its place by itself.

## 0.12.3

- Project and Commit: test files are on a green background, like in IntelliJ. In Project, test folders are too. The color is `unintellij.testFileBackground`.

## 0.12.2

- Project view: Run All Tests and Debug All Tests, in the menu of a project, a module, a folder, a package or a test file. In a Maven project with several modules, the modules they depend on are built first, without installing anything.
- New Tests tab in the bottom panel: each test by module and class, with its result and time. A click shows its error, with the expected and actual values. Buttons: Rerun, Rerun Failed Tests, Stop and Show only failures.
- Tests: a double click on a failed test opens the file on the line that failed. The line is highlighted with its error until you change it or run the test again.

## 0.12.1

- Project view and Git: when a file you create or paste is ignored by Git, a message says which rule does it, with its file and line. Add Anyway adds the file, Open Rule goes to the line.
- Project view: Add to Git, in the menu of unversioned and ignored files.
- Project view: a click on a folder only selects it. Its arrow or a double click opens and closes it.
- Show Usages (Ctrl+click on a declaration): the imports come last, behind "Show N imports". A class used in one place opens there directly.

## 0.12.0

- Run/Debug Configurations: a new type, Database Script, runs a `.sql` file on the data source of your choice, or on one asked at each run. Edit Configurations… › + now offers npm and Database Script. A script that empties or drops tables asks first, naming the database.
- Database: statements executed together share one tab of the Services view, one per file, instead of one tab each. It has the log of what ran and the rows of each query; running the file again takes the place of its tab.
- Database: `UPDATE` and `DELETE` without `WHERE` are confirmed once for all the selected statements, before the first one runs.
- Services: a middle click closes a results tab.

## 0.11.2

- Search Everywhere: a line of code selected before double Shift is found much faster. The search sometimes went through dependencies and build output although the text was in the project, and it waited for the language servers first.
- Search Everywhere: from a diff, the first result is the selected code itself, in its file. Enter opens the file on that line.

## 0.11.1

- Project view: Expand All can be stopped. Its button becomes Stop while it runs; Collapse All or closing a folder stops it too. The folders show as they are read, and it is faster.
- Project view: rows were sometimes missing until a scroll when the view came back after the side bar had been closed.

## 0.11.0

- Change bars: a click on a bar opens IntelliJ's popup instead of VS Code's inline diff. It shows the lines of the last commit over the current ones, in IntelliJ's colors: replaced words in blue, new words in green, removed words in gray. Buttons: Previous, Next, Rollback, Show Diff and Copy. Ctrl+Alt+Shift+Down / Up open it on the next or previous change.
- Change bars no longer fade or disappear after Undo Commit, or after a commit refused by a hook: the changes stayed in Git's staging area, which VS Code treats apart. Bars of staged changes now have the same color as the others.

## 0.10.0

- Git log: select several commits (Shift+click, Shift+Up / Down, Ctrl+click), then right-click › Squash Commits… makes one commit of them, with their messages joined and editable. Cherry-Pick works on several commits too.
- Git log: Edit Commit Message (F2 or Shift+F6), on the last commit or an older one.
- Git log: Undo Commit takes any commit of the branch back: its changes return to your local changes and its message to the Commit box; the later commits are kept.
- **Changed:** Drop Commit now removes a commit together with its changes, like IntelliJ, after a warning. To keep the changes, as Drop Commit did until now, use Undo Commit.
- Database view: the mouse wheel did not always scroll when the pointer was moving.

## 0.9.10

- Project view: a click selects a file and leaves the keyboard in the list, so you can rename or copy it right away; a double click or Enter opens it, like IntelliJ.
- Commit: a diff opens only with a double click or Enter. Once one is on screen, it follows the file you click, check or uncheck, and the arrow keys; the keyboard stays in the list.
- Commit: the arrow keys go on working after a click on a checkbox.

## 0.9.9

- The Project view is back at startup: VS Code opens the Explorer every time it starts, whatever was showing. UnIntelliJ now opens again the tool window you left (Project, Commit, Database or Maven), and the Project view for a project opened for the first time.

## 0.9.8

- Project view: a click on a file, or opening a folder, could be ignored while the tree was being read again (after a file was created or deleted).

## 0.9.7

- Project view: the first click on a file or a folder did nothing when the keyboard was elsewhere (in an editor, the terminal…).
- Project view: it could stay empty, with no message, when a file was created or deleted before the view was first opened (a build or a watcher running at startup). The refresh button did nothing either.
- New Marketplace page: animated captures of the main features, and a section showing what Islands+ changes.

## 0.9.6

- Git: a status bar indicator shows how many unused imports the files you changed contain ("3 unused imports"), and a click lists those files so you can clean them. It reads what the language servers already found, so it costs nothing while you work; the servers only work when you click. Only the unused imports are deleted: nothing is sorted or rewritten, and a file with unsaved changes of yours is left unsaved. The Java server reports every changed file; the TypeScript and Angular servers only the ones that are open.
- Commit: before committing, UnIntelliJ warns about the errors, warnings and unused code (unused imports…) that the language servers report in the files being committed, like IntelliJ's "Analyze code" (Review / Commit Anyway / Cancel). It only reads what they already found, so it costs nothing; a server that checks open files only (TypeScript, Angular) reports the files you have open. Turn it off with "Analyze code before commit" in Settings › Version Control › Git.

## 0.9.5

- Project view: when the tree cannot be read, the view says so instead of staying empty, and the error is written to the UnIntelliJ output (errors of the page itself too).
- Project view: the list could stay empty when a file or folder had a name that every JavaScript object already has (`constructor`, `valueOf`, `toString`…). Such names now get their icon like any other.
- Project and Database views: moving the selection with the arrow keys no longer leaves the previous row highlighted. The mouse pointer stayed on it and its hover highlight showed next to the selected row; the hover is hidden while you use the keyboard and comes back when the mouse moves.

## 0.9.4

- Project view: UnIntelliJ now draws the tree itself instead of using VS Code's tree view, so a selected file keeps its Git color (untracked in red, added in green…) with or without Islands+. Folders that hold changes take the color of the most important one, files and folders Git ignores are dimmed, and long names scroll sideways with the selection spanning the whole width. Modes, menu, shortcuts, clipboard (also to Finder / File Explorer), drag and drop to move files, Expand / Collapse All and Select Opened File work as before; names no longer carry the small status letter VS Code added at the right.
- SQL files: the data source button at the top right is gone. The data source (with its database and schema) now shows at the top of the file, on a line you click to change it; it replaces the status bar item.
- Fixed the "Illegal value for `line`" errors listed under Uncaught Errors in the extension's Runtime Status: they came from the recent locations list when an edit shortened the file under the caret (merge editor, SQL scripts rewritten by a tool).
- Fixed the "Cannot register configuration defaults for 'window.menuBarVisibility'" warning: VS Code never allowed an extension to set that setting, so it is no longer declared.
- Islands+: the script that copied the Git colors to selected rows (0.9.3) is gone, the Project view no longer needs it.

## 0.9.3

- Branch widget: back to a single block (branch name, ↙ incoming and ↗ outgoing counts together), as before 0.9.1. A status bar entry has one color, so the counts are colored (blue incoming, green outgoing) with Islands+ only.
- Git conflicts, like IntelliJ: a merge, rebase, cherry-pick or revert that stops on conflicts is detected, with a warning (Resolve… / Abort). The branch widget turns into "Cherry-picking in <branch>" (or Merging, Rebasing, Reverting) with a green Continue and a red Abort next to it, in the status bar and in the title bar with Islands+. The Commit tool window lists the files in conflict apart under "Merge Conflicts", with a Resolve link. The Conflicts dialog shows what each side did to each file, with Accept Yours, Accept Theirs and Merge… (VS Code's merge editor); a file deleted on one side is removed or kept as chosen. Continue, Skip and Abort are also in the VCS Operations popup and the Command Palette.
- Git log: IntelliJ's Branches panel on the left (HEAD, local and remote branches in folders), with a search box (type to filter by name, Enter shows the first match), a click on a branch to show its commits, a width you can drag and a button to hide it. It replaces the Branch drop-down.
- Islands+: a selected file keeps its Git color in the Project view (untracked in red, added in green…). VS Code turned every selected name to the selection color; without Islands+ it can't be changed.

## 0.9.2

- Extension packs: EditorConfig is no longer in the Java and Web packs (it does nothing without a `.editorconfig` file); the C# / .NET pack keeps it.

## 0.9.1

- Branch widget: the ↙ incoming (blue) and ↗ outgoing (green) counts are their own colored status bar entries, in the normal status bar too (before, only Islands+ colored them in the title bar).

## 0.9.0

- UnIntelliJ is published on the Visual Studio Marketplace: every release is published there by the Release workflow, and VS Code updates it by itself.
- Extension packs: the recommended extensions are grouped in packs, Java, Web and C# / .NET. When the project has files a pack is for, UnIntelliJ offers to install the whole pack with one click (the checkbox list and "Don't Ask Again" are gone: *Not Now* asks again at the next start, and a project without Java files never offers the Java pack). *UnIntelliJ: Extension Packs…* and Settings › Plugins list every pack and install it on demand. The C# pack uses the open-source C# extension, not C# Dev Kit (sign-in and Visual Studio license). EditorConfig joins every pack.
- PDF viewer: `.pdf` files open in the editor in UnIntelliJ's own viewer, entirely local (pdf.js is bundled, the page cannot reach the network). No toolbar: two-finger scroll, trackpad pinch or Ctrl + wheel zoom around the pointer, `Ctrl`/`⌘` `+` `-` `0`, search with `Ctrl+F` / `⌘F` (match count, highlights, next / previous), links, text selection and copy, password-protected files, and the file is reloaded at the same place when it changes on disk. It takes over from VS Code's own PDF preview through `workbench.editorAssociations` (*Reopen Editor With…* gives it back).

## 0.8.1

- Activating UnIntelliJ gives the whole IntelliJ look by itself: Islands theme, New UI file and product icons. A theme or icon theme you had chosen yourself is replaced (no more question), remembered, and given back when UnIntelliJ is uninstalled.
- Branch widget: the three Update / Push / Fetch icons are gone. Click the branch to open the popup with those actions; incoming (↙) and outgoing (↗) commit counts show right after the branch name only when there are some.
- Islands+: the Project button is the first of the left stripe, as in IntelliJ. Without Islands+, VS Code lists an extension's buttons after its own and gives extensions no way to change that: drag Project to the top once and VS Code remembers it.
- Islands+: the run configuration widgets in the title bar sit a little further from VS Code's own buttons.
- Islands+ is off by default. UnIntelliJ offers it once, explaining that it modifies VS Code's `workbench.html` and that VS Code may then say once that its installation "appears to be corrupt" (it is not; a full restart clears the notice). Accept to turn it on, or turn it on later in Settings › Appearance. The same explanation is in the README and the setting's description. Installs that had it applied by the previous default have it removed.
- Uninstalling UnIntelliJ gives back VS Code's own Source Control views (Source Control, Repositories, Graph), which it had hidden to show its Commit tool window: the Source Control side bar is no longer left empty.
- Commit tool window: unversioned files are red (IntelliJ's color) in any theme; most VS Code themes made them green.
- Commit tool window: files are no longer checked by themselves when they are added or modified; check what goes into the commit.
- Database tool window: it is now a panel of its own, so IntelliJ's speed search is typed into a box at the top left that shows what you type (Backspace edits it, Esc removes it, Up / Down jump between matches). Same tree as before: data source folders and drag and drop, databases and schemas, the right-click menu, double-click or Enter to open a table. Open nodes are remembered per workspace.
- Database tool window: nested nodes are indented and the expand arrows line up (the indent was lost). Double-click on a table opens its data; on a data source, database, schema or folder (tables, views…) it expands or collapses it; the arrow and the Left / Right keys still work.
- Data Sources: a duplicated source keeps the stored password of the original (copied inside the keychain, never shown or written to a file). The Password field follows the dark theme.
- Table editor: clicking a row no longer scrolls the grid back to the top, and the selected row stays selected when a sort or filter moves it (by its primary key, else by all its values).
- Table editor: the column header has its own background, so the rows no longer show through it while scrolling.
- Table editor: Delete and Backspace no longer empty the selected cell (they could erase a value after clearing a typed search). Edit the cell (Enter, F2, double-click) to change it; "Set NULL" is in its editor.
- Table editor: double-click on a cell opens its editor (it did not work: the grid was redrawn between the two clicks). Ctrl+C / ⌘C copies the selected cell, or the selected rows, instead of the whole table.
- Table editor: the WHERE and ORDER BY boxes suggest column names and keywords while you type (Ctrl+Space forces the list; Enter or Tab accepts, Esc closes). A small arrow at the right of each column name sorts by that column: click for ascending, again for descending, again to remove; Shift adds it to the sort. The ORDER BY box is filled and stays editable.

## 0.8.0

- Project index, like IntelliJ's: the files of the project and the declarations they contain (classes, interfaces, enums, methods, fields, properties, constants, functions) in Java, Kotlin, TypeScript/JavaScript, C#, Go, Swift and Python. Built in the background when a workspace is first opened ("Indexing…" in the status bar), in a separate thread so typing never waits; saved in VS Code's storage for the workspace (never in the workspace), loaded at once the next time, then checked against the disk so only files changed meanwhile are read again. Created, modified, deleted and moved files and folders update it as they change, and the workspace is checked again when the window gets the focus back. Files excluded from Search Everywhere (build output, node_modules, files.exclude, search.exclude) are not indexed.
- Search Everywhere searches the index: files, classes and symbols come at once, abbreviations (`USvc`) work on the whole project, and Java classes and methods are found without the Java extension (or in Lightweight mode). Language servers only add libraries ("Include non-project items") and other languages. While the index is being built, a row says results may be incomplete.
- Invalidate Caches… (Find Action): deletes the project index and builds it again.
- Replaces the file list saved by 0.7.2 (its file is deleted).

## 0.7.3

- Git tool window: the log opens on the current branch (HEAD), like IntelliJ; the Branch filter also lists remote branches (origin/…), to see a branch as it is on the remote.
- Commit tool window: Shift+Up / Shift+Down extend the selection over any number of files (it stopped at two), and the list scrolls to keep the selected row visible.
- Editor: TODO and FIXME comments in IntelliJ's TODO color (blue in Islands Light, green in Islands Dark), italic, marked in the scrollbar; in Java, TypeScript, HTML, XML, SQL, YAML, properties, Python and more, not in strings.
- Islands themes: occurrence highlights are translucent, IntelliJ's colors on the editor background: a selected word no longer looks like its highlighted occurrences.
- Search Everywhere: remembered results and the file list saved by the previous session are checked on disk before being offered.

## 0.7.2

- Search Everywhere remembers what you choose, like IntelliJ: the file, class, symbol, action or text line picked for a text comes first the next time you type that text (or the beginning of it), more often and more recently chosen first. It shows at once, before the language server answers. Kept per workspace; renamed files follow, deleted ones are forgotten.
- Search Everywhere is faster: workspace symbols stay in memory between searches (shown at once, asked again behind when files changed, the list updated if they differ), and the project's file list is saved, so the first search after starting VS Code does not wait for it; new files are listed as soon as the list is rebuilt behind, without blocking.

## 0.7.1

- Database › Data Sources › H2: Detect button. It proposes the H2 URLs of the workspace's Spring configuration (application*.properties / .yml) and persistence.xml (relative files made absolute, with AUTO_SERVER=TRUE to share them with the running application), its .mv.db database files and the H2 servers listening on ports 9092–9099; one click fills the URL (and the user). In-memory databases are listed with how to make them reachable.
- H2: a URL to a database that does not exist now fails instead of creating an empty one (IFEXISTS=TRUE, unless the URL sets it), so Test Connection no longer succeeds on a wrong path.

## 0.7.0

- Database: H2 data sources. In Data Sources, choose the H2 driver and give the JDBC URL (`jdbc:h2:~/test`, `jdbc:h2:file:/path/db;AUTO_SERVER=TRUE`, `jdbc:h2:tcp://localhost:9092/~/test`); the tree (schemas, tables, views, columns, keys, indexes, routines, sequences), SQL consoles and files, completion, results, the table editor (also for tables without a primary key), transactions and Cancel work as with PostgreSQL. H2 runs through Java (JAVA_HOME, Java's settings or Red Hat Java's runtime) with the H2 driver of the Maven or Gradle cache, the newest one found; without one, UnIntelliJ offers to download it from Maven Central.
- Project view: Copy and Cut also put the files on the system clipboard as files, so they paste in Finder or File Explorer (Cut moves them there on Windows); the paths still paste as text in an editor.

## 0.6.21

- Project view: the arrow keys (and Page Up / Page Down, Home / End) move the selection, like IntelliJ; the row clicked first no longer stays selected. A multiple selection keeps VS Code's behavior.

## 0.6.20

- Ctrl+click / Show Usages: IntelliJ's usages popup, drawn in the window under the caret (with Islands+): "Usages of X in Project Files" and the count, each usage's line of code in the editor's colors (theme, semantic colors) with the usage marked, the file name and line number on the right, test code on a green background. Typing filters the list (speed search), Enter opens, Shift+Enter opens to the side, Escape closes. Without Islands+, the list at the top shows the file icons, `File.java 12` and the test usages apart under "Test code".
- Java: the file is no longer renamed at each letter typed while renaming a class (Red Hat Java's clean-ups at each save are off by default, `java.saveActions.cleanup`; IntelliJ renames the file with Rename, Shift+F6).
- Search Everywhere, Recent Files and Recent Locations: renamed or moved files follow, deleted ones and their folders' files disappear, and files missing at startup are forgotten.
- Project view: renaming a file or folder by changing only the case of its name (`notes` → `Notes`) works.
- Islands+: updates are applied without the window keeping the previous styles.

## 0.6.19

- Project view: Cut, Copy and Paste files and folders (Ctrl+X / Ctrl+C / Ctrl+V, Cmd on macOS, and the context menu). Pasting a single copied file asks for its name, like IntelliJ's Copy dialog, so Ctrl+C then Ctrl+V duplicates it next to the original; the copy opens in the editor. Cut files are moved, and the language (TypeScript…) offers to update the imports. The paths also go to the clipboard as text.
- Project view and the other trees: long names are no longer cut; they scroll sideways with the trackpad or Shift+wheel (`workbench.list.horizontalScrolling` on by default).

## 0.6.18

- Dialogs: UnIntelliJ offers once to show confirmations (Delete…) in IntelliJ-style dialogs drawn in the window instead of the system ones (`window.dialogStyle`, written only if accepted; VS Code does not let extensions change it by default).
- Project view: the Delete confirmation reads like IntelliJ's (`Delete file "A.java"?`, `Delete 2 directories and 3 files?`), and deleting works again with VS Code in French.

## 0.6.17

- Keymap (Windows): Alt+Left / Alt+Right go Back / Forward to the previous cursor positions, in the same file or across files, instead of switching tabs (Ctrl+Alt+Left/Right is often taken by graphics drivers). Tabs switch with Ctrl+PageUp / Ctrl+PageDown. The terminal keeps Alt+Left/Right.

## 0.6.16

- Git log: the changed files of a commit show their New UI file icon, as in the Commit tool window.

## 0.6.15

- Commit: Amend can target an older commit, picked in a list (the last one by default). Only the checked files go into it, its message can be changed, the commits after it are kept and other local changes are left alone. If a later commit conflicts, everything is undone. Pushed commits ask for confirmation (force push needed).
- Git log: Drop Commit removes a commit from the branch and puts its changes back in the local changes, the commits after it kept; undone if later commits depend on it.
- Git log: the Git tool window is in the bottom panel, where the log has the width it needs.

## 0.6.14

- Project view: the eye shows or hides the files hidden from the project (`files.exclude`, globs such as `**/*.class` included), remembered per project. With them shown, Select Opened File (the target) also finds hidden files; with them hidden, it says the file is hidden and offers to show them.
- Project view: Expand All and Collapse All act on the selected folder and everything in it (a file's folder), else on the whole tree. Expand All does not open dependencies and build output (`node_modules`, `target`, `dist`…).

## 0.6.13

- No more extension suggestions from VS Code itself (Spring Boot Extension Pack from VMware for `application.properties`, the whole Java pack for `pom.xml`…): UnIntelliJ sets `extensions.ignoreRecommendations` by default and offers only what it needs.
- Test Runner for Java is offered with Language Support for Java and Debugger for Java, and listed in Settings › Plugins.
- Run / Debug Context Configuration (Ctrl+Shift+F10 / Ctrl+Shift+F9, macOS ⌃⇧R / ⌃⇧D): runs the test at the caret (else its class or file), else the file's main class, package.json script or Eclipse launch; elsewhere the selected run configuration. Java tests go through Test Runner for Java when installed.
- Project view: Select Opened File (the target) works for every file on Windows, also files opened from Java's Ctrl+click or searches (their path came with a differently cased drive letter, and nothing happened).

## 0.6.12

- Ctrl+click on a declaration (and Ctrl+B, Show Usages Ctrl+Alt+F7) shows IntelliJ's usages popup instead of VS Code's peek view: each usage with its file icon, its line of code and `file:line`; type to filter, Enter opens, the button opens to the side. With several declarations, a Choose Declaration list. Works without Islands+ (through the default of `editor.gotoLocation.alternativeDefinitionCommand`, which your own value overrides).
- Angular without Angular Language Service: Ctrl+click on a component tag, a directive attribute or a pipe in a template goes to its class, on an input / output to the component's member, on a name in a binding, event or `{{ }}` to the member of the template's component; usages of a component, field or method include its uses in templates. Steps aside when Angular Language Service is installed, which is now also offered when a `package.json` uses `@angular` (not only with `angular.json`).
- File icons: test files (`*.spec.ts`, `*.test.ts`, and JavaScript) show IntelliJ's test mark; CSS uses JetBrains' new purple icon, no longer close to TypeScript's.
- Search Everywhere (double Shift) reopens with the last search when nothing is selected in the editor (for an hour).
- Commit: tracked files in a folder a `.gitignore` ignores are committed like the others (`git add` refused the whole commit with "Failed to execute git").
- Git errors show git's own reason (and what to do for a hook, a missing user name / email, `index.lock`, signing, long Windows paths) instead of "Failed to execute git", with Show Details and Show Git Output.
- Islands+: an UnIntelliJ update now also updates Islands+ in VS Code (until now, its fixes only reached it after a VS Code update), then offers to reload the window.

## 0.6.11

- Commit tool window: clicking a file no longer scrolls the list back to the top (nor does a refresh).
- Commit tool window: clicking a changelist header (Changes, Unversioned Files…) selects all its changes, like IntelliJ — Rollback then reverts them all at once, also from the header's context menu. Ctrl+click on another header adds its changes. The arrow or a double-click expands / collapses it.

## 0.6.10

- Recommended extensions for Ctrl+click (go to declaration) and completion: when a project opens, UnIntelliJ offers the missing ones its files need — Language Support for Java and Debugger for Java (Java / Maven / Gradle), XML by Red Hat (`.xml`), CSS Navigation (`.html`, `.css`, `.scss`, `.less`: Ctrl+click on a class or id goes to its selector) and Angular Language Service (`angular.json`). Choose… / Not Now / Don't Ask Again, then checkboxes; nothing is installed without your choice. Also with the command Install Recommended Extensions…, and listed in Settings › Plugins.
- Search Everywhere: when the All tab finds no file, class or symbol, it searches the files' text and shows the matching lines in a Text section. Several words match glued or separated by spaces, `-`, `_` or `.` (`lien header` finds `lien-header`, `lien_header`, `lienHeader`), there and in the Text tab.

## 0.6.9

- Database tool window: data source folders, nested to any depth. Right-click a data source › Move to Folder…, or drag it onto a folder; ⋯ › New Data Source Folder… creates one (`a/b` for a folder b in a folder a). A folder can be dragged, renamed or removed (its data sources move up). The folder is also editable in Data Sources (Folder: `a/b`).
- Islands+ title bar: long branch names are shortened with `…` like IntelliJ (full name in the tooltip and the branches popup); the project and branch widgets never wrap and sit after VS Code's menu on Windows / Linux; the run widget sits next to VS Code's own title bar buttons on the right.

## 0.6.8

- Commit tool window, branch widget and Git log show the workspace's repository: opening a file from another Git repository (or from outside Git) no longer switches them to it (they showed its branch and no changes). With several repositories in the workspace, they still follow the active file among them.

## 0.6.7

- Search Everywhere: words separated by spaces may also name a parent directory, in any order — `bridge application.properties` or `application.properties bridge` finds the `application.properties` of the `bridge` project only. Files whose name matches all the words still come first (`user service` → `user.service.ts`).

## 0.6.6

- Eclipse launch configurations: a `.launch` file shows `▶ Run` and `Debug` above `<launchConfiguration>` (and the same two buttons at the top right of the editor), plus a green ▶ in the gutter. They run it the same way as the Run widget (selected there, Stop and rerun work).
- Run Java without the Java extensions: when Debugger for Java is missing, Eclipse Java / Spring Boot launches and the gutter ▶ on `main` use UnIntelliJ's own launcher — Maven compiles the module (with the modules it depends on, `-pl … -am`) and writes its runtime classpath, then `java` runs the main class with the launch's VM / program arguments, environment, working directory and Spring profile. Output in the Run panel, Stop (or Ctrl+C) ends the application. Debug starts it with the debug port 5005 open (attach a debugger there, e.g. Eclipse's Remote Java Application); breakpoints in VS Code still need Debugger for Java.
- Spring Boot Tools is no longer recommended (heavy, often blocked; UnIntelliJ completes `application.properties` itself): removed from the Java extensions prompt, and from Settings › Plugins unless installed.

## 0.6.5

- Database tool window: speed search like IntelliJ — with a node selected, type letters: the matching letters of the visible nodes are highlighted and the first match is selected (`gtsbi` or `truc` find `t_gts_bitrucmuche`). Up / Down go to the previous / next match, Backspace removes a letter, Escape or a click ends the search.
- Database tool window: a double-click on a table opens its data without expanding it; only the arrow (or Right) expands it. Loaded nodes are kept until Refresh.
- Table editor: typing searches the columns by name — the cursor jumps to the matching column and its letters are highlighted in the header (Up / Down: previous / next match, Escape ends). Editing a cell starts with Enter, F2 or a double-click.
- Search Everywhere: a space stands for a separator, so `historique component` finds `historique.component.ts`.

## 0.6.4

- Maven goals, Eclipse Maven / JUnit launches, gutter ▶ for Java tests and `spring-boot:run` now write their command for the shell of the terminal profile: PowerShell and Command Prompt use `.\mvnw.cmd` / `mvn`, Git Bash on Windows uses `./mvnw.cmd` / `mvn.cmd` (it used to get PowerShell's `.\mvnw.cmd`). Arguments PowerShell would split (`-Drevision=1.2`, `-Pdev,local`) are quoted.

## 0.6.3

- Data Sources window: data sources can be reordered — drag them in the list, or use Move Up / Move Down (Alt+↑ / Alt+↓). The Database tool window follows that order.
- Data sources are now kept in `~/.unintellij/data-sources.json` (passwords stay in the system keychain): every VS Code window and profile shares them, and reinstalling UnIntelliJ keeps them. Existing data sources move there automatically.

## 0.6.2

- Java extensions: an extension that is installed but disabled in the window (in the Extensions view, in another VS Code profile, or by the organization's policy) is no longer offered for installation again: UnIntelliJ says it is disabled and opens the list of disabled extensions. Search Everywhere says the same instead of "Java support is not installed".

## 0.6.1

- Table editor: table data can be edited in place, like IntelliJ. Click a cell, then double-click, Enter, F2 or just type to edit it; the editor fits the column type: text and JSON (Shift+Enter for a new line, invalid JSON / numbers outlined), true / false and enum values in a list, dates, timestamps and times with a date picker (month navigation, hours / minutes / seconds, Today / Now). Delete sets NULL. Add Row (⌘N / Alt+Insert) and Delete Row (⌘⌫ / Ctrl+Y) from the toolbar or the row header; Revert Selected (⌥⌘Z / Ctrl+Alt+Z).
- Nothing is written until **Submit** (⌘↩ / Ctrl+Enter): modified cells, added and deleted rows stay highlighted, then everything is written in one transaction (all or nothing; a row changed meanwhile by someone else cancels it). Errors keep the changes pending. Reloading, filtering or changing page with pending changes asks first. Views and read-only data sources are not editable; tables without a primary key are updated by `ctid`.
- Table data shows PostgreSQL's own text of each value (time stamps are no longer shifted to UTC).

## 0.6.0

- Spring Boot `application.properties` / `application.yml` without Spring Boot Tools (whose VMware publisher some companies block): completion of keys (nested keys in YAML) and of their values, documentation on hover, Ctrl+click to the field of the `@ConfigurationProperties` class. Keys come from the Spring metadata of the project's classpath (given by Language Support for Java); turned off when Spring Boot Tools is installed.
- Publisher is now **TomFregonese**: the extension id becomes `TomFregonese.UnIntelliJ`. On first start it uninstalls the old `unintellij.unintellij` copy and asks to reload. Settings and keybindings are kept; database connections, saved passwords and "Don't Ask Again" choices belonged to the old id and must be set again; Islands+ must be enabled again.
- Java extensions installer: an extension that fails to install no longer stops the others; VS Code's reason is shown, with **Download .vsix** (Open VSX page) and **Install from VSIX…** to install it by hand.
- Windows keymap: Ctrl+W closes the tab everywhere, code editors included (it was IntelliJ's Extend Selection there). Extend / Shrink Selection move to Shift+Alt+→ / ← (VS Code's own shortcuts, so Ctrl+Shift+W closes the window again); Ctrl+F4 still closes the tab.

## 0.5.2

- Search Everywhere finds Java methods (with their class; opening goes to the declaration): `java.symbols.includeSourceMethodDeclarations` is on by default.
- Java language server state: Search Everywhere says when Java support is missing, still loading or in Lightweight mode (where classes and methods are not indexed and Ctrl+click does not reach other classes), with the fix one click away; a notification says so once if Java stays in Lightweight mode.

## 0.5.1

- Git branches popup: opens even when a branch points to a commit missing from the repository (incomplete copy of a project); such branches are left out, with a warning naming them.

## 0.5.0

- Search Everywhere: build output and dependencies (`*.class`, `*.jar`, `target/`, `build/`, `out/`, `dist/`, `node_modules/`) are non-project items, hidden by default. When the project has no match, non-project items are searched automatically (like IntelliJ); a last row includes them on demand and a **More** row loads more results.
- Branch widget always shown: **Version Control** when no Git repository is found, with Open / Create / Clone repository and the Git output. A repository in a parent folder of the project is now opened automatically (`git.openRepositoryInParentFolders` default). The widget no longer misses a repository that finishes loading late (it also refreshes when the window gets focus) and logs what Git reports when it has no branch to show.
- Project widget (IntelliJ's project name next to the branch): always shown, in the title bar with Islands+ and next to the branch in the status bar otherwise. Its popup lists the projects open in other windows (choosing one brings its window to the front) and VS Code's recent projects, plus Open… and Clone Repository….
- New setting **Open project in** (Settings › Appearance & Behavior › System Settings): new window (default), current window or ask.
- Islands+: the project and branch popups open under their widget, on the left, like IntelliJ (other popups stay centered).
- Islands+: title bar widgets take mouse clicks again (they were under VS Code's drag area) and leave room for the macOS window buttons.

## 0.4.1

- Database: checking or unchecking a database or schema applies at once, no OK needed (click outside to close).
- Database: double-click a table to open its data in an editor tab, like IntelliJ's table editor; the inline Open Table Data button is gone (still in the right-click menu).
- Empty window: VS Code's Welcome page with recent projects is back; inside a project, no welcome page, only the shortcut hints.

## 0.4.0

- IntelliJ-like settings and the Islands Dark theme are VS Code defaults: they apply while UnIntelliJ is enabled and go away when it is disabled or uninstalled. Values you set yourself (including with the former "Apply" button) are never changed.
- Islands+ is on by default, switches itself off while UnIntelliJ is disabled and is removed on uninstall.
- JetBrains Mono is installed automatically when missing; users with their own theme are asked once instead of having it replaced.
- Commit tool window: files sorted alphabetically by name.
- Database: data source › database › schema; choose the databases and schemas shown with checkboxes (right-click › Choose Databases… / Choose Schemas…); SQL files can target any database of the server.
- Maven tool window: profiles, projects and modules, Lifecycle, Plugins, Dependencies; double-click to run a goal, Execute Maven Goal, offline and skip-tests toggles, Maven wrapper; goals become temporary run configurations in the Run widget.
- Branch widget is a single block (branch, ↙/↗ counts, Update / Push / Fetch icons) that opens the Git popup, which now also has Fetch.
- Java projects: UnIntelliJ offers the official Java extensions (Red Hat Java, Java Debugger, optional Spring Boot Tools) with checkboxes, never an extension pack.
- Eclipse launch configurations (`*.launch`) in the Run widget: Java and Spring Boot applications, remote debug, Maven (m2e) and JUnit, with Eclipse variables resolved; nothing is written to the repository.
- Git tool window (log) moved to the left activity bar with IntelliJ's Git icon (Alt+9 / ⌘9); compact layout in the side bar.
- Icon themes are VS Code defaults too; an Islands theme you picked yourself is kept.

## 0.3.0

- Exact Islands Light / Dark colors from IntelliJ; JetBrains Mono installed for your account by the setup; IntelliJ font sizes.
- First-run setup (theme, fonts, settings), IntelliJ checkboxes in windows, solid change bars, change popup actions, IntelliJ diff titles.
- Branch widget (↗ outgoing / ↙ incoming, Update / Push / Fetch, background fetch).
- Run/Debug Configurations window; green ▶ in the gutter for scripts, Java and JS/TS tests, mains.
- Project tool window (Project / Packages / Files / Open / Changed), navigation bar, inspection widget, read-only lock.
- Commit: single click previews the diff, double click opens the file.
- PostgreSQL: data sources, Database tool window, SQL files and consoles, results panel.
- English by default, French in Settings › Appearance › Language.

## 0.2.0 — 2026-11-25

- **Commit tool window replaces VS Code's Source Control**: it lives in the Source Control container and VS Code's own Changes and Graph views are hidden (command to show them again). Alt+0 focuses it.
- **Reassign shortcuts** in Settings › Keymap (✎ then press the keys; Backspace resets): written to your keybindings.json, your own entries and comments are untouched.
- Colored IntelliJ symbol icons in Search Everywhere, File Structure and Structure; file type icons in the Commit tool window; tool window icons in Recent Files.
- IntelliJ-like preset: continuous autosave, file names keep their VCS color when they contain errors.
- Islands+ deletes its safety copies when disabled.
- Fixed: the extension failed to activate when bundling jsonc-parser's UMD build.

## 0.1.0 — 2026-11-25

- Project scaffold: esbuild bundle, lint, unit and integration tests, CI on Windows, macOS and Linux.
- Settings catalog (`unintellij.*`) generated from a single typed schema.
- Detection of optional integrations (Git, Java, Java debugger, Angular), logged to the **UnIntelliJ** output channel.
- **Islands Dark** and **Islands Light** color themes (workbench, TextMate and semantic token colors for TS, HTML/Angular, SCSS, Java, JSON, YAML, XML, Markdown), generated from typed palettes.
- Theme selection like IntelliJ: `unintellij.appearance.theme`, **Sync with OS** and preferred dark/light themes, kept in sync both ways with VS Code's theme settings. Switches to Islands on first activation.
- **UnIntelliJ (New UI)** file icon theme: IntelliJ New UI icons for files and special folders (test, resources, excluded…), light and dark variants.
- **UnIntelliJ (New UI)** product icon theme: activity bar, view actions, tree chevrons, debug toolbar, symbols, VCS actions, as a monochrome font derived from the New UI icons.
- Symbol icon colors (Outline, completion, breadcrumbs) taken from IntelliJ's node icons.
- Both icon themes are selected on first activation. Icons © JetBrains, Apache 2.0 — see `NOTICE`.
- IntelliJ **Windows** and **macOS** default keymaps (~105 actions: navigation, editing, refactoring, tool windows, VCS, run/debug, tabs), chosen by `unintellij.keymap.layout` (`auto` follows the OS). Tool window shortcuts toggle like IntelliJ. Any action can be disabled through `unintellij.keymap.disabledActions`. Reference in `docs/KEYMAP.md`.
- Commands: Next/Previous Method, Toggle Case, Update Project (merge or rebase per `unintellij.vcs.updateMethod`).
- **Search Everywhere** (double Shift) with All, Classes, Files, Symbols, Actions and Text tabs (Tab/Shift+Tab to switch, IntelliJ shortcuts switch tabs while open, double Shift again includes non-project items). IntelliJ-style matching (camel humps, `dir/name`, `:line`), New UI file icons, symbol icons, open-to-side buttons. Text search uses VS Code's bundled ripgrep.
- Go to Class / File / Symbol and Find Action open the matching tab; Find Action lists IntelliJ action names with shortcuts and toggleable options ("Soft-Wraps: ON").
- **Recent Files** (Ctrl+E, again for edited only, with tool windows), **Recent Locations** (Ctrl+Shift+E) and **File Structure** (Ctrl+F12) popups.
- **Settings** window (Ctrl+Alt+S / ⌘,) modeled on IntelliJ: tree with search, OK/Cancel/Apply, modified markers. Pages: Appearance, System Settings, Keymap (layout, searchable shortcut list, enable/disable per action), Editor › General and Font, Version Control › Git, Tools › Search Everywhere, Plugins (optional integrations and their status).
- One-click **IntelliJ-like VS Code settings** preset (fonts, no minimap, ruler at 120, no rainbow brackets, autosave on focus loss…), with restore of previous values.
- **Structure** tool window (Alt+7): symbols of the active file with IntelliJ icons and colors, sort alphabetically, show/hide fields, autoscroll from source.
- **npm** tool window: scripts of every package.json (npm, yarn or pnpm detected), run or debug inline.
- **Run widget** (status bar): selected run configuration (npm scripts and launch.json), Run (Shift+F10), Debug (Shift+F9), Stop (Ctrl+F2), Run…/Debug… pickers (Alt+Shift+F10/F9). Rerunning stops the previous run.
- **Commit tool window** (Alt+0, Ctrl+K focuses the message): changes grouped by **changelists** (active one checked by default), Unversioned Files, check what to commit (the staging area is ignored, as in IntelliJ), Amend, Commit / Commit and Push, double-click for diff, native context menu (Show Diff, Jump to Source, Rollback, Move to Another Changelist, Add to VCS, changelist actions), IntelliJ status colors.
- **Branches popup** (status bar widget, Ctrl+Shift+`): Recent / Local / Remote branches with ↑↓ indicators; Checkout, New Branch from…, Checkout and Rebase, Compare, Merge, Rebase, Update, Push, Rename, Delete.
- **Push** dialog listing outgoing commits (Push / Force Push with lease, upstream set automatically), **VCS Operations** popup (Alt+`), Update Project with merge or rebase.
- **Git tool window** (Alt+9, bottom panel): log of all branches with a colored commit graph, ref labels, Branch / User / Date / text filters, file history (VCS Operations › Show History), commit details with changed files and diffs, native context menu (Copy Revision Number, Checkout Revision, New Branch, New Tag, Cherry-Pick, Revert Commit, Reset Current Branch to Here with Soft/Mixed/Hard/Keep).
- **Conflicts**: notification when a merge/rebase conflicts, Accept Yours / Accept Theirs (per file or all) or Merge… in the 3-way merge editor.
- **Islands+** (optional, off by default): rounded islands on the window frame, IntelliJ typography, rounded popups, and the project / branch / Run widgets moved to the title bar (hamburger main menu, no command center). Patches VS Code's workbench.html with a valid checksum, re-applies after VS Code updates, reverts exactly when disabled, and explains when the installation is read-only.
