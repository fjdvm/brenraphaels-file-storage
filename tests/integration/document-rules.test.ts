import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
import type { Pool } from 'pg';
import { createTestApp } from '../support/test-app.ts';
import type { FakeR2 } from '../support/fake-r2.ts';
import { makeDocx, makePdf, makeTaggedJpeg, makeXlsx, text } from '../support/make-files.ts';

let app: Awaited<ReturnType<typeof createTestApp>>['app'];
let pool: Pool;
let store: FakeR2;
beforeAll(async () => { ({ app, pool, store } = await createTestApp()); });
afterAll(async () => { await pool.end(); });
beforeEach(async () => { await pool.query('DELETE FROM files'); await pool.query("DELETE FROM file_audit_entries WHERE action LIKE 'file.%'"); store.objects.clear(); });

const as = (code: string) => ({ 'X-System-Code': code, 'X-Actor-Id': 'user-1' });
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

async function upload(bytes: Uint8Array, contentType: string, visibility = 'public') {
  const response = await request(app).post('/files').set(as('HRMS')).send({
    filename: 'secret-name.bin', contentType, size: bytes.byteLength, visibility, retentionType: 'permanent',
  });
  store.upload(response.body.uploadUrl, bytes, contentType);
  return response.body.id as string;
}
const confirm = (id: string) => request(app).post(`/files/${id}/confirm`).set(as('HRMS'));
const audits = async (action: string) => (await pool.query('SELECT detail FROM file_audit_entries WHERE action = $1', [action])).rows;
const stored = (id: string, visibility = 'public') => store.objects.get(`${visibility}/${id}/original`)!.body;
const noObjects = () => expect(store.objects.size).toBe(0);
const noFile = async () => expect((await pool.query('SELECT count(*)::int AS n FROM files')).rows[0].n).toBe(0);

async function expectRejected(bytes: Uint8Array, contentType: string, reason: string) {
  const id = await upload(bytes, contentType);
  const response = await confirm(id);
  expect(response.status).toBe(422);
  expect(response.body.reason).toBe(reason);
  noObjects();
  await noFile();
  const [entry] = await audits('file.rejected');
  expect(entry.detail).toMatchObject({ reason });
  expect(JSON.stringify(entry.detail)).not.toMatch(/secret-name/);
}

// --- Pictures ---------------------------------------------------------------------------------------------------------

test('a JPEG with EXIF and GPS comes out clean: the stored original and every Variant carry no metadata', async () => {
  const tagged = await makeTaggedJpeg();
  expect((await sharp(tagged).metadata()).exif).toBeDefined();
  const id = await upload(tagged, 'image/jpeg');
  const response = await confirm(id);
  expect(response.status).toBe(200);
  for (const key of ['original', 'small.webp', 'medium.webp', 'large.webp']) {
    const bytes = store.objects.get(`public/${id}/${key}`)!.body;
    const metadata = await sharp(bytes).metadata();
    expect(metadata.exif, key).toBeUndefined();
    expect(metadata.xmp, key).toBeUndefined();
    expect(metadata.icc, key).toBeUndefined();
    expect(Buffer.from(bytes).toString('latin1'), key).not.toMatch(/Exif|secret-owner|secret-place|GPS/);
  }
});

test('orientation is applied: a picture tagged "rotate 90" is stored upright and looks the same', async () => {
  const tagged = await makeTaggedJpeg(40, 20);
  const before = await sharp(tagged).rotate().raw().toBuffer({ resolveWithObject: true });
  const id = await upload(tagged, 'image/jpeg');
  expect((await confirm(id)).status).toBe(200);
  const metadata = await sharp(stored(id)).metadata();
  expect(metadata.orientation).toBeUndefined();
  expect([metadata.width, metadata.height]).toEqual([before.info.width, before.info.height]);
  const after = await sharp(stored(id)).raw().toBuffer({ resolveWithObject: true });
  // The same orientation and colour (JPEG is lossy, so allow a small difference).
  expect(Math.abs(after.data[0]! - before.data[0]!)).toBeLessThan(12);
  expect(Math.abs(after.data[1]! - before.data[1]!)).toBeLessThan(12);
});

