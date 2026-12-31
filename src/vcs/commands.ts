import * as vscode from 'vscode';
import { Branches } from './branches';
import { BranchSwitch } from './branchSwitch';
import { BranchWidget } from './branchWidget';
import { ChangePopup } from './changePopup';
import { CommitView } from './commitView';
import { Conflicts } from './conflicts';
import { GitLogView } from './gitLogView';
import { NativeScmViews } from './scmViews';
import { IgnoredFiles } from './ignoredFiles';
import { ShownDiff } from './shownDiff';
import { VcsService } from './vcsService';
import { ModalWindows } from '../window/modalWindows';

export interface Vcs {
  service: VcsService;
  commitView: CommitView;
  gitLog: GitLogView;
  changePopup: ChangePopup;
  disposables: vscode.Disposable[];
  /** Gives VS Code's Source Control views back (UnIntelliJ is being uninstalled). */
  restoreNativeViews(): Promise<void>;
}

/** Commit tool window, branches popup, Push dialog, Update Project, VCS Operations popup. */
export function registerVcsCommands(context: vscode.ExtensionContext, log: vscode.LogOutputChannel, windows: ModalWindows): Vcs {
  const service = new VcsService(context.workspaceState);
  const nativeScmViews = new NativeScmViews(context.globalState, log);
  const shownDiff = new ShownDiff();
  const commitView = new CommitView(context, service, log, () => void nativeScmViews.onCommitViewVisible(), windows, shownDiff);
  const branchSwitch = new BranchSwitch(service, windows);
  // Before the views below, which show whether a checkout can be aborted.
  const switched = service.onDidChange(() => branchSwitch.onChange());
  const branches = new Branches(service, context.workspaceState, log, windows, branchSwitch);
  const gitLog = new GitLogView(context, service, log, (message) => commitView.offerMessage(message), windows, shownDiff, branchSwitch);
  const changePopup = new ChangePopup(service, context.extensionUri);
  return {
    service,
    commitView,
    gitLog,
    changePopup,
    restoreNativeViews: () => nativeScmViews.restore(),
    disposables: [
      switched,
      nativeScmViews,
      gitLog,
      new Conflicts(service, log, context.extensionUri, windows, branchSwitch),
      service,
      commitView,
      branches,
      new BranchWidget(service, branches, log, branchSwitch),
      new IgnoredFiles(service, log),
      changePopup,
      vscode.commands.registerCommand('unintellij.fetch', () => branches.fetch()),
      vscode.commands.registerCommand('unintellij.commit', () => commitView.focus()),
      vscode.commands.registerCommand('unintellij.push', () => branches.push()),
      vscode.commands.registerCommand('unintellij.updateProject', () => branches.updateProject()),
      vscode.commands.registerCommand('unintellij.vcsOperations', () => branches.vcsOperations()),
      vscode.commands.registerCommand('unintellij.branches', () => branches.showBranches()),
      vscode.commands.registerCommand('unintellij.newBranch', () => branches.newBranch()),
      vscode.commands.registerCommand('unintellij.git.showNativeScmViews', () => nativeScmViews.show()),
    ],
  };
}
