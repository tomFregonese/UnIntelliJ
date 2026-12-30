import * as vscode from 'vscode';
import type { ModalWindows } from '../window/modalWindows';
import { showDialog } from './dialog';
import type { DialogIcon } from './dialogProtocol';

export interface Question {
  /** Of the window. */
  title: string;
  question: string;
  /** What the action does, below the question. */
  detail?: string;
  /** A warning when absent. */
  icon?: DialogIcon;
}

/**
 * Asks which of the actions to do, by the name of its button. Undefined when none was chosen, however the dialog was
 * closed: nothing may be done then. VS Code's own dialog takes its place where ours cannot open.
 */
export async function choose(windows: ModalWindows, { title, question, detail, icon = 'warning', buttons, cancelByDefault }: Question & { buttons: string[]; cancelByDefault?: boolean }): Promise<string | undefined> {
  const answer = await showDialog(windows, { title, message: { icon, text: question, detail }, fields: [], buttons, cancelByDefault }, async (values) => {
    const show = icon === 'warning' ? vscode.window.showWarningMessage : vscode.window.showInformationMessage;
    const chosen = await show(question, { modal: true, detail }, ...buttons);
    return chosen === undefined ? undefined : { button: buttons.indexOf(chosen), values };
  });
  return answer && buttons[answer.button];
}

export interface Confirmation extends Question {
  /** The button, named after what it does. */
  button: string;
  /** What is lost cannot be taken back: Enter cancels, the button has to be chosen. */
  irreversible?: boolean;
}

/** Asks before an action: true only when its button was chosen. */
export async function confirm(windows: ModalWindows, { button, irreversible, ...question }: Confirmation): Promise<boolean> {
  return (await choose(windows, { ...question, buttons: [button], cancelByDefault: irreversible })) === button;
}
