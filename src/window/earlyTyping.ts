import * as vscode from 'vscode';
import { TypedText } from './typedText';

/** Named after the first window that had it: letters go to {@link EarlyTyping.type} while it is on (see the keybindings). */
const OPENING_CONTEXT_KEY = 'unintellij.searchEverywhereOpening';

/** Takes what is typed while a window of ours opens, until its page has the focus. */
export class EarlyTyping {
  private static current: EarlyTyping | undefined;
  private readonly fields: vscode.QuickInput[] = [];
  private readonly typed: TypedText;

  constructor(
    before: string,
    private readonly placeholder: string | undefined,
    private readonly on: { change(text: string): void; accept(): void; cancel(): void },
  ) {
    this.typed = new TypedText(before);
  }

  /** A letter typed while nothing has the focus, just when VS Code opens the window. */
  static type(letter: string): void {
    const { current } = EarlyTyping;
    if (current) {
      current.typed.type(letter);
      current.on.change(current.text);
    }
  }

  get any(): boolean {
    return this.typed.any;
  }

  get text(): string {
    return this.typed.text;
  }

  start(): void {
    EarlyTyping.current = this;
    void vscode.commands.executeCommand('setContext', OPENING_CONTEXT_KEY, true);
    this.showField();
  }

  /**
   * A field of VS Code takes what is typed until the page has the focus. Called again each time VS Code gives the focus
   * to the window it is opening, whose page does not take letters yet.
   */
  showField(): void {
    // Not an input box, which writes a line of help below. Its selection exists at runtime, not yet in the typings.
    const field = vscode.window.createQuickPick() as vscode.QuickPick<vscode.QuickPickItem> & { valueSelection: [number, number] };
    this.fields.push(field);
    const part = this.typed.part();
    field.ignoreFocusOut = true;
    field.placeholder = this.placeholder;
    field.value = part.initial;
    field.valueSelection = [part.selected ? 0 : part.initial.length, part.initial.length];
    field.onDidChangeValue((value) => {
      if (value !== part.value) { // else the text put there above
        this.typed.change(part, value);
        this.on.change(this.text);
      }
    });
    field.onDidAccept(() => this.on.accept());
    field.onDidHide(() => field === this.fields.at(-1) && this.on.cancel()); // Escape
    field.show();
  }

  stop(): void {
    if (EarlyTyping.current === this) {
      EarlyTyping.current = undefined;
      void vscode.commands.executeCommand('setContext', OPENING_CONTEXT_KEY, false);
    }
    this.fields.splice(0).forEach((field) => field.dispose());
  }
}
