// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SavedConfigData } from '../../src/run/runConfigLogic';
import type { FromRunWebview, RunConfigsModel } from '../../src/run/runProtocol';

const sent: FromRunWebview[] = [];
(globalThis as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: (m: FromRunWebview) => sent.push(m) });

const npm: SavedConfigData = { id: 'n', name: 'start', packageJson: 'file:///p/package.json', script: 'start', args: '', env: '' };
const model: RunConfigsModel = {
  configs: [npm],
  packages: [{ path: 'file:///p/package.json', label: 'p', scripts: ['start'] }],
  targets: [
    { sourceId: 'a', database: 'app', label: 'local › app' },
    { sourceId: 'a', database: 'audit', label: 'local › audit' },
  ],
  launches: [],
};
const receive = (data: unknown) => window.dispatchEvent(new MessageEvent('message', { data }));
const button = (text: string) => [...document.querySelectorAll('button')].find((b) => (b.textContent ?? '').trim() === text)!;
const saved = (): SavedConfigData[] => {
  button('OK').click();
  return (sent.filter((m) => m.type === 'save').at(-1) as { configs: SavedConfigData[] }).configs;
};
const addScript = (): string => {
  document.querySelector<HTMLElement>('button[title="Add New Configuration"]')!.click();
  button('Database Script').click();
  button('Browse…').click();
  return (sent.at(-1) as { id: string }).id;
};

describe('Run/Debug Configurations webview', () => {
  beforeEach(async () => {
    vi.resetModules();
    sent.length = 0;
    document.body.innerHTML = '<div id="app"></div>';
    await import('../../src/webview/runConfigs');
    receive({ type: 'model', model });
  });

  it('adds a database script named after its file, run on the chosen database', () => {
    const id = addScript();
    receive({ type: 'file', id, file: 'C:\\sql\\wipe.sql' });
    const select = document.querySelector('select')!;
    expect(select.selectedOptions[0].textContent).toBe('Ask at each run');
    select.value = '1';
    select.dispatchEvent(new Event('change'));
    expect(saved()).toEqual([npm, { kind: 'sql', id, name: 'wipe', file: 'C:\\sql\\wipe.sql', sourceId: 'a', database: 'audit', schema: '' }]);
  });

  it('keeps the name the user gave', () => {
    const id = addScript();
    const name = document.querySelector<HTMLInputElement>('.group input')!;
    name.value = 'Empty the databases';
    name.dispatchEvent(new Event('input'));
    receive({ type: 'file', id, file: '/sql/wipe.sql' });
    expect(saved()[1].name).toBe('Empty the databases');
  });

  it('keeps a script whose data source was deleted', () => {
    const script: SavedConfigData = { kind: 'sql', id: 's', name: 'wipe', file: '/wipe.sql', sourceId: 'gone', database: '', schema: '' };
    receive({ type: 'model', model: { ...model, configs: [script], selected: 's' } });
    expect(document.querySelector('select')!.selectedOptions[0].textContent).toBe('<deleted data source>');
    expect(saved()).toEqual([script]);
  });

  it('does not bring back a configuration deleted elsewhere, and keeps the other changes', () => {
    const id = addScript();
    receive({ type: 'file', id, file: '/sql/wipe.sql' });
    receive({ type: 'removed', id: 'n' });
    expect(saved().map((c) => c.id)).toEqual([id]);
  });

  it('keeps unsaved changes when another configuration is asked for', () => {
    const script: SavedConfigData = { kind: 'sql', id: 's', name: 'wipe', file: '/wipe.sql', sourceId: '', database: '', schema: '' };
    receive({ type: 'model', model: { ...model, configs: [npm, script], selected: 'n' } });
    const name = () => document.querySelector<HTMLInputElement>('.group input')!;
    name().value = 'serve';
    name().dispatchEvent(new Event('input'));
    receive({ type: 'model', model: { ...model, configs: [npm, script], selected: 's' } });
    expect(name().value).toBe('wipe');
    expect(saved()).toEqual([{ ...npm, name: 'serve' }, script]);
  });
});
