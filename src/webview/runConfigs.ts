/**
 * Run/Debug Configurations window (runs in the webview): tree of configurations by type on the
 * left, form on the right, toolbar to add / copy / remove, OK / Cancel / Apply like IntelliJ.
 */
import { isSqlConfig, newConfigId, NpmConfigData, SavedConfigData, SqlConfigData, uniqueName } from '../run/runConfigLogic';
import type { FromRunWebview, RunConfigsModel, ToRunWebview } from '../run/runProtocol';
import { setLanguage, t, type Language } from '../i18n/i18n';

setLanguage((document.body.dataset.lang as Language | undefined) ?? 'en');

declare function acquireVsCodeApi(): { postMessage(message: FromRunWebview): void };
const vscode = acquireVsCodeApi();

let model: RunConfigsModel | undefined;
/** Edited copy of the saved configurations. */
let configs: SavedConfigData[] = [];
let selected: string | undefined;
/** The + button shows the types to choose from. */
let choosingType = false;

type Child = Node | string | false | null | undefined;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name.startsWith('on') && typeof value === 'function') {
      el.addEventListener(name.slice(2).toLowerCase(), value as EventListener);
    } else if (name === 'className') {
      el.className = String(value);
    } else if (name === 'value') {
      (el as HTMLInputElement).value = String(value);
    } else if (typeof value === 'boolean') {
      if (value) {
        el.setAttribute(name, '');
      }
    } else if (value !== undefined && value !== null) {
      el.setAttribute(name, String(value));
    }
  }
  for (const child of children) {
    if (child !== false && child !== null && child !== undefined) {
      el.append(child);
    }
  }
  return el;
}

const dirty = (): boolean => JSON.stringify(configs) !== JSON.stringify(model?.configs ?? []);

function current(): SavedConfigData | undefined {
  return configs.find((c) => c.id === selected);
}

function update(patch: Partial<NpmConfigData> | Partial<SqlConfigData>): void {
  configs = configs.map((c) => (c.id === selected ? ({ ...c, ...patch } as SavedConfigData) : c));
  document.querySelector<HTMLButtonElement>('#apply')?.toggleAttribute('disabled', !dirty());
  if ('name' in patch || 'script' in patch) {
    renderTree();
  }
}

function insert(config: SavedConfigData, name: string): void {
  const added = { ...config, id: newConfigId(), name: uniqueName(name, configs.map((c) => c.name)) };
  configs = [...configs, added];
  selected = added.id;
  choosingType = false;
  render();
}

function addNpm(): void {
  const pkg = model?.packages[0];
  const script = pkg?.scripts[0] ?? '';
  insert({ id: '', name: '', packageJson: pkg?.path ?? '', script, args: '', env: '' }, script || t('Unnamed'));
}

function addSql(): void {
  insert({ kind: 'sql', id: '', name: '', file: '', sourceId: '', database: '', schema: '' }, t('Unnamed'));
}

function toggleTypes(show: boolean): void {
  if (choosingType !== show) {
    choosingType = show;
    render();
    document.querySelector<HTMLElement>('.type-menu button')?.focus();
  }
}

function remove(): void {
  const index = configs.findIndex((c) => c.id === selected);
  if (index < 0) {
    return;
  }
  configs = configs.filter((c) => c.id !== selected);
  selected = configs[Math.min(index, configs.length - 1)]?.id ?? model?.launches[0]?.id;
  render();
}

function save(close: boolean): void {
  vscode.postMessage({ type: 'save', configs, close });
  if (model) {
    model = { ...model, configs };
  }
  document.querySelector<HTMLButtonElement>('#apply')?.toggleAttribute('disabled', true);
}

function treeItem(id: string, label: string, icon: string, child = true): HTMLElement {
  return h(
    'li',
    { className: `${child ? 'child' : ''} ${id === selected ? 'selected' : ''}`, onClick: () => ((selected = id), render()) },
    h('span', { className: `icon icon-${icon}` }),
    ' ',
    label,
  );
}

