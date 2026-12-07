import { crc32, deflateRawSync, deflateSync } from 'node:zlib';
import sharp from 'sharp';

const text = (value: string) => new TextEncoder().encode(value);

// A ZIP writer for building Office files: every part deflated, with real CRCs, so the reader sees an ordinary container.
export function makeZip(parts: Record<string, string>): Uint8Array {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(parts)) {
    const raw = Buffer.from(content);
    const data = deflateRawSync(raw);
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc32(raw), 14); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(nameBytes.length, 26);
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(20, 6); header.writeUInt16LE(8, 10);
    header.writeUInt32LE(crc32(raw), 16); header.writeUInt32LE(data.length, 20); header.writeUInt32LE(raw.length, 24);
    header.writeUInt16LE(nameBytes.length, 28); header.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    central.push(header, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(parts).length, 8); end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, directory, end]));
}

const CONTENT_TYPES = '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>';
export const makeDocx = (extra: Record<string, string> = {}) => makeZip({
  '[Content_Types].xml': CONTENT_TYPES, '_rels/.rels': '<Relationships/>', 'word/document.xml': '<w:document/>', ...extra,
});
export const makeXlsx = (extra: Record<string, string> = {}) => makeZip({
  '[Content_Types].xml': CONTENT_TYPES, '_rels/.rels': '<Relationships/>', 'xl/workbook.xml': '<workbook/>', ...extra,
});

// A PDF built from objects. `compress` puts the extra dictionary inside a Flate object stream, where a text search cannot see it.
export function makePdf({ pages = 1, extra = '', compress = false, hex = false }: { pages?: number; extra?: string; compress?: boolean; hex?: boolean } = {}): Uint8Array {
  const kids = Array.from({ length: pages }, (_, i) => `${i + 3} 0 R`).join(' ');
  const parts = ['%PDF-1.7', `1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj`, `2 0 obj\n<< /Type /Pages /Kids [${kids}] /Count ${pages} >>\nendobj`];
  for (let i = 0; i < pages; i++) parts.push(`${i + 3} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>\nendobj`);
  if (extra) {
    const body = compress ? deflateSync(Buffer.from(extra)) : Buffer.from(extra);
    const filter = compress ? '/Filter /FlateDecode ' : '';
    const encoded = hex ? Buffer.from(body.toString('hex') + '>') : body;
    const hexFilter = hex ? '/Filter [/ASCIIHexDecode /FlateDecode] ' : filter;
    parts.push(`99 0 obj\n<< /Type /ObjStm ${hexFilter}/Length ${encoded.length} >>\nstream\n${encoded.toString('latin1')}\nendstream\nendobj`);
  }
  parts.push('trailer\n<< /Root 1 0 R >>\n%%EOF');
  return new Uint8Array(Buffer.from(parts.join('\n'), 'latin1'));
}

// A JPEG that carries EXIF, GPS and an orientation, so cleaning has something to remove.
export async function makeTaggedJpeg(width = 40, height = 20): Promise<Uint8Array> {
  return new Uint8Array(await sharp({ create: { width, height, channels: 3, background: { r: 200, g: 30, b: 30 } } })
    .withExif({ IFD0: { Copyright: 'secret-owner', ImageDescription: 'secret-place' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '14/1 35/1 0/1', GPSLongitudeRef: 'E', GPSLongitude: '121/1 0/1 0/1' } })
    .withMetadata({ orientation: 6 }).jpeg().toBuffer());
}
export { text };
