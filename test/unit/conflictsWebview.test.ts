// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest';
import type { ConflictRow, FromConflictsView } from '../../src/vcs/conflictsProtocol';

const sent: FromConflictsView[] = [];
(globalThis as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: (m: FromConflictsView) => sent.push(m) });

const row = (name: string, extra: Partial<ConflictRow> = {}): ConflictRow => ({ path: `/repo/${name}`, name, dir: '', yours: 'modified', theirs: 'modified', mergeable: true, ...extra });
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const deliver = async (model: unknown) => {
  window.dispatchEvent(new MessageEvent('message', { data: { type: 'model', model } }));
  await flush();
};
const tr = (name: string) => [...document.querySelectorAll<HTMLElement>('tbody tr')].find((r) => r.querySelector('.file')?.textContent === name)!;
const button = (text: string) => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === text)!;

describe('Conflicts dialog webview', () => {
  beforeAll(async () => {
    document.body.innerHTML = '<div id="app"></div>';
    await import('../../src/webview/conflicts');
  });

  it('asks for the model when it opens', () => {
    expect(sent[0]).toEqual({ type: 'ready' });
  });

  it('lists the files with what each side did', async () => {
    await deliver({ operation: 'rebase', files: [row('A.java'), row('B.java', { yours: 'deleted', mergeable: false })] });
    expect(document.querySelector('.heading')!.textContent).toBe('The rebase stopped: there are conflicts in 2 files.');
    expect([...tr('B.java').querySelectorAll('td')].map((td) => td.textContent)).toEqual(['B.java', 'Deleted', 'Modified']);
    expect(document.querySelector('.hint')!.textContent).toContain('rebase');
  });

  it('accepts a side for the selected files', async () => {
    expect(button('Accept Yours').disabled).toBe(true);
    tr('A.java').click();
    tr('B.java').dispatchEvent(new MouseEvent('click', { shiftKey: true, bubbles: true }));
    button('Accept Theirs').click();
    expect(sent.at(-1)).toEqual({ type: 'accept', side: 'theirs', paths: ['/repo/A.java', '/repo/B.java'] });
    button('Accept Yours').click();
    expect(sent.at(-1)).toEqual({ type: 'accept', side: 'yours', paths: ['/repo/A.java', '/repo/B.java'] });
  });

  it('merges one file at a time, and only one both sides changed', async () => {
    tr('A.java').click();
    expect(button('Merge…').disabled).toBe(false);
    button('Merge…').click();
    expect(sent.at(-1)).toEqual({ type: 'merge', path: '/repo/A.java' });
    tr('B.java').click();
    expect(button('Merge…').disabled).toBe(true);
    tr('A.java').dispatchEvent(new MouseEvent('click', { ctrlKey: true, bubbles: true }));
    expect(button('Merge…').disabled).toBe(true);
  });

  it('offers to abort a checkout in conflict only', async () => {
    expect(button('Abort Checkout')).toBeUndefined();
    await deliver({ checkout: true, files: [row('A.java'), row('B.java', { yours: 'deleted', mergeable: false })] });
    button('Abort Checkout').click();
    expect(sent.at(-1)).toEqual({ type: 'abort' });
    expect(document.querySelector('.hint')!.textContent).toContain('your changes');
    tr('B.java').click();
  });

  it('drops resolved files from the selection and says so when none is left', async () => {
    await deliver({ files: [row('B.java', { yours: 'deleted', mergeable: false })] });
    expect(button('Accept Yours').disabled).toBe(false);
    await deliver({ files: [] });
    expect(document.querySelector('.empty')!.textContent).toBe('No merge conflicts.');
  });
  it('still offers to go on with the operation once the conflicts were resolved elsewhere', async () => {
    await deliver({ operation: 'rebase', files: [] });
    expect(document.querySelector('.heading')!.textContent).toBe('All conflicts are resolved.');
    button('Continue Rebase').click();
    expect(sent.at(-1)).toEqual({ type: 'continue' });
    button('Abort Rebase').click();
    expect(sent.at(-1)).toEqual({ type: 'abort' });
  });
});