test('the File size is the size of the cleaned stored object, on confirm and in the record', async () => {
  const tagged = await makeTaggedJpeg();
  const id = await upload(tagged, 'image/jpeg');
  const response = await confirm(id);
  expect(response.body.size).toBe(stored(id).byteLength);
  expect(response.body.size).not.toBe(tagged.byteLength);
  expect(Number((await pool.query('SELECT size FROM files WHERE id = $1', [id])).rows[0].size)).toBe(stored(id).byteLength);
  const viewed = await request(app).get(`/files/${id}`).set(as('HRMS'));
  expect(viewed.body.size).toBe(stored(id).byteLength);
});

test('PNG and WebP are cleaned too, and a clean picture still decodes with its original size', async () => {
  for (const [type, bytes] of [
    ['image/png', await sharp({ create: { width: 30, height: 10, channels: 3, background: 'blue' } }).withExif({ IFD0: { Copyright: 'secret-owner' } }).png().toBuffer()],
    ['image/webp', await sharp({ create: { width: 30, height: 10, channels: 3, background: 'blue' } }).withExif({ IFD0: { Copyright: 'secret-owner' } }).webp().toBuffer()],
  ] as const) {
    const id = await upload(new Uint8Array(bytes), type);
    expect((await confirm(id)).status).toBe(200);
    const metadata = await sharp(stored(id)).metadata();
    expect(metadata).toMatchObject({ width: 30, height: 10 });
    expect(metadata.exif).toBeUndefined();
    expect(Buffer.from(stored(id)).toString('latin1')).not.toContain('secret-owner');
  }
});

test('a Private picture is cleaned as well', async () => {
  const id = await upload(await makeTaggedJpeg(), 'image/jpeg', 'private');
  expect((await confirm(id)).status).toBe(200);
  expect((await sharp(stored(id, 'private')).metadata()).exif).toBeUndefined();
});

test('GIF, MP4 and MOV are kept exactly as uploaded', async () => {
  const gif = text('GIF89a-kept-as-is');
  const mp4 = new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 1, 2, 3]);
  const mov = new Uint8Array([0, 0, 0, 0x14, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20, 9, 9]);
  for (const [type, bytes] of [['image/gif', gif], ['video/mp4', mp4], ['video/quicktime', mov]] as const) {
    const id = await upload(bytes, type);
    const response = await confirm(id);
    expect(response.status).toBe(200);
    expect(stored(id)).toEqual(bytes);
    expect(response.body.size).toBe(bytes.byteLength);
  }
});

test('a corrupt picture is rejected as unreadable-image, leaving no File and no object', async () => {
  const good = await makeTaggedJpeg();
  await expectRejected(good.subarray(0, 120), 'image/jpeg', 'unreadable-image');
  await expectRejected(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5, 6]), 'image/jpeg', 'unreadable-image');
  await expectRejected(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]), 'image/png', 'unreadable-image');
});

test('a picture over about 50 megapixels is rejected as image-too-large, leaving no File and no object', async () => {
  const big = await sharp({ create: { width: 8000, height: 7000, channels: 3, background: 'white' } }).png({ compressionLevel: 9 }).toBuffer();
  expect(big.byteLength).toBeLessThan(5 * 1024 * 1024);
  await expectRejected(new Uint8Array(big), 'image/png', 'image-too-large');
}, 60_000);

test('replacing a File\'s contents with a tagged picture goes through the same cleaning', async () => {
  const id = await upload(await sharp({ create: { width: 20, height: 20, channels: 3, background: 'red' } }).png().toBuffer().then(b => new Uint8Array(b)), 'image/png');
  await confirm(id);
  const tagged = await makeTaggedJpeg();
  const requested = await request(app).post(`/files/${id}/replacement`).set(as('POS')).send({ contentType: 'image/jpeg', size: tagged.byteLength });
  store.upload(requested.body.uploadUrl, tagged, 'image/jpeg');
  const response = await request(app).post(`/files/${id}/replacement/confirm`).set(as('POS'));
  expect(response.status).toBe(200);
  expect(response.body.size).toBe(stored(id).byteLength);
  expect((await sharp(stored(id)).metadata()).exif).toBeUndefined();
  expect(store.objects.has(`public/${id}/replacement`)).toBe(false);
  for (const name of ['small', 'medium', 'large']) expect((await sharp(store.objects.get(`public/${id}/${name}.webp`)!.body).metadata()).exif).toBeUndefined();
});

