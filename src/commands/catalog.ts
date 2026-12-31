/**
 * Every command UnIntelliJ contributes. package.json `contributes.commands` is generated from it.
 * Pure: no `vscode` import.
 */

export interface CommandDefinition {
  command: string;
  title: string;
  /** Hidden from the Command Palette (internal or context-only commands). */
  hidden?: boolean;
  /** Codicon/product icon shown in view toolbars, e.g. `$(play)`, or colored SVGs. */
  icon?: string | { light: string; dark: string };
}

export const COMMAND_CATEGORY = 'UnIntelliJ';

export const COMMANDS: readonly CommandDefinition[] = [
  // Navigation
  { command: 'unintellij.searchEverywhere', title: 'Search Everywhere' },
  { command: 'unintellij.findAction', title: 'Find Action…' },
  { command: 'unintellij.gotoClass', title: 'Go to Class…' },
  { command: 'unintellij.gotoFile', title: 'Go to File…' },
  { command: 'unintellij.gotoSymbol', title: 'Go to Symbol…' },
  { command: 'unintellij.recentFiles', title: 'Recent Files' },
  { command: 'unintellij.recentLocations', title: 'Recent Locations' },
  { command: 'unintellij.fileStructure', title: 'File Structure' },
  { command: 'unintellij.invalidateCaches', title: 'Invalidate Caches…' },
  { command: 'unintellij.searchEverywhere.text', title: 'Search Everywhere: Text' },
  { command: 'unintellij.searchEverywhere.type', title: 'Search Everywhere: Type a Letter', hidden: true },
  { command: 'unintellij.searchEverywhere.nextTab', title: 'Search Everywhere: Next Tab', hidden: true },
  { command: 'unintellij.searchEverywhere.previousTab', title: 'Search Everywhere: Previous Tab', hidden: true },
  // Editing
  { command: 'unintellij.nextMethod', title: 'Next Method' },
  { command: 'unintellij.previousMethod', title: 'Previous Method' },
  { command: 'unintellij.toggleCase', title: 'Toggle Case' },
  // Settings
  { command: 'unintellij.showSettings', title: 'Settings…' },
  { command: 'unintellij.showKeymapSettings', title: 'Settings: Keymap' },
  { command: 'unintellij.applyRecommendedSettings', title: 'Set Up IntelliJ-like Settings (Theme, Fonts)…' },
  // Run
  // Inspection widget (editor title, top right)
  { command: 'unintellij.inspection.ok', title: 'No Problems Found', icon: { light: 'media/inspections/ok-light.svg', dark: 'media/inspections/ok-dark.svg' }, hidden: true },
  { command: 'unintellij.inspection.warning', title: 'Warnings in This File', icon: { light: 'media/inspections/warning-light.svg', dark: 'media/inspections/warning-dark.svg' }, hidden: true },
  { command: 'unintellij.inspection.error', title: 'Errors in This File', icon: { light: 'media/inspections/error-light.svg', dark: 'media/inspections/error-dark.svg' }, hidden: true },
  // PDF viewer
  { command: 'unintellij.pdf.zoomIn', title: 'PDF: Zoom In', hidden: true },
  { command: 'unintellij.pdf.zoomOut', title: 'PDF: Zoom Out', hidden: true },
  { command: 'unintellij.pdf.actualSize', title: 'PDF: Actual Size', hidden: true },
  { command: 'unintellij.pdf.fitWidth', title: 'PDF: Fit Width', hidden: true },
  { command: 'unintellij.pdf.find', title: 'PDF: Find', hidden: true },
  { command: 'unintellij.toggleReadOnly', title: 'Toggle Read-Only Attribute' },
  // Database
  { command: 'unintellij.gotoDeclarationOrUsages', title: 'Go to Declaration or Usages' },
  { command: 'unintellij.showUsages', title: 'Show Usages' },
  { command: 'unintellij.extensionPacks', title: 'Extension Packs…' },
  { command: 'unintellij.installExtensionPack', title: 'Install Extension Pack', hidden: true },
  { command: 'unintellij.maven.reload', title: 'Reload All Maven Projects', icon: '$(refresh)' },
  { command: 'unintellij.maven.executeGoal', title: 'Execute Maven Goal…', icon: '$(terminal)' },
  { command: 'unintellij.maven.run', title: 'Run Maven Build', icon: '$(play)', hidden: true },
  { command: 'unintellij.maven.openPom', title: 'Open pom.xml', hidden: true },
  { command: 'unintellij.maven.click', title: 'Maven Tree Click', hidden: true },
  { command: 'unintellij.vcs.noRepository', title: 'Version Control (No Repository)', hidden: true },
  { command: 'unintellij.maven.toggleOffline', title: 'Work Offline', icon: '$(globe)' },
  { command: 'unintellij.maven.toggleOfflineOff', title: 'Work Offline (on: click to go online)', icon: '$(debug-disconnect)', hidden: true },
  { command: 'unintellij.maven.toggleSkipTests', title: 'Skip Tests', icon: '$(beaker)' },
  { command: 'unintellij.maven.toggleSkipTestsOff', title: 'Skip Tests (on: click to run tests)', icon: '$(beaker-stop)', hidden: true },
  { command: 'unintellij.run.refreshConfigurations', title: 'Refresh Run Configurations', hidden: true },
  { command: 'unintellij.database.addSource', title: 'Add Data Source…', icon: '$(add)' },
  { command: 'unintellij.database.editSources', title: 'Data Source Properties…', icon: '$(settings-gear)' },
  { command: 'unintellij.database.refresh', title: 'Refresh Database', icon: '$(refresh)' },
  { command: 'unintellij.database.disconnect', title: 'Disconnect', icon: '$(debug-disconnect)' },
  { command: 'unintellij.database.newConsole', title: 'New Query Console', icon: '$(terminal)' },
  { command: 'unintellij.database.chooseDatabases', title: 'Choose Databases…', icon: '$(checklist)' },
  { command: 'unintellij.database.chooseSchemas', title: 'Choose Schemas…', icon: '$(checklist)' },
  { command: 'unintellij.database.newFolder', title: 'New Data Source Folder…', icon: '$(new-folder)' },
  { command: 'unintellij.database.moveToFolder', title: 'Move to Folder…', hidden: true },
  { command: 'unintellij.database.renameFolder', title: 'Rename Folder…', hidden: true },
  { command: 'unintellij.database.removeFolder', title: 'Remove Folder (Keep Data Sources)', hidden: true },
  { command: 'unintellij.database.openTable', title: 'Open Table Data', icon: '$(table)', hidden: true },
  { command: 'unintellij.database.copyName', title: 'Copy Name', hidden: true },
  { command: 'unintellij.database.selectSource', title: 'Choose Data Source and Schema…', icon: '$(database)' },
  { command: 'unintellij.database.execute', title: 'Execute Statement', icon: '$(play)' },
  { command: 'unintellij.database.executeFile', title: 'Execute File' },
  { command: 'unintellij.database.cancel', title: 'Cancel Running Statement' },
  { command: 'unintellij.database.toggleAutoCommit', title: 'Toggle Auto-Commit' },
  { command: 'unintellij.database.commit', title: 'Commit Transaction' },
  { command: 'unintellij.database.rollback', title: 'Rollback Transaction' },
  // Project tool window
  { command: 'unintellij.project.selectMode', title: 'Change Project View…', icon: '$(chevron-down)' },
  { command: 'unintellij.project.selectOpenedFile', title: 'Select Opened File', icon: '$(target)' },
  { command: 'unintellij.project.switch', title: 'Recent Projects…' },
  { command: 'unintellij.project.expandAll', title: 'Expand All', icon: '$(expand-all)' },
  { command: 'unintellij.project.stopExpanding', title: 'Stop Expanding', icon: '$(debug-stop)' },
  { command: 'unintellij.project.collapseAll', title: 'Collapse All', icon: '$(collapse-all)' },
  { command: 'unintellij.project.showHiddenFiles', title: 'Show Hidden Files', icon: '$(eye-closed)' },
  { command: 'unintellij.project.hideHiddenFiles', title: 'Hide Hidden Files', icon: '$(eye)' },
  { command: 'unintellij.project.refresh', title: 'Reload from Disk', icon: '$(refresh)', hidden: true },
  { command: 'unintellij.project.newFile', title: 'New File…', hidden: true },
  { command: 'unintellij.project.newFolder', title: 'New Directory…', hidden: true },
  { command: 'unintellij.project.cut', title: 'Cut', hidden: true },
  { command: 'unintellij.project.copy', title: 'Copy', hidden: true },
  { command: 'unintellij.project.paste', title: 'Paste', hidden: true },
  { command: 'unintellij.project.copyPath', title: 'Copy Absolute Path', hidden: true },
  { command: 'unintellij.project.copyRelativePath', title: 'Copy Path from Content Root', hidden: true },
  { command: 'unintellij.project.rename', title: 'Rename…', hidden: true },
  { command: 'unintellij.project.delete', title: 'Delete…', hidden: true },
  { command: 'unintellij.project.addToGit', title: 'Add to Git', hidden: true },
  { command: 'unintellij.project.revealInOs', title: 'Open in File Manager', hidden: true },
  { command: 'unintellij.project.openInTerminal', title: 'Open in Terminal', hidden: true },
  { command: 'unintellij.project.runTests', title: 'Run All Tests', hidden: true },
  { command: 'unintellij.project.debugTests', title: 'Debug All Tests', hidden: true },
  { command: 'unintellij.run', title: 'Run', icon: '$(play)' },
  { command: 'unintellij.run.editConfigurations', title: 'Edit Configurations…' },
  { command: 'unintellij.debug', title: 'Debug', icon: '$(debug-alt)' },
  { command: 'unintellij.rerunFailedTests', title: 'Rerun Failed Tests' },
  { command: 'unintellij.runContext', title: 'Run Context Configuration' },
  { command: 'unintellij.debugContext', title: 'Debug Context Configuration' },
  { command: 'unintellij.stop', title: 'Stop', icon: '$(debug-stop)' },
  { command: 'unintellij.runAnything', title: 'Run…' },
  { command: 'unintellij.debugAnything', title: 'Debug…' },
  { command: 'unintellij.run.selectConfiguration', title: 'Select Run/Debug Configuration…' },
  { command: 'unintellij.runConfiguration', title: 'Run Configuration', hidden: true },
  { command: 'unintellij.eclipse.run', title: 'Run Eclipse Launch', icon: '$(play)', hidden: true },
  { command: 'unintellij.eclipse.debug', title: 'Debug Eclipse Launch', icon: '$(debug-alt)', hidden: true },
  // Structure tool window
  // npm tool window
  // Commit tool window (context menu)
  { command: 'unintellij.commit.showDiff', title: 'Show Diff', hidden: true },
  { command: 'unintellij.commit.jumpToSource', title: 'Jump to Source', hidden: true },
  { command: 'unintellij.commit.rollback', title: 'Rollback…', hidden: true },
  { command: 'unintellij.commit.addToVcs', title: 'Add to VCS', hidden: true },
  { command: 'unintellij.commit.moveToChangelist', title: 'Move to Another Changelist…', hidden: true },
  { command: 'unintellij.commit.newChangelist', title: 'New Changelist…' },
  { command: 'unintellij.commit.setActiveChangelist', title: 'Set Active Changelist', hidden: true },
  { command: 'unintellij.commit.renameChangelist', title: 'Edit Changelist…', hidden: true },
  { command: 'unintellij.commit.deleteChangelist', title: 'Delete Changelist', hidden: true },
  // Git tool window (log)
  { command: 'unintellij.git.showLog', title: 'Show Git Log' },
  { command: 'unintellij.git.showConsole', title: 'Git Console' },
  { command: 'unintellij.git.cancelAction', title: 'Cancel the Git Action', hidden: true },
  { command: 'unintellij.git.showFileHistory', title: 'Show History for Current File' },
  { command: 'unintellij.git.resolveConflicts', title: 'Resolve Conflicts…' },
  { command: 'unintellij.git.continueOperation', title: 'Continue Merge, Rebase, Cherry-pick or Revert' },
  { command: 'unintellij.git.skipOperation', title: 'Skip Commit in Rebase, Cherry-pick or Revert' },
  { command: 'unintellij.git.abortOperation', title: 'Abort Merge, Rebase, Cherry-pick or Revert' },
  { command: 'unintellij.git.showNativeScmViews', title: "Show VS Code's Source Control Views Again" },
  { command: 'unintellij.git.copyRevision', title: 'Copy Revision Number', hidden: true },
  { command: 'unintellij.git.checkoutRevision', title: 'Checkout Revision', hidden: true },
  // In the Checkout submenu.
  { command: 'unintellij.git.checkoutThisRevision', title: 'Revision', hidden: true },
  { command: 'unintellij.git.checkoutBranch', title: 'Branch…', hidden: true },
  { command: 'unintellij.git.newBranchHere', title: 'New Branch…', hidden: true },
  { command: 'unintellij.git.newTag', title: 'New Tag…', hidden: true },
  { command: 'unintellij.git.cherryPick', title: 'Cherry-Pick', hidden: true },
  { command: 'unintellij.git.revertCommit', title: 'Revert Commit', hidden: true },
  { command: 'unintellij.git.dropCommit', title: 'Drop Commit', hidden: true },
  { command: 'unintellij.git.undoCommit', title: 'Undo Commit…' },
  { command: 'unintellij.git.editCommitMessage', title: 'Edit Commit Message…', hidden: true },
  { command: 'unintellij.git.squashCommits', title: 'Squash Commits…', hidden: true },
  { command: 'unintellij.git.resetToHere', title: 'Reset Current Branch to Here…', hidden: true },
  // Version control
  { command: 'unintellij.commit', title: 'Commit…' },
  { command: 'unintellij.push', title: 'Push…', icon: '$(repo-push)' },
  { command: 'unintellij.fetch', title: 'Fetch', icon: '$(repo-fetch)' },
  { command: 'unintellij.change.next', title: 'Next Change' },
  { command: 'unintellij.change.previous', title: 'Previous Change' },
  { command: 'unintellij.change.close', title: 'Close Change Popup', hidden: true },
  { command: 'unintellij.updateProject', title: 'Update Project…', icon: '$(repo-pull)' },
  { command: 'unintellij.vcsOperations', title: 'VCS Operations Popup…' },
  { command: 'unintellij.branches', title: 'Branches…' },
  { command: 'unintellij.newBranch', title: 'New Branch…' },
];

export function buildCommandContribution(): unknown[] {
  return COMMANDS.map(({ command, title, icon }) => ({ command, title, category: COMMAND_CATEGORY, ...(icon && { icon }) }));
}

export function buildCommandPaletteMenu(): unknown[] {
  return COMMANDS.filter((c) => c.hidden).map(({ command }) => ({ command, when: 'false' }));
}
