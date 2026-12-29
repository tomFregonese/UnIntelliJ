/** Messages between a dialog and its page, and what is worked out from its fields. Pure: no `vscode` import. */

export type DialogValue = string | boolean;
/** By name of the field. */
export type DialogValues = Record<string, DialogValue>;

export interface TextFieldContent {
  type: 'text';
  name: string;
  /** Above the field; none when empty. */
  label: string;
  value: string;
  /** All of the value when absent. */
  selection?: [number, number];
}

export interface CheckboxContent {
  type: 'checkbox';
  name: string;
  label: string;
  value: boolean;
}

export interface RadioContent {
  type: 'radio';
  name: string;
  value: string;
  choices: { value: string; label: string; /** Explains the choice, below it. */ detail?: string; /** Name of a text field below the choice: typing in it chooses it. */ text?: string }[];
}

export type FieldContent = TextFieldContent | CheckboxContent | RadioContent;

/** `media/<icon>.svg`. */
export type DialogIcon = 'warning' | 'question';

export interface DialogContent {
  message?: { icon?: DialogIcon; text: string; detail?: string };
  fields: FieldContent[];
  /** Named after what they do; the first is the default one. The page adds Cancel. */
  buttons: string[];
  /** Enter cancels, unless another button has the focus. */
  cancelByDefault?: boolean;
}

/** An error goes under its text field; without one, the field is valid again. */
export type ToDialogPage = ({ type: 'dialog' } & DialogContent) | { type: 'error'; name: string; error?: string };

export type FromDialogPage = { type: 'change'; name: string; value: string } | { type: 'submit'; button: number; values: DialogValues };

/** Heights in the page (`media/dialog.css`). */
const PADDING = 28;
const LINE = 18;
const GAP = 12;
const BUTTONS = 52;
/** Characters of a message on a line, at least. */
const LINE_LENGTH = 56;

const linesOf = (text = ''): number => (text === '' ? 0 : text.split('\n').reduce((lines, line) => lines + Math.max(1, Math.ceil(line.length / LINE_LENGTH)), 0));

function fieldHeight(field: FieldContent): number {
  switch (field.type) {
    case 'text':
      return 70; // label, field, error
    case 'checkbox':
      return LINE;
    case 'radio':
      return field.choices.reduce((height, { detail, text }) => height + 24 + linesOf(detail) * LINE + (text ? 50 : 0), 0);
  }
}

/** The window opens as high as this: VS Code cannot change it afterwards. */
export function contentHeight({ message, fields }: DialogContent): number {
  const blocks = [...(message ? [(linesOf(message.text) + linesOf(message.detail)) * LINE] : []), ...fields.map(fieldHeight)];
  return PADDING + BUTTONS + blocks.reduce((height, block) => height + block + GAP, 0);
}

/** The text once `typed` has taken the place of what was selected, with the cursor after it. */
export function typeOver(text: string, [start, end]: readonly [number, number], typed: string): { value: string; selection: [number, number] } {
  const caret = start + typed.length;
  return { value: text.slice(0, start) + typed + text.slice(end), selection: [caret, caret] };
}
