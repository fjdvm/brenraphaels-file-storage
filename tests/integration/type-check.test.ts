import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import request from 'supertest';
import sharp from 'sharp';
import { makeDocx, makePdf, makeXlsx } from '../support/make-files.ts';
import type { Pool } from 'pg';
import { createTestApp } from '../support/test-app.ts';
import type { FakeR2 } from '../support/fake-r2.ts';

let app: Awaited<ReturnType<typeof createTestApp>>['app'];
let pool: Pool;
let store: FakeR2;
beforeAll(async () => { ({ app, pool, store } = await createTestApp()); });
afterAll(async () => { await pool.end(); });
beforeEach(async () => { await pool.query('DELETE FROM files'); await pool.query("DELETE FROM file_audit_entries WHERE action LIKE 'file.%'"); store.objects.clear(); });

const as = (code: string) => ({ 'X-System-Code': code, 'X-Actor-Id': 'user-1' });
const text = (value: string) => new TextEncoder().encode(value);
const bytesOf = (head: number[], length = 64) => Uint8Array.from({ length }, (_, index) => head[index] ?? 0);
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const samples: Record<string, () => Promise<Uint8Array> | Uint8Array> = {
  'image/png': () => sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } }).png().toBuffer(),
  'image/jpeg': () => sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } }).jpeg().toBuffer(),
  'image/webp': () => sharp({ create: { width: 8, height: 8, channels: 3, background: 'red' } }).webp().toBuffer(),
  'image/gif': () => text('GIF89a-rest'),
  'application/pdf': () => makePdf(),
  'video/mp4': () => bytesOf([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]),
  'video/quicktime': () => bytesOf([0, 0, 0, 0x14, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20]),
  [DOCX]: () => makeDocx(),
  [XLSX]: () => makeXlsx(),
  'application/msword': () => bytesOf([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
  'application/vnd.ms-excel': () => bytesOf([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
  'text/plain': () => text('just some words'),
  'text/csv': () => text('name,total\nAna,10\n'),
};

async function requested(contentType: string, bytes: Uint8Array) {
  const response = await request(app).post('/files').set(as('HRMS')).send({
    filename: 'secret-name.bin', contentType, size: bytes.byteLength, visibility: 'private', retentionType: 'permanent',
  });
  store.upload(response.body.uploadUrl, bytes, contentType);
  return response.body.id as string;
}
const confirm = (id: string) => request(app).post(`/files/${id}/confirm`).set(as('HRMS'));
const audits = async (action: string) => (await pool.query('SELECT detail FROM file_audit_entries WHERE action = $1', [action])).rows;

test.each(Object.keys(samples))('an honest %s file becomes Active', async contentType => {
  const id = await requested(contentType, await samples[contentType]!());
  const confirmed = await confirm(id);
  expect(confirmed.status).toBe(200);
  expect(confirmed.body.status).toBe('active');
});

// The real bytes are a PNG picture, a PDF, a Windows executable and so on, but the client declared something else.
const png = () => samples['image/png']!();
test.each([
  ['an executable declared as a PDF', 'application/pdf', () => text('MZ\x90\x00 executable')],
  ['a PDF declared as a picture', 'image/png', () => samples['application/pdf']!()],
  ['a picture declared as a JPEG', 'image/jpeg', png],
  ['a picture declared as plain text', 'text/plain', png],
  ['a picture declared as a CSV', 'text/csv', png],
  ['plain text declared as a Word file', DOCX, () => text('not a zip')],
  ['a ZIP declared as a legacy Word file', 'application/msword', () => samples[DOCX]!()],
  ['text declared as a video', 'video/mp4', () => text('not a video at all')],
])('%s is rejected on confirm, leaving no File and no object', async (_name, contentType, makeBytes) => {
  const bytes = await makeBytes();
  const id = await requested(contentType, bytes);
  const confirmed = await confirm(id);
  expect(confirmed.status).toBe(422);
  expect(confirmed.body).toEqual({ error: expect.any(String), reason: 'type-mismatch' });
  expect(store.objects.size).toBe(0);
  expect((await pool.query('SELECT 1 FROM files WHERE id = $1', [id])).rowCount).toBe(0);
  const [entry] = await audits('file.rejected');
  expect(entry.detail.reason).toBe('type-mismatch');
  expect(JSON.stringify(entry.detail)).not.toContain('secret-name');
});

test('a size mismatch is also reported as type-mismatch', async () => {
  const response = await request(app).post('/files').set(as('HRMS')).send({
    filename: 'a', contentType: 'text/plain', size: 99, visibility: 'private', retentionType: 'permanent',
  });
  store.upload(response.body.uploadUrl, text('short'), 'text/plain');
  const confirmed = await confirm(response.body.id);
  expect(confirmed.status).toBe(422);
  expect(confirmed.body.reason).toBe('type-mismatch');
});

async function activeFile(contentType: string) {
  const bytes = await samples[contentType]!();
  const id = await requested(contentType, bytes);
  expect((await confirm(id)).status).toBe(200);
  return { id, bytes };
}
const replace = async (id: string, contentType: string, bytes: Uint8Array) => {
  const response = await request(app).post(`/files/${id}/replacement`).set(as('HRMS')).send({ contentType, size: bytes.byteLength });
  store.upload(response.body.uploadUrl, bytes, contentType);
  return request(app).post(`/files/${id}/replacement/confirm`).set(as('HRMS'));
};

test('a replacement whose bytes do not match is rejected and the existing File is unchanged', async () => {
  const { id, bytes } = await activeFile('application/pdf');
  const confirmed = await replace(id, 'application/pdf', text('MZ not a pdf at all'));
  expect(confirmed.status).toBe(422);
  expect(confirmed.body).toEqual({ error: expect.any(String), reason: 'type-mismatch' });
  expect(store.objects.get(`private/${id}/original`)!.body).toEqual(bytes);
  expect(store.objects.has(`private/${id}/replacement`)).toBe(false);
  const viewed = await request(app).get(`/files/${id}`).set(as('HRMS'));
  expect(viewed.body).toMatchObject({ status: 'active', size: bytes.byteLength, contentType: 'application/pdf' });
  const [entry] = await audits('file.replacement_rejected');
  expect(entry.detail.reason).toBe('type-mismatch');
});

test('an honest replacement still goes through', async () => {
  const { id } = await activeFile('application/pdf');
  const next = text('%PDF-1.7 newer');
  const confirmed = await replace(id, 'application/pdf', next);
  expect(confirmed.status).toBe(200);
  expect(confirmed.body.size).toBe(next.byteLength);
});
