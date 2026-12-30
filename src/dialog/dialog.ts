import * as vscode from 'vscode';
import { t } from '../i18n/i18n';
import { EarlyTyping } from '../window/earlyTyping';
import { ModalPage, ModalWindows } from '../window/modalWindows';
import { contentHeight, typeOver, type DialogContent, type DialogValues, type FromDialogPage, type ToDialogPage } from './dialogProtocol';

/** As high as its content, up to this. */
const SIZE = { width: 480, height: 700 };
/** The page starts with its first text field, which takes letters before its script runs. */
const FIELD = '<div class="body"><div class="field"><input type="text" autofocus spellcheck="false"></div></div>';

/** What is wrong with a text, shown under its field. */
export type Validate = (value: string, values: DialogValues) => string | undefined | Promise<string | undefined>;

export interface Dialog extends DialogContent {
  title: string;
  /** By name of the text field. */
  validate?: Record<string, Validate>;
}

export interface DialogAnswer {
  /** Rank of the button. */
  button: number;
  values: DialogValues;
}

/**
 * A dialog like IntelliJ's, in the middle of the window. Resolves once it is closed: undefined when cancelled.
 * `fallback` asks the same where VS Code cannot open our pages, starting from the values so far.
 */
export async function showDialog(windows: ModalWindows, { title, validate, ...content }: Dialog, fallback: (values: DialogValues) => Promise<DialogAnswer | undefined>): Promise<DialogAnswer | undefined> {
  const values: DialogValues = Object.fromEntries(
    content.fields.flatMap((field) => [[field.name, field.value], ...(field.type === 'radio' ? field.choices.flatMap(({ text }) => (text ? [[text, '']] : [])) : [])]),
  );
  let answer: DialogAnswer | undefined;
  /** Enter came before the page: its errors are still to be shown. */
  let hurried = false;

  const check = async (name: string): Promise<boolean> => {
    const value = values[name];
    const error = await validate?.[name]?.(String(value), values);
    if (values[name] === value) { // else typed since: the answer is about another text
      page.post({ type: 'error', name, error });
    }
    return error === undefined;
  };
  const submit = async (button: number): Promise<void> => {
    const submitted = { ...values };
    const valid = await Promise.all(Object.keys(validate ?? {}).map(check));
    if (page.isOpen && valid.every(Boolean)) {
      answer = { button, values: submitted };
      await page.close();
    }
  };
  const receive = (message: FromDialogPage): void => {
    if (message.type === 'change') {
      values[message.name] = message.value;
      void check(message.name);
    } else if (message.type === 'submit' && [...content.buttons.keys()].includes(message.button)) {
      Object.assign(values, message.values);
      void submit(message.button);
    }
  };

  const first = content.fields.find((field) => field.type === 'text');
  const selection = first && (first.selection ?? [0, first.value.length]);
  const typing =
    first &&
    new EarlyTyping(first.value.slice(...selection!), first.label, {
      change: (text) => (values[first.name] = typeOver(first.value, selection!, text).value),
      accept: () => {
        hurried = true;
        void submit(0);
      },
      cancel: () => void page.close(),
    });
  const page = new ModalPage<ToDialogPage, FromDialogPage>(windows, 'dialog', SIZE, receive, { height: contentHeight(content) }, typing && { typing, body: FIELD });
  if (!(await page.open(title))) {
    return fallback(values);
  }
  const typed = first && typing?.any ? { ...first, ...typeOver(first.value, selection!, typing.text) } : first;
  page.post({ type: 'dialog', ...content, fields: content.fields.map((field) => (field === first ? typed! : field)) });
  if (first && (typing?.any || hurried)) {
    void check(first.name);
  }
  await page.whenClosed;
  await page.close(); // the editor behind is the active one again
  return answer;
}

export interface TextQuestion {
  title: string;
  label: string;
  value?: string;
  /** All of the value when absent. */
  selection?: [number, number];
  validate?: Validate;
  /** The button, named after what it does. */
  button: string;
  checkbox?: { label: string; checked: boolean; /** Asked by Yes or No after VS Code's input box; the box keeps its value when absent. */ question?: string };
}

/** Asks for a name or another short text. VS Code's input box takes its place in older versions. */
export async function askText(windows: ModalWindows, { title, label, value = '', selection, validate, button, checkbox }: TextQuestion): Promise<{ text: string; checked: boolean } | undefined> {
  const answer = await showDialog(
    windows,
    {
      title,
      fields: [{ type: 'text', name: 'text', label, value, selection }, ...(checkbox ? [{ type: 'checkbox' as const, name: 'checked', label: checkbox.label, value: checkbox.checked }] : [])],
      buttons: [button],
      validate: validate && { text: validate },
    },
    async (values) => {
      const typed = String(values.text);
      const text = await vscode.window.showInputBox({ title, prompt: label, value: typed, valueSelection: typed === value ? selection : [typed.length, typed.length], validateInput: validate && ((v) => validate(v, values)) });
      if (text === undefined) {
        return undefined;
      }
      const checked = checkbox?.question ? (await vscode.window.showQuickPick([t('Yes'), t('No')], { title: checkbox.question })) === t('Yes') : values.checked;
      return { button: 0, values: { ...values, text, checked } };
    },
  );
  return answer && { text: String(answer.values.text), checked: answer.values.checked === true };
}
