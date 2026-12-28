import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { decodeOutput, RunOutput } from '../../src/testing/runOutput';

const dir = mkdtempSync(join(tmpdir(), 'unintellij-output-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('output of a run', () => {
  it('comes line by line, then the rest at the end', () => {
    const file = join(dir, 'a.log');
    const output = new RunOutput(file);
    expect(output.read()).toBe('');
    writeFileSync(file, '\u001b[31mone\u001b[0m\r\ntw');
    expect(output.read()).toBe('one\n');
    appendFileSync(file, 'o é\nthree');
    expect(output.read()).toBe('two é\n');
    expect(output.read()).toBe('');
    expect(output.read(true)).toBe('three');
    expect(output.text).toBe('one\ntwo é\nthree');
  });

  it('reads what Windows writes', () => {
    expect(decodeOutput(Buffer.from([0x72, 0xe9, 0x75, 0x73, 0x73, 0x69]))).toBe('réussi');
    const file = join(dir, 'b.log');
    writeFileSync(file, Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('réussi\r\n', 'utf16le')]));
    const output = new RunOutput(file);
    expect([output.read(), output.read(true)]).toEqual(['', 'réussi\n']);
  });
});
