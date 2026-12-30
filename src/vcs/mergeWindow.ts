import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { choose, confirm } from '../dialog/confirm';
import { t } from '../i18n/i18n';
import { CodeColors } from '../navigation/codeColors';
import { isSupported, ModalPage, ModalWindows } from '../window/modalWindows';
import { joinResult, sideLabels, splitVersions, type Versions, withoutLabels } from './mergeLogic';
import { type FromMergePage, type MergeContent, type MergeDraft, type Resolution, TOKEN_SCOPES, type ToMergePage } from './mergeProtocol';
import type { ConflictStages, VcsService } from './vcsService';

/** More than any screen: VS Code keeps the window inside its own. */
const WINDOW_SIZE = { width: 10_000, height: 10_000 };

export type MergeOutcome = 'resolved' | 'cancelled' | /** VS Code's merge editor has to do it. */ 'unsupported';

/** The file when the merge starts, to tell whether something else changed it before the result is written. */
interface Original {
  disk: Buffer;
  /** The text of an editor with unsaved changes. */
  unsaved: string | undefined;
}

/** IntelliJ's merge tool: yours on the left, theirs on the right, and the result, which can be edited, in the middle. */
export class MergeWindow implements vscode.Disposable {
  private readonly colors: CodeColors;
  /** The one that is open, or opening. */
  private current: Merging | undefined;

  constructor(
    private readonly vcs: VcsService,
    private readonly windows: ModalWindows,
  ) {
    this.colors = new CodeColors(windows.extensionUri);
  }

  /** Resolves once the window is closed. */
  async merge(file: string): Promise<MergeOutcome> {
    if (this.current) {
      return 'cancelled';
    }
    if (!isSupported() || this.windows.unavailable) {
      return 'unsupported';
    }
    this.current = new Merging(this.vcs, this.windows, this.colors, file);
    try {
      return await this.current.run();
    } finally {
      this.current = undefined;
    }
  }

  dispose(): void {
    this.colors.dispose();
  }
}

class Merging {
  private page!: ModalPage<ToMergePage, FromMergePage>;
  private stages!: ConflictStages;
  private document!: vscode.TextDocument;
  private original!: Original;
  private versions!: Versions;
  private draft: MergeDraft | undefined;
  private outcome: MergeOutcome | undefined;

  constructor(
    private readonly vcs: VcsService,
    private readonly windows: ModalWindows,
    private readonly colors: CodeColors,
    private readonly file: string,
  ) {}

  private get name(): string {
    return path.basename(this.file);
  }

  async run(): Promise<MergeOutcome> {
    const stages = await this.vcs.conflictStages(this.file);
    const document = stages && (await vscode.workspace.openTextDocument(this.file).then(undefined, () => undefined)); // none for a binary file
    if (!stages || !document) {
      return 'unsupported';
    }
    [this.stages, this.document] = [stages, document];
    this.original = await this.read();
    const texts = await Promise.all([stages.base, stages.yours, stages.theirs].map((content) => content && this.decode(content)));
    if (texts.includes(null)) {
      return 'unsupported';
    }
    const [base, yours, theirs] = texts as [string | undefined, string, string];
    this.versions = splitVersions(base, yours, theirs);
    if (!(await this.canStart())) {
      return 'cancelled';
    }
    const themes = vscode.window.onDidChangeActiveColorTheme(() => void this.postColors());
    try {
      do {
        this.page = new ModalPage(this.windows, 'merge', WINDOW_SIZE, (message) => void this.receive(message));
        this.page.post(this.content());
        if (!(await this.page.open(t('Merge {0}', this.name)))) {
          return 'unsupported';
        }
        this.colors.setShownTheme(this.page.theme);
        await this.postColors();
        await this.page.whenClosed;
      } while (!this.outcome && this.draft && !(await this.discards()));
    } finally {
      themes.dispose();
    }
    return this.outcome ?? 'cancelled';
  }

