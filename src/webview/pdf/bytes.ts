/**
 * The bytes of a message from the extension. VS Code delivers a `Uint8Array` as an `ArrayBuffer`, a
 * typed array from another window (so `instanceof` fails) or a plain `{ "0": …, "1": … }` object.
 */
export function toBytes(data: unknown): Uint8Array {
  const tag = Object.prototype.toString.call(data);
  if (tag === '[object ArrayBuffer]') {
    return new Uint8Array(data as ArrayBuffer);
  }
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (Array.isArray(data)) {
    return Uint8Array.from(data as number[]);
  }
  if (data && typeof data === 'object') {
    return Uint8Array.from(Object.values(data as Record<string, number>));
  }
  throw new Error('No PDF data received');
}
