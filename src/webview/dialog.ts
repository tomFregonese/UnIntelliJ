/** Dialogs (run in the webview): IntelliJ's, a message, fields and buttons. */
import type { ChecklistContent, DialogContent, DialogValues, FieldContent, FromDialogPage, RadioContent, TextFieldContent, ToDialogPage } from '../dialog/dialogProtocol';
import { setLanguage, t, type Language } from '../i18n/i18n';
import type { PageMessage } from '../window/pageMessage';
import { h } from './results/dom';

setLanguage((document.body.dataset.lang as Language | undefined) ?? 'en');

declare function acquireVsCodeApi(): { postMessage(message: FromDialogPage | PageMessage): void };
const vscode = acquireVsCodeApi();

const app = document.getElementById('app')!;
/** Already in the page when the dialog has a text field, to take the letters typed before this script runs. */
const early = app.querySelector<HTMLInputElement>('input');
const errors = new Map<string, HTMLElement>();
/** What each field holds, by name. */
const readers = new Map<string, () => string | boolean>();
let rendered = false;
/** Enter came before the dialog: it is for what will be there. */
let hurried = false;

function submit(button: number): void {
  if (rendered) {
    const values: DialogValues = Object.fromEntries([...readers].map(([name, read]) => [name, read()]));
    vscode.postMessage({ type: 'submit', button, values });
  } else if (early) {
    hurried = true; // without a field, nobody has read what is asked
  }
}

function showError(name: string, text?: string): void {
  const error = errors.get(name);
  error?.replaceChildren(text ?? '');
  error?.parentElement!.classList.toggle('invalid', text !== undefined);
}

function textField(field: TextFieldContent, input: HTMLInputElement): HTMLElement {
  const { name, label, value, selection = [0, value.length] } = field;
  const since = input.value;
  const error = h('div', { className: 'error', id: `error-${name}`, role: 'alert' });
  const row = input.parentElement ?? h('div', { className: 'field' }, input);
  input.id = name;
  input.setAttribute('aria-describedby', error.id);
  // Around the field, which keeps the focus: it would lose it if it moved.
  if (label) {
    input.before(h('label', { for: name }, label));
  }
  input.after(error);
  input.value = value;
  input.setSelectionRange(...selection);
  input.addEventListener('input', () => vscode.postMessage({ type: 'change', name, value: input.value }));
  if (since !== '') {
    input.setRangeText(since, ...selection, 'end');
    vscode.postMessage({ type: 'change', name, value: input.value });
  }
  errors.set(name, error);
  readers.set(name, () => input.value);
  return row;
}

function radioField({ name, value, choices }: RadioContent): HTMLElement {
  const rows = choices.map((choice) => {
    const input = h('input', { type: 'radio', name, value: choice.value, checked: choice.value === value });
    const text = choice.text && h('input', { type: 'text', spellcheck: 'false', 'aria-label': choice.label });
    if (text) {
      text.addEventListener('input', () => (input.checked = true));
      text.addEventListener('mousedown', () => (input.checked = true));
    }
    // Not with the arrow keys, which go on to the next choice. Once the label has given the focus to its button.
    const onClick = ({ detail }: MouseEvent): unknown => text && detail > 0 && setTimeout(() => text.focus());
    return {
      input,
      element: h(
        'div',
        { className: 'choice' },
        h('label', { onClick }, input, choice.label),
        choice.detail && h('div', { className: 'detail' }, choice.detail),
        text && textField({ type: 'text', name: choice.text!, label: '', value: '' }, text),
      ),
    };
  });
  const texts = choices.flatMap(({ text }) => text ?? []);
  rows.forEach(({ input }) => input.addEventListener('change', () => texts.forEach((text) => showError(text))));
  readers.set(name, () => rows.find(({ input }) => input.checked)?.input.value ?? value);
  return h('div', { className: 'choices', role: 'radiogroup' }, ...rows.map(({ element }) => element));
}

