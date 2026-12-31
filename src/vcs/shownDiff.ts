import * as vscode from 'vscode';

/** Opens a change; `preserveFocus` leaves the keyboard in the list it comes from. */
export type OpenDiff = (preserveFocus: boolean) => Promise<void>;

/** The change on screen, of a file selected in the Commit or in the Git tool window. */
export class ShownDiff {
  /** Tab opened by the last preview, replaced by the next one. */
  private previewTab: vscode.Tab | undefined;
  /** Tab of the last file shown: a new or deleted file opens in a plain editor, not in a diff. */
  private tab: vscode.Tab | undefined;
  private last: Promise<void> = Promise.resolve();

  /** Double click, Enter: the editor gets the focus and the tab is kept. */
  open(open: OpenDiff): Promise<void> {
    return this.oneByOne(() => this.show(open, false));
  }

  /** A diff already on screen changes to the file selected in the list; over anything else, only a double click or Enter opens one. */
  follow(open: OpenDiff): Promise<void> {
    return this.oneByOne(async () => {
      const active = vscode.window.tabGroups.activeTabGroup.activeTab;
      if (active && (active === this.tab || active.input instanceof vscode.TabInputTextDiff)) {
        await this.show(open, true);
      }
    });
  }

  /** Each diff waits for the one before: what is on screen is only known once it is open. */
  private oneByOne(task: () => Promise<void>): Promise<void> {
    const run = this.last.then(task);
    this.last = run.catch(() => undefined);
    return run;
  }

  /** As a preview, the previous preview tab is replaced, even with preview editors turned off. */
  private async show(open: OpenDiff, asPreview: boolean): Promise<void> {
    const previous = this.previewTab;
    await open(asPreview);
    const active = vscode.window.tabGroups.activeTabGroup.activeTab;
    if (previous && previous !== active && !previous.isDirty && !previous.isPinned && vscode.window.tabGroups.all.some((g) => g.tabs.includes(previous))) {
      await vscode.window.tabGroups.close(previous, true);
    }
    this.previewTab = asPreview ? active : undefined;
    this.tab = active;
  }
}
