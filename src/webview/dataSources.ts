/**
 * Data Sources window (runs in the webview): PostgreSQL and H2 sources on the left, the selected one's
 * connection form on the right, Test Connection, OK / Cancel / Apply like IntelliJ.
 */
import { COLOR_VALUES, DataSource, describeSource, Driver, DRIVER_NAMES, DRIVERS, h2DatabaseName, newDataSource, SOURCE_COLORS, SSL_MODES, SourceColor, SslMode, validateDataSource, withDriver } from '../database/dataSourceLogic';
import { folderOf, formatFolder, parseFolder } from '../database/folderLogic';
import type { DataSourcesModel, FromDataSourcesWebview, ToDataSourcesWebview } from '../database/dataSourcesProtocol';
import type { H2Detected } from '../database/h2DetectLogic';
import { setLanguage, t, type Language } from '../i18n/i18n';

setLanguage((document.body.dataset.lang as Language | undefined) ?? 'en');

declare function acquireVsCodeApi(): { postMessage(message: FromDataSourcesWebview): void };
const vscode = acquireVsCodeApi();

let model: DataSourcesModel | undefined;
let sources: DataSource[] = [];
/** Passwords typed in this window: value, or null to forget the stored one. */
let passwords: Record<string, string | null> = {};
/** Duplicated sources (new id → id of the source whose stored password they take). */
let copiedFrom: Record<string, string> = {};
let selected: string | undefined;
let testStatus: { ok: boolean; message: string } | 'running' | undefined;
/** H2 Detect button: searching, or what it found (until one is chosen or another source selected). */
let detected: H2Detected[] | 'running' | undefined;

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
    } else if (name === 'checked') {
      (el as HTMLInputElement).checked = Boolean(value);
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

const current = (): DataSource | undefined => sources.find((s) => s.id === selected);
const dirty = (): boolean => JSON.stringify(sources) !== JSON.stringify(model?.sources ?? []) || Object.keys(passwords).length > 0;
const problems = (): string[] => sources.flatMap((s) => validateDataSource(s).map((p) => `${s.name || t('Unnamed')}: ${t(p)}`));

function update(patch: Partial<DataSource>): void {
  // H2: the database shown in the tree is named after the URL.
  const withName = 'url' in patch ? { ...patch, database: h2DatabaseName(patch.url ?? '') } : patch;
  sources = sources.map((s) => (s.id === selected ? { ...s, ...withName } : s));
  testStatus = undefined;
  refreshFooter();
  if ('name' in patch || 'color' in patch || 'host' in patch || 'database' in patch || 'user' in patch || 'port' in patch || 'url' in patch) {
    renderList();
  }
}

/** Another driver: its fields and defaults (IntelliJ's Driver choice). */
function changeDriver(driver: Driver): void {
  sources = sources.map((s) => (s.id === selected ? withDriver(s, driver) : s));
  testStatus = undefined;
  detected = undefined;
  render();
}

function add(): void {
  const id = `ds-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  sources = [...sources, newDataSource(id, sources.map((s) => s.name))];
  selected = id;
  testStatus = undefined;
  render();
}

/** A password is stored for the source (or will be copied for a duplicate), and not forgotten here. */
function hasStoredPassword(id: string): boolean {
  return passwords[id] !== null && (!!model?.withPassword.includes(id) || id in copiedFrom);
}

function duplicate(): void {
  const source = current();
  if (!source) {
    return;
  }
  const id = `ds-${Date.now().toString(36)}`;
  // The copy keeps the password: the one typed here, else the stored one (copied by the extension, never shown).
  const typed = passwords[source.id];
  if (typeof typed === 'string') {
    passwords[id] = typed;
  } else if (typed !== null && hasStoredPassword(source.id)) {
    copiedFrom[id] = copiedFrom[source.id] ?? source.id;
  }
  sources = [...sources, { ...source, id, name: `${source.name} (${t('copy')})` }];
  selected = id;
  render();
}

function remove(): void {
  const index = sources.findIndex((s) => s.id === selected);
  if (index < 0) {
    return;
  }
  sources = sources.filter((s) => s.id !== selected);
  delete passwords[selected!];
  delete copiedFrom[selected!];
  selected = sources[Math.min(index, sources.length - 1)]?.id;
  render();
}

/** Moves the selected source up or down (its place in the Database tool window). */
function move(delta: number): void {
  const index = sources.findIndex((s) => s.id === selected);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= sources.length) {
    return;
  }
  moveTo(index, target);
}

function moveTo(from: number, to: number): void {
  const next = [...sources];
  const [source] = next.splice(from, 1);
  next.splice(to, 0, source);
  sources = next;
  render();
}

/** Source being dragged in the list. */
let dragged: string | undefined;

function save(close: boolean): void {
  if (problems().length > 0) {
    refreshFooter();
    return;
  }
  vscode.postMessage({ type: 'save', sources, passwords, copies: copiedFrom, close });
  if (model) {
    const copied = Object.keys(copiedFrom).filter((id) => passwords[id] === undefined);
    model = { ...model, sources, withPassword: [...new Set([...model.withPassword, ...copied, ...Object.entries(passwords).filter(([, p]) => p !== null).map(([id]) => id)])].filter((id) => passwords[id] !== null) };
  }
  passwords = {};
  copiedFrom = {};
  refreshFooter();
}

function renderList(): void {
  const list = document.querySelector('.tree');
  if (!list) {
    return;
  }
  list.replaceChildren(
    h('li', { className: 'group-label' }, h('span', { className: 'icon icon-chevron-down' }), ` ${t('Data Sources')}`),
    ...sources.map((s, index) => {
      const item = h(
        'li',
        { className: `child${s.id === selected ? ' selected' : ''}`, title: describeSource(s), draggable: 'true', onClick: () => ((selected = s.id), (testStatus = undefined), (detected = undefined), render()) },
        h('span', { className: 'grip', title: t('Drag to reorder') }, '⋮⋮'),
        s.name || t('Unnamed'),
        s.color !== 'none' && h('span', { className: 'color-dot', style: `background:${COLOR_VALUES[s.color]}` }),
      );
      // Drag and drop to reorder, like IntelliJ's data source list.
      const after = (e: DragEvent) => {
        const box = item.getBoundingClientRect();
        return e.clientY > box.top + box.height / 2;
      };
      item.addEventListener('dragstart', (e) => {
        dragged = s.id;
        e.dataTransfer?.setData('text/plain', s.id);
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
        }
        item.classList.add('dragging');
      });
      item.addEventListener('dragend', () => {
        dragged = undefined;
        list.querySelectorAll('.drop-before, .drop-after, .dragging').forEach((el) => el.classList.remove('drop-before', 'drop-after', 'dragging'));
      });
      item.addEventListener('dragover', (e) => {
        if (!dragged || dragged === s.id) {
          return;
        }
        e.preventDefault();
        item.classList.toggle('drop-after', after(e));
        item.classList.toggle('drop-before', !after(e));
      });
      item.addEventListener('dragleave', () => item.classList.remove('drop-before', 'drop-after'));
      item.addEventListener('drop', (e) => {
        e.preventDefault();
        const from = sources.findIndex((x) => x.id === dragged);
        if (from < 0 || dragged === s.id) {
          return;
        }
        const to = index + (after(e) ? 1 : 0);
        selected = dragged;
        moveTo(from, from < to ? to - 1 : to);
      });
      return item;
    }),
  );
}

function row(label: string, control: HTMLElement, help?: string): HTMLElement {
  return h('div', { className: 'row' }, h('label', {}, label), control, help && h('div', { className: 'help' }, help));
}

function input(key: 'name' | 'host' | 'database' | 'user' | 'url', value: string, placeholder = ''): HTMLInputElement {
  return h('input', { type: 'text', value, placeholder, onInput: (e: Event) => update({ [key]: (e.target as HTMLInputElement).value }) });
}

function renderForm(): HTMLElement {
  const source = current();
  if (!source) {
    return h('p', { className: 'muted' }, t('Click + to add a data source.'));
  }
  const h2 = source.driver === 'h2';
  const stored = hasStoredPassword(source.id);
  const password = h('input', {
    type: 'password',
    value: passwords[source.id] ?? '',
    placeholder: stored ? t('<stored securely>') : t('<empty>'),
    onInput: (e: Event) => {
      passwords[source.id] = (e.target as HTMLInputElement).value;
      testStatus = undefined;
      refreshFooter();
    },
  });
  const ssl = h('select', { onChange: (e: Event) => update({ ssl: (e.target as HTMLSelectElement).value as SslMode }) }, ...SSL_MODES.map((m) => h('option', { value: m, selected: m === source.ssl }, m)));
  const color = h('select', { onChange: (e: Event) => update({ color: (e.target as HTMLSelectElement).value as SourceColor }) }, ...SOURCE_COLORS.map((c) => h('option', { value: c, selected: c === source.color }, t(c === 'none' ? 'No color' : c[0].toUpperCase() + c.slice(1)))));
  const status =
    testStatus === 'running'
      ? h('span', { className: 'muted' }, t('Testing…'))
      : testStatus && h('span', { className: testStatus.ok ? 'test-ok' : 'test-error' }, testStatus.ok ? `✓ ${testStatus.message}` : `✗ ${testStatus.message}`);
  return h(
    'div',
    { className: 'group' },
    row(t('Name:'), input('name', source.name)),
    row(
      t('Folder:'),
      h('input', { type: 'text', value: formatFolder(folderOf(source)), placeholder: t('<none>'), onChange: (e: Event) => update({ folder: parseFolder((e.target as HTMLInputElement).value) }) }),
      t('Folder in the Database tool window; a/b for a folder b in a folder a. Folders can also be dragged there.'),
    ),
    row(
      t('Driver:'),
      h('select', { onChange: (e: Event) => changeDriver((e.target as HTMLSelectElement).value as Driver) }, ...DRIVERS.map((d) => h('option', { value: d, selected: d === (source.driver ?? 'postgresql') }, DRIVER_NAMES[d]))),
    ),
    ...(h2
      ? [
          row(
            t('URL:'),
            input('url', source.url ?? '', 'jdbc:h2:~/test'),
            t('jdbc:h2:~/test or jdbc:h2:file:/path/db (file), jdbc:h2:tcp://localhost:9092/~/test (server), add ;AUTO_SERVER=TRUE to share a file with a running application. Runs with Java and the H2 driver of the Maven or Gradle cache (else downloaded once).'),
          ),
          renderDetect(),
        ]
      : [
          row(t('Host:'), input('host', source.host, 'localhost')),
          row(t('Port:'), h('input', { type: 'number', value: source.port, min: 1, max: 65535, onInput: (e: Event) => update({ port: Number((e.target as HTMLInputElement).value) }) })),
          row(t('Database:'), input('database', source.database, 'postgres'), t('Connection database. Other databases and the schemas shown are chosen in the Database tool window: right-click › Choose Databases… / Choose Schemas…')),
        ]),
    row(t('User:'), input('user', source.user, h2 ? 'sa' : 'postgres')),
    row(t('Password:'), password, h2 ? t('Stored in the operating system keychain, never in settings files.') : t('Stored in the operating system keychain, never in settings files. Left empty: the one of your pgpass file.')),
    stored && h('div', { className: 'buttons-inline' }, h('button', { className: 'secondary', onClick: () => ((passwords[source.id] = null), delete copiedFrom[source.id], render()) }, t('Forget Password'))),
    !h2 && row(t('SSL mode:'), ssl),
    !h2 &&
      row(
        t('SSH tunnel:'),
        h('input', { type: 'text', value: source.ssh ?? '', placeholder: t('<none>'), onInput: (e: Event) => update({ ssh: (e.target as HTMLInputElement).value.trim() || undefined }) }),
        t('user@server, user@server:port or a name of ~/.ssh/config: the host and port above are then seen from this server. Uses the ssh program of the system with your SSH key; no local port is opened.'),
      ),
    row(t('Color:'), color, t('Tints SQL editors attached to this data source, like IntelliJ (red for production).')),
    h(
      'div',
      { className: 'row checkbox-row' },
      h('input', { type: 'checkbox', id: 'readonly', checked: source.readOnly, onChange: (e: Event) => update({ readOnly: (e.target as HTMLInputElement).checked }) }),
      h('label', { for: 'readonly' }, t('Read-only')),
      h('div', { className: 'help' }, h2 ? t('UnIntelliJ refuses changes from the SQL editor and the table editor (H2 has no read-only sessions).') : t('The server refuses any change made through this data source.')),
    ),
    h(
      'div',
      { className: 'buttons-inline' },
      h(
        'button',
        {
          className: 'secondary',
          onClick: () => {
            testStatus = 'running';
            render();
            // The form edits `sources` in place: test the current values, not those of the last render.
            const edited = current() ?? source;
            vscode.postMessage({ type: 'test', source: edited, password: passwords[edited.id] ?? undefined });
          },
        },
        t('Test Connection'),
      ),
      status,
    ),
  );
}

const DETECT_NOTES: Record<NonNullable<H2Detected['note']>, string> = {
  memory: 'In-memory database: only reachable inside the application. Make it a file (jdbc:h2:file:./data/name;AUTO_SERVER=TRUE) or start an H2 TCP server in it.',
  missing: 'The file does not exist yet: start the application once.',
  server: 'H2 server: replace ~/test with the database path or mem:name it serves.',
};

/** H2's Detect button and its proposals: URLs of the project's configuration, database files, local H2 servers. */
function renderDetect(): HTMLElement {
  const items =
    detected === 'running'
      ? [h('li', { className: 'muted' }, t('Searching…'))]
      : detected?.length === 0
        ? [h('li', { className: 'muted' }, t('No H2 database found in the workspace configuration, its files or on ports 9092–9099.'))]
        : (detected ?? []).map((d) =>
            h(
              'li',
              {
                className: d.usable ? 'detected usable' : 'detected',
                title: d.usable ? t('Use this URL') : '',
                onClick: () => {
                  if (d.usable) {
                    update(d.user ? { url: d.url, user: d.user } : { url: d.url });
                    detected = undefined;
                    render();
                  }
                },
              },
              h('code', {}, d.url),
              h('span', { className: 'muted' }, ` — ${d.origin}`),
              d.note && h('div', { className: 'help' }, t(DETECT_NOTES[d.note])),
            ),
          );
  return h(
    'div',
    { className: 'detect' },
    h(
      'div',
      { className: 'buttons-inline' },
      h(
        'button',
        {
          className: 'secondary',
          disabled: detected === 'running',
          title: t('Looks for H2 URLs in application.properties / .yml and persistence.xml, for .mv.db files and for H2 servers on ports 9092–9099'),
          onClick: () => {
            detected = 'running';
            render();
            vscode.postMessage({ type: 'detect' });
          },
        },
        t('Detect'),
      ),
    ),
    detected !== undefined && h('ul', { className: 'detected-list' }, ...items),
  );
}

function refreshFooter(): void {
  document.querySelector<HTMLButtonElement>('#apply')?.toggleAttribute('disabled', !dirty());
  const errors = document.querySelector('.errors');
  if (errors) {
    errors.textContent = problems().join(' · ');
  }
}

function render(): void {
  const app = document.getElementById('app')!;
  app.className = 'dialog';
  const toolbar = h(
    'div',
    { className: 'toolbar' },
    h('button', { className: 'tool', title: t('Add Data Source'), onClick: add }, h('span', { className: 'icon icon-add' })),
    h('button', { className: 'tool', title: t('Remove'), disabled: !current(), onClick: remove }, h('span', { className: 'icon icon-remove' })),
    h('button', { className: 'tool', title: t('Duplicate'), disabled: !current(), onClick: duplicate }, h('span', { className: 'icon icon-copy' })),
    h('button', { className: 'tool', title: t('Move Up (Alt+↑)'), disabled: !current() || sources[0]?.id === selected, onClick: () => move(-1) }, h('span', { className: 'icon icon-arrow-up' })),
    h('button', { className: 'tool', title: t('Move Down (Alt+↓)'), disabled: !current() || sources[sources.length - 1]?.id === selected, onClick: () => move(1) }, h('span', { className: 'icon icon-arrow-down' })),
  );
  app.replaceChildren(
    h('nav', { className: 'sidebar' }, toolbar, h('ul', { className: 'tree' })),
    h('main', { className: 'content' }, renderForm()),
    h(
      'footer',
      {},
      h('span', { className: 'errors' }),
      h('button', { onClick: () => save(true) }, t('OK')),
      h('button', { className: 'secondary', onClick: () => vscode.postMessage({ type: 'cancel' }) }, t('Cancel')),
      h('button', { id: 'apply', className: 'secondary', disabled: !dirty(), onClick: () => save(false) }, t('Apply')),
    ),
  );
  renderList();
  refreshFooter();
}

window.addEventListener('message', (event: MessageEvent<ToDataSourcesWebview>) => {
  const data = event.data;
  if (data.type === 'model') {
    model = data.model;
    sources = model.sources.map((s) => ({ ...s }));
    passwords = {};
    copiedFrom = {};
    if (model.selected === '__new__') {
      add();
      return;
    }
    selected = model.selected && sources.some((s) => s.id === model!.selected) ? model.selected : sources[0]?.id;
    render();
  } else if (data.type === 'detected') {
    detected = data.items;
    render();
  } else if (data.type === 'testResult') {
    testStatus = { ok: data.ok, message: data.message };
    render();
  }
});

vscode.postMessage({ type: 'ready' });

// Alt+↑ / Alt+↓ move the selected data source (outside text fields).
document.addEventListener('keydown', (e) => {
  const field = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
  if (e.altKey && !field && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
    e.preventDefault();
    move(e.key === 'ArrowUp' ? -1 : 1);
  }
});