function checklistField({ name, label, items }: ChecklistContent): HTMLElement {
  const error = h('div', { className: 'error', role: 'alert' });
  const rows = items.map((item) => {
    const input = h('input', { type: 'checkbox', checked: item.value });
    input.addEventListener('change', () => showError(name));
    readers.set(item.name, () => input.checked);
    return h('label', {}, input, h('span', { className: 'name' }, item.label), h('span', { className: 'detail' }, item.detail));
  });
  errors.set(name, error);
  return h('div', { className: 'field' }, h('div', {}, label), h('div', { className: 'checklist', role: 'group', 'aria-label': label }, ...rows), error);
}

function fieldElement(field: FieldContent, first: FieldContent | undefined): HTMLElement {
  switch (field.type) {
    case 'text':
      return textField(field, (field === first && early) || h('input', { type: 'text', spellcheck: 'false' }));
    case 'checkbox': {
      const input = h('input', { type: 'checkbox', checked: field.value });
      readers.set(field.name, () => input.checked);
      return h('label', {}, input, field.label);
    }
    case 'radio':
      return radioField(field);
    case 'checklist':
      return checklistField(field);
  }
}

/** One stop for the choices, as with Tab. */
const STOPS = 'input:not([type="radio"]), input[type="radio"]:checked';
const focusFirst = (): void => app.querySelector<HTMLElement>(`${STOPS}, .default`)?.focus();

function render({ message, fields, buttons, cancelByDefault = false }: DialogContent): void {
  const body = app.querySelector('.body') ?? app.appendChild(h('div', { className: 'body' }));
  const kept = early?.parentElement ?? null;
  const first = fields.find((field) => field.type === 'text');
  let before = kept;
  if (message) {
    body.insertBefore(
      h('div', { className: 'message' }, message.icon && h('span', { className: `sign ${message.icon}` }), h('div', {}, h('div', { className: 'text' }, message.text), message.detail && h('div', { className: 'detail' }, message.detail))),
      before,
    );
  }
  for (const field of fields) {
    const element = fieldElement(field, first);
    if (element === kept) {
      before = null; // already in its place: the next ones go after it
    } else {
      body.insertBefore(element, before);
    }
  }
  app.append(
    h(
      'div',
      { className: 'buttons' },
      h('button', { className: cancelByDefault ? 'default' : 'secondary', onClick: () => vscode.postMessage({ type: 'close' }) }, t('Cancel')),
      ...buttons.map((label, index) => h('button', { className: index === 0 && !cancelByDefault ? 'default' : 'secondary', onClick: () => submit(index) }, label)).reverse(),
    ),
  );
  if (!early) {
    focusFirst();
  }
}

window.addEventListener('message', ({ data }: MessageEvent<ToDialogPage>) => {
  if (data.type === 'dialog') {
    render(data);
    rendered = true;
    if (hurried) {
      submit(0);
    }
  } else {
    showError(data.name, data.error);
  }
});

/** Tab stays in the dialog: the next element after its last one is in VS Code, behind. */
function cycle(event: KeyboardEvent): boolean {
  const all = [...app.querySelectorAll<HTMLElement>(`${STOPS}, button`)];
  const [from, to] = event.shiftKey ? [all[0], all.at(-1)] : [all.at(-1), all[0]];
  if (document.activeElement !== from) {
    return false;
  }
  to?.focus();
  return true;
}

document.addEventListener('keydown', (event) => {
  if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) {
    return;
  }
  const actions: Record<string, () => boolean | void> = {
    Enter: () => {
      if (event.repeat) {
        return; // still held from what opened the dialog
      }
      if (document.activeElement instanceof HTMLButtonElement) {
        return false; // it takes Enter itself
      }
      const button = app.querySelector<HTMLElement>('.default');
      return button ? button.click() : submit(0);
    },
    Escape: () => vscode.postMessage({ type: 'close' }),
    Tab: () => cycle(event),
  };
  // `false`: the key keeps its meaning.
  if (actions[event.key] && actions[event.key]() !== false) {
    event.preventDefault();
    event.stopPropagation();
  }
});

// The focus stays where it is when nothing that takes it is clicked.
document.addEventListener('mousedown', (event) => !(event.target as Element).closest('input, label, button') && event.preventDefault());
window.addEventListener('focus', () => document.activeElement === document.body && focusFirst());

early?.focus();
vscode.postMessage({ type: 'ready' });