  /** The text of a version in the encoding of the file, null when it is in another one. */
  private async decode(content: Buffer): Promise<string | null> {
    const text = await vscode.workspace.decode(content, { encoding: this.document.encoding });
    return content.includes(0) && !this.document.encoding.startsWith('utf16') ? null : text.includes('\uFFFD') && !content.includes('\uFFFD') ? null : text;
  }

  private async read(): Promise<Original> {
    return { disk: await readFile(this.file), unsaved: this.document.isDirty ? this.document.getText() : undefined };
  }

  /** Asks before starting from the versions of Git when the conflicts were already worked on by hand. */
  private async canStart(): Promise<boolean> {
    const { disk, unsaved } = this.original;
    const plain = (content: Buffer) => withoutLabels(content.toString('latin1'));
    if (unsaved === undefined && (await this.vcs.conflictFiles(this.stages)).some((written) => plain(written) === plain(disk))) {
      return true;
    }
    const [start, open] = [t('Start Over'), t('Open File')];
    const answer = await choose(this.windows, {
      title: t('Merge'),
      question: t('{0} is no longer as Git left it: its conflicts were worked on by hand.', this.name),
      detail: t('The merge tool starts again from the two versions. The file is only replaced when you apply the result.'),
      buttons: [start, open],
    });
    if (answer === open) {
      await vscode.window.showTextDocument(this.document);
    }
    return answer === start;
  }

  /** The window was closed by VS Code (its own button, a click beside it), which asks nothing. */
  private discards(): Promise<boolean> {
    return confirm(this.windows, { title: t('Merge'), question: t('Discard the changes made in this merge?'), detail: this.name, button: t('Discard'), irreversible: true });
  }

  private content(): MergeContent {
    const editor = vscode.workspace.getConfiguration('editor', this.document);
    const [size, height] = [editor.get('fontSize', 13), editor.get('lineHeight', 0)];
    return {
      type: 'merge',
      versions: this.versions,
      labels: sideLabels(this.document.getText()),
      languageId: this.document.languageId,
      // As VS Code reads its setting: automatic, a factor, or pixels.
      lineHeight: Math.round(height === 0 ? size * 1.5 : height < 8 ? size * height : height),
      tabSize: editor.get('tabSize', 4),
      insertSpaces: editor.get('insertSpaces', true),
      draft: this.draft,
    };
  }

  private async postColors(): Promise<void> {
    this.page.post({ type: 'colors', styles: await this.colors.scopeStyles(this.document.languageId, TOKEN_SCOPES) });
  }

  private async receive(message: FromMergePage): Promise<void> {
    switch (message.type) {
      case 'draft':
        this.draft = message.draft;
        break;
      case 'cancel':
        await this.end('cancelled');
        break;
      case 'resolve':
        try {
          await this.resolve(message.resolution, message.overwrite);
        } catch (error) {
          this.page.post({ type: 'failed', message: error instanceof Error ? error.message : String(error) });
        }
        break;
    }
  }

  private async resolve(resolution: Resolution, overwrite: boolean): Promise<void> {
    if ((await this.vcs.conflictId(this.file)) !== this.stages.id) {
      throw new Error(t('This conflict was resolved or abandoned elsewhere: nothing was written.'));
    }
    if (!overwrite) {
      const now = await this.read();
      if (!now.disk.equals(this.original.disk) || (now.unsaved !== undefined && now.unsaved !== this.original.unsaved)) {
        this.page.post({ type: 'changed' });
        return;
      }
    }
    if ('side' in resolution) {
      await this.vcs.acceptSide(resolution.side, [this.file]);
    } else {
      const text = joinResult(resolution.text, this.versions.eol);
      const { encoding } = this.document;
      const content = await vscode.workspace.encode(text, { encoding });
      if ((await vscode.workspace.decode(content, { encoding })) !== text) {
        throw new Error(t('The result has characters that the encoding of the file ({0}) does not have: nothing was written.', encoding));
      }
      await this.vcs.resolveWith(this.file, content);
    }
    await this.end('resolved');
  }

  private async end(outcome: MergeOutcome): Promise<void> {
    this.outcome = outcome;
    await this.page.close();
  }
}
