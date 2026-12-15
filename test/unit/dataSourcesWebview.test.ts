// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import type { FromDataSourcesWebview } from '../../src/database/dataSourcesProtocol';
import type { DataSource } from '../../src/database/dataSourceLogic';

const sent: FromDataSourcesWebview[] = [];
(globalThis as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: (m: FromDataSourcesWebview) => sent.push(m), getState: () => undefined, setState: () => undefined });

const source = (id: string): DataSource => ({ id, name: `db ${id}`, driver: 'postgresql', host: 'localhost', port: 5432, database: 'app', user: 'me', ssl: 'prefer', readOnly: false, color: 'none' });
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const click = (selector: string) => document.querySelector<HTMLElement>(selector)!.click();

describe('Data Sources webview', () => {
  beforeAll(async () => {
    document.body.innerHTML = '<div id="app"></div>';
    await import('../../src/webview/dataSources');
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'model', model: { sources: [source('a'), source('b')], withPassword: ['a'], selected: 'a' } } }));
    await flush();
  });

  it('a duplicate takes the stored password of the original, without it passing through the window', () => {
    click('button[title="Duplicate"]');
    expect(document.querySelector<HTMLInputElement>('input[type="password"]')!.placeholder).toBe('<stored securely>');
    click('button:not(.secondary):not(.tool)');
    const save = sent.find((m) => m.type === 'save');
    expect(save).toMatchObject({ type: 'save', passwords: {}, copies: { [(save as { sources: DataSource[] }).sources[2].id]: 'a' } });
  });

  it('a duplicate of a source without stored password copies nothing', async () => {
    sent.length = 0;
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'model', model: { sources: [source('a'), source('b')], withPassword: ['a'], selected: 'b' } } }));
    await flush();
    click('button[title="Duplicate"]');
    click('button:not(.secondary):not(.tool)');
    expect(sent.find((m) => m.type === 'save')).toMatchObject({ copies: {} });
  });
});
