import { inflateSync } from 'node:zlib';

// Hidden keywords sit inside compressed streams, so a plain text search is not enough. This returns the whole file as text plus
// every stream decoded (Flate, with ASCII-hex or ASCII85 wrapped around it), and gives up on a stream that inflates too large.
const MAX_STREAM_BYTES = 32 * 1024 * 1024;
export class PdfTooLargeError extends Error {}

const latin1 = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1');

function fromHex(text: string) {
  const digits = text.replace(/>.*$/s, '').replace(/[^0-9a-fA-F]/g, '');
  return Buffer.from(digits.length % 2 ? `${digits}0` : digits, 'hex');
}

function fromAscii85(text: string) {
  const body = text.replace(/^\s*<~/, '').replace(/~>.*$/s, '').replace(/\s/g, '').replace(/z/g, '!!!!!');
  const out: number[] = [];
  for (let i = 0; i < body.length; i += 5) {
    const group = body.slice(i, i + 5);
    let value = 0;
    for (let k = 0; k < 5; k++) value = value * 85 + ((group.charCodeAt(k) || 117) - 33);
    const chunk = [(value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255];
    out.push(...chunk.slice(0, group.length < 5 ? group.length - 1 : 4));
  }
  return Buffer.from(out);
}

function tryInflate(data: Uint8Array): Buffer | null {
  try {
    return inflateSync(data, { maxOutputLength: MAX_STREAM_BYTES });
  } catch (error) {
    if ((error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') throw new PdfTooLargeError();
    return null;
  }
}

function decodeStream(raw: Buffer): Buffer[] {
  const text = raw.toString('latin1');
  const candidates = [raw, fromHex(text), fromAscii85(text)];
  return candidates.flatMap(candidate => tryInflate(candidate) ?? []);
}

export function pdfSearchText(bytes: Uint8Array): string {
  const whole = latin1(bytes);
  const parts = [whole];
  for (const match of whole.matchAll(/stream\r?\n/g)) {
    const start = match.index + match[0].length;
    const end = whole.indexOf('endstream', start);
    if (end < 0) continue;
    for (const decoded of decodeStream(Buffer.from(whole.slice(start, end), 'latin1'))) parts.push(decoded.toString('latin1'));
  }
  // Names may hide letters as #xx; read them as the viewer does.
  return parts.join('\n').replace(/#([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}