function group(label: string, icon: string, items: readonly SavedConfigData[]): HTMLElement[] {
  return items.length === 0 ? [] : [h('li', { className: 'group-label' }, h('span', { className: 'icon icon-chevron-down' }), ` ${label}`), ...items.map((c) => treeItem(c.id, c.name || t('Unnamed'), icon))];
}

function renderTree(): void {
  const tree = document.querySelector('.tree');
  if (!tree || !model) {
    return;
  }
  tree.replaceChildren(
    ...group('npm', 'symbol-package', configs.filter((c) => !isSqlConfig(c))),
    ...group(t('Database Script'), 'database', configs.filter(isSqlConfig)),
    ...(model.launches.length > 0 ? [h('li', { className: 'group-label' }, h('span', { className: 'icon icon-chevron-down' }), t(' Launch Configurations (launch.json)'))] : []),
    ...model.launches.map((l) => treeItem(l.id, l.name, 'debug-alt')),
  );
}

function row(label: string, control: HTMLElement): HTMLElement {
  return h('div', { className: 'row' }, h('label', {}, label), control);
}

function textInput(value: string, onInput: (value: string) => void, placeholder = ''): HTMLInputElement {
  return h('input', { type: 'text', value, placeholder, onInput: (e: Event) => onInput((e.target as HTMLInputElement).value) });
}

function sqlForm(config: SqlConfigData, targets: RunConfigsModel['targets']): HTMLElement {
  const isTarget = (x: { sourceId: string; database: string }): boolean => x.sourceId === config.sourceId && (config.database === '' || x.database === config.database);
  const chosen = targets.findIndex(isTarget);
  const target = h(
    'select',
    {
      onChange: (e: Event) => {
        const picked = targets[Number((e.target as HTMLSelectElement).value)];
        update({ sourceId: picked?.sourceId ?? '', database: picked?.database ?? '' });
      },
    },
    h('option', { value: '', selected: config.sourceId === '' }, t('Ask at each run')),
    // The configuration keeps a source that was deleted, until another one is chosen.
    config.sourceId !== '' && chosen < 0 && h('option', { value: '-1', selected: true, disabled: true }, t('<deleted data source>')),
    ...targets.map((x, i) => h('option', { value: String(i), selected: i === chosen }, x.label)),
  );
  return h(
    'div',
    { className: 'group' },
    row(t('Name:'), textInput(config.name, (name) => update({ name }))),
    row(t('Script file:'), h('div', { className: 'with-button' }, textInput(config.file, (file) => update({ file }), t('Path of the .sql file')), h('button', { className: 'secondary', onClick: () => vscode.postMessage({ type: 'browse', id: config.id, file: config.file }) }, t('Browse…')))),
    row(t('Data source:'), target),
    row(t('Schema:'), textInput(config.schema, (schema) => update({ schema }), t('Default schema'))),
    h('p', { className: 'muted' }, t('Runs the whole file. If it empties or drops tables, the database is named and confirmed first.')),
  );
}

function renderForm(): HTMLElement {
  const config = current();
  const launch = model?.launches.find((l) => l.id === selected);
  if (launch) {
    return h(
      'div',
      { className: 'group' },
      row(t('Name:'), h('input', { type: 'text', value: launch.name, disabled: true })),
      row(t('Type:'), h('input', { type: 'text', value: launch.type, disabled: true })),
      row(t('Folder:'), h('input', { type: 'text', value: launch.folder, disabled: true })),
      h('p', { className: 'muted' }, t('Launch configurations are defined in launch.json.')),
      h('div', { className: 'buttons-inline' }, h('button', { className: 'secondary', onClick: () => vscode.postMessage({ type: 'openLaunch', id: launch.id }) }, t('Open launch.json'))),
    );
  }
  if (!config || !model) {
    return h('p', { className: 'muted' }, t('Click + to add a configuration.'));
  }
  if (isSqlConfig(config)) {
    return sqlForm(config, model.targets);
  }
  const pkg = model.packages.find((p) => p.path === config.packageJson);
  const packageSelect = h(
    'select',
    { onChange: (e: Event) => update({ packageJson: (e.target as HTMLSelectElement).value, script: model?.packages.find((p) => p.path === (e.target as HTMLSelectElement).value)?.scripts[0] ?? "" })  },
    ...model.packages.map((p) => h('option', { value: p.path, selected: p.path === config.packageJson }, p.label)),
  );
  const scriptSelect = h(
    'select',
    { onChange: (e: Event) => update({ script: (e.target as HTMLSelectElement).value }) },
    ...(pkg?.scripts ?? []).map((s) => h('option', { value: s, selected: s === config.script }, s)),
  );
  const input = (key: 'name' | 'args' | 'env', placeholder = '') => textInput(config[key], (value) => update({ [key]: value }), placeholder);
  return h(
    'div',
    { className: 'group' },
    row(t('Name:'), input('name')),
    row('package.json:', packageSelect),
    row(t('Command:'), h('input', { type: 'text', value: 'run', disabled: true })),
    row(t('Scripts:'), scriptSelect),
    row(t('Arguments:'), input('args', 'e.g. --port 4300')),
    row(t('Environment:'), input('env', 'NAME=value;OTHER=value')),
  );
}

