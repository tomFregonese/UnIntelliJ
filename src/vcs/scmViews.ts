import * as vscode from 'vscode';

/** VS Code's own views in the Source Control container, replaced by the Commit tool window. */
const NATIVE_SCM_VIEWS = ['workbench.scm.history', 'workbench.scm'];
/** False once the user asked to see VS Code's views again. */
const HIDE_KEY = 'vcs.hideNativeScmViews';
/** True once UnIntelliJ hid the views: only then does it give them back. */
const HIDDEN_KEY = 'vcs.nativeScmViewsHidden';
/** Named after the container, but it opens the Source Control view itself, and shows it again when it is hidden. */
const OPEN_NATIVE_VIEW = 'workbench.view.scm';

/**
 * Keeps VS Code's Source Control and Graph views hidden so that the Source Control container only
 * shows UnIntelliJ's Commit tool window (contributed expanded, see contributions.ts). The hide
 * actions only work once the container is shown and Git's provider is registered, so they run
 * whenever the Commit tool window becomes visible. `removeView` only ever hides: repeating it is
 * harmless.
 *
 * VS Code's Git extension opens its view by command (Complete Merge in the merge editor, Show Changes
 * in its messages), which would undo this: while the views are hidden, that command opens the Commit
 * tool window. The latest handler of a command wins, and VS Code's own is back once it is disposed.
 */
export class NativeScmViews {
  /** Set as long as UnIntelliJ keeps the views hidden. */
  private redirect: vscode.Disposable | undefined;

  constructor(
    private readonly state: vscode.Memento,
    private readonly log: vscode.LogOutputChannel,
  ) {
    if (this.state.get<boolean>(HIDE_KEY, true)) {
      this.redirect = vscode.commands.registerCommand(OPEN_NATIVE_VIEW, () => vscode.commands.executeCommand('unintellij.commit.focus'));
    }
  }

  /** Called when the Commit tool window becomes visible. */
  async onCommitViewVisible(): Promise<void> {
    if (!this.redirect || !this.state.get<boolean>(HIDE_KEY, true)) {
      return;
    }
    // From now on the views are UnIntelliJ's to give back (they may already be hidden, from an earlier run).
    await this.state.update(HIDDEN_KEY, true);
    // VS Code may re-add its Source Control view while Git registers, and a view's commands exist
    // only once it is created: look again at each try.
    for (const delay of [300, 1500, 4000]) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      const commands = new Set(await vscode.commands.getCommands(false));
      if (!this.redirect) {
        return; // given back in the meantime
      }
      for (const view of NATIVE_SCM_VIEWS) {
        if (!commands.has(`${view}.removeView`)) {
          continue;
        }
        try {
          await vscode.commands.executeCommand(`${view}.removeView`);
        } catch (error) {
          this.log.warn(`Could not hide ${view}: ${String(error)}`);
        }
      }
    }
  }

  /**
   * Gives the views back, for when UnIntelliJ is uninstalled: VS Code keeps a view hidden in its own
   * state, which would leave the Source Control container empty.
   */
  async restore(): Promise<void> {
    if (!this.state.get<boolean>(HIDDEN_KEY, false)) {
      return;
    }
    await this.reveal();
    await this.state.update(HIDDEN_KEY, false);
  }

  /** Shows VS Code's Source Control views again and stops hiding them. */
  async show(): Promise<void> {
    await this.state.update(HIDE_KEY, false);
    await this.state.update(HIDDEN_KEY, false);
    await this.reveal();
  }

  private async reveal(): Promise<void> {
    this.dispose();
    const commands = new Set(await vscode.commands.getCommands(false));
    for (const view of NATIVE_SCM_VIEWS) {
      // Shows the view when it is hidden. The Graph exists only with a repository.
      if (commands.has(`${view}.focus`)) {
        await Promise.resolve(vscode.commands.executeCommand(`${view}.focus`)).catch((error) => this.log.warn(`Could not show ${view}: ${String(error)}`));
      }
    }
  }

  dispose(): void {
    this.redirect?.dispose();
    this.redirect = undefined;
  }
}