test('a corrupt replacement picture is rejected and the live File is unchanged', async () => {
  const original = new Uint8Array(await sharp({ create: { width: 20, height: 20, channels: 3, background: 'red' } }).png().toBuffer());
  const id = await upload(original, 'image/png');
  await confirm(id);
  const kept = stored(id);
  const broken = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const requested = await request(app).post(`/files/${id}/replacement`).set(as('POS')).send({ contentType: 'image/png', size: broken.byteLength });
  store.upload(requested.body.uploadUrl, broken, 'image/png');
  const response = await request(app).post(`/files/${id}/replacement/confirm`).set(as('POS'));
  expect(response.status).toBe(422);
  expect(response.body.reason).toBe('unreadable-image');
  expect(stored(id)).toEqual(kept);
  expect(store.objects.has(`public/${id}/replacement`)).toBe(false);
  expect((await audits('file.replacement_rejected'))[0]!.detail).toMatchObject({ reason: 'unreadable-image' });
});

// --- PDFs -------------------------------------------------------------------------------------------------------------

test.each([
  ['JavaScript in plain text', makePdf({ extra: '<< /S /JavaScript /JS (app.alert(1)) >>' })],
  ['JavaScript inside a compressed object stream', makePdf({ extra: '<< /S /JavaScript /JS (app.alert(1)) >>', compress: true })],
  ['JavaScript behind ASCII-hex and Flate', makePdf({ extra: '<< /S /JavaScript /JS (app.alert(1)) >>', compress: true, hex: true })],
  ['JavaScript with its name hidden as #xx', makePdf({ extra: '<< /S /Java#53cript /J#53 (app.alert(1)) >>' })],
  ['a launch action', makePdf({ extra: '<< /S /Launch /F (cmd.exe) >>' })],
  ['a launch action in a compressed stream', makePdf({ extra: '<< /S /Launch /F (cmd.exe) >>', compress: true })],
  ['an embedded file', makePdf({ extra: '<< /Type /Filespec /EF << /F 5 0 R >> /Subtype /EmbeddedFile >>' })],
  ['an embedded file in a compressed stream', makePdf({ extra: '<< /Names << /EmbeddedFiles 7 0 R >> >>', compress: true })],
])('a PDF with %s is rejected as unsafe-pdf', async (_name, pdf) => {
  await expectRejected(pdf, 'application/pdf', 'unsafe-pdf');
});

test('an encrypted PDF is rejected as encrypted-pdf', async () => {
  const encrypted = text('%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R /Encrypt 9 0 R >>\n%%EOF');
  await expectRejected(encrypted, 'application/pdf', 'encrypted-pdf');
});

test('a clean multi-page PDF becomes Active, and a name that only starts like a keyword does not trip the rule', async () => {
  const id = await upload(makePdf({ pages: 5, extra: '<< /Title (JSON export) /Producer (JSDoc) /Keywords (/JSON) >>', compress: true }), 'application/pdf', 'private');
  const response = await confirm(id);
  expect(response.status).toBe(200);
  expect(response.body.status).toBe('active');
  expect(stored(id, 'private')).toEqual(makePdf({ pages: 5, extra: '<< /Title (JSON export) /Producer (JSDoc) /Keywords (/JSON) >>', compress: true }));
});

test('a PDF whose stream inflates enormously is refused rather than expanded', async () => {
  const bomb = makePdf({ extra: 'A'.repeat(40 * 1024 * 1024), compress: true });
  expect(bomb.byteLength).toBeLessThan(1024 * 1024);
  await expectRejected(bomb, 'application/pdf', 'unsafe-pdf');
}, 60_000);

