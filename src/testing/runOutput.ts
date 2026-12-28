import { closeSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs';
import { withoutColors } from './results';

/** UTF-8, else what Windows programs write; PowerShell 5 redirects in UTF-16. */
export function decodeOutput(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

const clean = (text: string): string => withoutColors(text).replace(/\r\n?/g, '\n');

/** Follows the file where a command writes its output. */
export class RunOutput {
  private position = 0;
  text = '';

  constructor(private readonly file: string) {}

  /** The whole lines written since the last call; the rest too once the command has `ended`. */
  read(ended = false): string {
    let bytes: Buffer;
    try {
      bytes = this.newBytes();
    } catch {
      return ''; // not written yet
    }
    const utf16 = this.position === 0 && bytes[0] === 0xff && bytes[1] === 0xfe;
    const length = ended ? bytes.length : utf16 ? 0 : bytes.lastIndexOf(10) + 1;
    this.position += length;
    const text = clean(decodeOutput(bytes.subarray(0, length)));
    this.text += text;
    return text;
  }

  private newBytes(): Buffer {
    if (this.position === 0) {
      return readFileSync(this.file);
    }
    const descriptor = openSync(this.file, 'r');
    try {
      const bytes = Buffer.alloc(Math.max(0, fstatSync(descriptor).size - this.position));
      return bytes.subarray(0, readSync(descriptor, bytes, 0, bytes.length, this.position));
    } finally {
      closeSync(descriptor);
    }
  }
}