function render(): void {
  const app = document.getElementById('app')!;
  app.className = 'dialog';
  const toolbar = h(
    'div',
    { className: 'toolbar' },
    h('button', { className: 'tool', title: t('Add New Configuration'), onClick: () => toggleTypes(!choosingType) }, h('span', { className: 'icon icon-add' })),
    h('button', { className: 'tool', title: t('Remove Configuration'), disabled: !current(), onClick: remove }, h('span', { className: 'icon icon-remove' })),
    h('button', { className: 'tool', title: t('Copy Configuration'), disabled: !current(), onClick: () => insert(current()!, `${current()!.name} (copy)`) }, h('span', { className: 'icon icon-copy' })),
    choosingType &&
      h(
        'div',
        { className: 'type-menu' },
        h('button', { onClick: addNpm }, h('span', { className: 'icon icon-symbol-package' }), ' npm'),
        h('button', { onClick: addSql }, h('span', { className: 'icon icon-database' }), ` ${t('Database Script')}`),
      ),
  );
  app.replaceChildren(
    h('nav', { className: 'sidebar' }, toolbar, h('ul', { className: 'tree' })),
    h('main', { className: 'content' }, renderForm()),
    h(
      'footer',
      {},
      h('button', { onClick: () => save(true) }, 'OK'),
      h('button', { className: 'secondary', onClick: () => vscode.postMessage({ type: 'cancel' }) }, t('Cancel')),
      h('button', { id: 'apply', className: 'secondary', disabled: !dirty(), onClick: () => save(false) }, t('Apply')),
    ),
  );
  renderTree();
}

window.addEventListener('message', (event: MessageEvent<ToRunWebview>) => {
  if (event.data.type === 'model') {
    const unsaved = dirty();
    model = event.data.model;
    if (!unsaved) {
      configs = model.configs.map((c) => ({ ...c }));
    }
    const ids = [...configs, ...model.launches].map((c) => c.id);
    selected = [model.selected, selected].find((id) => id !== undefined && ids.includes(id)) ?? ids[0];
    render();
  } else if (event.data.type === 'removed') {
    const { id } = event.data;
    configs = configs.filter((c) => c.id !== id);
    if (model) {
      model = { ...model, configs: model.configs.filter((c) => c.id !== id) };
    }
    if (selected === id) {
      selected = configs[0]?.id ?? model?.launches[0]?.id;
    }
    render();
  } else if (event.data.type === 'file') {
    const { id, file } = event.data;
    // Named after its file, unless the user already named it.
    const name = file.split(/[/\\]/).pop()!.replace(/\.\w+$/, '');
    configs = configs.map((c) => (c.id === id && isSqlConfig(c) ? { ...c, file, name: c.name.startsWith(t('Unnamed')) ? uniqueName(name, configs.map((x) => x.name)) : c.name } : c));
    render();
  }
});

document.addEventListener('click', (e) => {
  if (!(e.target as HTMLElement).closest('.toolbar')) {
    toggleTypes(false);
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    toggleTypes(false);
  }
});

vscode.postMessage({ type: 'ready' });