test('a replacement PDF with JavaScript is rejected and the live PDF is unchanged', async () => {
  const clean = makePdf({ pages: 2 });
  const id = await upload(clean, 'application/pdf', 'private');
  await confirm(id);
  const bad = makePdf({ extra: '<< /S /JavaScript /JS (x) >>', compress: true });
  const requested = await request(app).post(`/files/${id}/replacement`).set(as('POS')).send({ contentType: 'application/pdf', size: bad.byteLength });
  store.upload(requested.body.uploadUrl, bad, 'application/pdf');
  const response = await request(app).post(`/files/${id}/replacement/confirm`).set(as('POS'));
  expect(response.status).toBe(422);
  expect(response.body.reason).toBe('unsafe-pdf');
  expect(stored(id, 'private')).toEqual(clean);
  expect((await audits('file.replacement_rejected'))[0]!.detail).toMatchObject({ reason: 'unsafe-pdf' });
});

// --- Office files and text --------------------------------------------------------------------------------------------

test('genuine DOCX and XLSX become Active, unchanged', async () => {
  for (const [type, bytes] of [[DOCX, makeDocx()], [XLSX, makeXlsx()]] as const) {
    const id = await upload(bytes, type);
    expect((await confirm(id)).status).toBe(200);
    expect(stored(id)).toEqual(bytes);
  }
});

test.each([
  ['a ZIP renamed to .xlsx', XLSX, () => makeDocx()],
  ['a ZIP with other parts declared as a DOCX', DOCX, () => makeXlsx()],
  ['a DOCX that holds a macro project', DOCX, () => makeDocx({ 'word/vbaProject.bin': 'binary' })],
  ['an XLSX that holds a macro project', XLSX, () => makeXlsx({ 'xl/vbaProject.bin': 'binary' })],
  ['an XLSX whose content types say macro-enabled', XLSX, () => makeXlsx({ '[Content_Types].xml': '<Types><Override PartName="/xl/workbook.xml" ContentType="application/vnd.ms-excel.sheet.macroEnabled.main+xml"/></Types>' })],
  ['a ZIP that is cut short', XLSX, () => makeXlsx().subarray(0, 60)],
  ['a ZIP with a broken central directory', DOCX, () => { const zip = makeDocx().slice(); zip.fill(0x41, zip.length - 18, zip.length - 10); return zip; }],
])('%s is rejected as unsafe-office-file', async (_name, type, make) => {
  await expectRejected(make(), type, 'unsafe-office-file');
});

test('legacy DOC and XLS keep only the type check', async () => {
  const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 7, 7, 7]);
  for (const type of ['application/msword', 'application/vnd.ms-excel']) {
    const id = await upload(ole, type);
    expect((await confirm(id)).status).toBe(200);
    expect(stored(id)).toEqual(ole);
  }
});

test('text and CSV with NUL bytes are rejected as not-text; a normal CSV and plain text pass', async () => {
  await expectRejected(new Uint8Array([104, 105, 0, 33]), 'text/plain', 'not-text');
  await expectRejected(text('a,b\n1,2\u0000\n'), 'text/csv', 'not-text');
  const csv = text('name,total\nAna,10\nBen,20\n');
  const id = await upload(csv, 'text/csv');
  expect((await confirm(id)).status).toBe(200);
  expect(stored(id)).toEqual(csv);
  const note = text('Just a note with accents: café, piña, 日本語.');
  const noteId = await upload(note, 'text/plain');
  expect((await confirm(noteId)).status).toBe(200);
});

test('a replacement runs the same Office and text rules', async () => {
  const id = await upload(text('hello'), 'text/plain');
  await confirm(id);
  const bad = new Uint8Array([1, 0, 2]);
  const requested = await request(app).post(`/files/${id}/replacement`).set(as('POS')).send({ contentType: 'text/plain', size: bad.byteLength });
  store.upload(requested.body.uploadUrl, bad, 'text/plain');
  const response = await request(app).post(`/files/${id}/replacement/confirm`).set(as('POS'));
  expect(response.status).toBe(422);
  expect(response.body.reason).toBe('not-text');
  expect(stored(id)).toEqual(text('hello'));
});

test('a rejection never reveals file contents or names in the response', async () => {
  const id = await upload(makePdf({ extra: '<< /S /JavaScript /JS (secret-payload) >>' }), 'application/pdf');
  const response = await confirm(id);
  expect(JSON.stringify(response.body)).not.toMatch(/secret-payload|secret-name|JavaScript/);
  expect(Object.keys(response.body).sort()).toEqual(['error', 'reason']);
});
