import { createServer, type Server, type Socket } from 'node:net';
import { afterEach, expect, test } from 'vitest';
import { ClamdScanner } from '../../src/files/checks/clamd-scanner.ts';
import { ScannerUnavailableError } from '../../src/files/checks/scanner.ts';

let server: Server | undefined;
afterEach(() => new Promise<void>(resolve => { if (server) server.close(() => resolve()); else resolve(); }));

// A stand-in for clamd: records what it was sent and answers with `reply`.
async function listen(handler: (socket: Socket, received: Buffer[]) => void) {
  const received: Buffer[] = [];
  server = createServer(socket => { socket.on('data', (data: Buffer) => received.push(data)); handler(socket, received); });
  await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  return { scanner: new ClamdScanner({ host: '127.0.0.1', port, timeoutMs: 300 }), received };
}
const whenEnded = (socket: Socket, reply: string) => socket.on('data', (data: Buffer) => { if (data.subarray(-4).equals(Buffer.alloc(4))) socket.end(`${reply}\0`); });

test('streams the bytes as length-prefixed chunks and reads a clean verdict', async () => {
  const { scanner, received } = await listen(socket => whenEnded(socket, 'stream: OK'));
  const bytes = new Uint8Array(70_000).fill(7);
  expect(await scanner.scan(bytes)).toEqual({ clean: true });
  const sent = Buffer.concat(received);
  expect(sent.subarray(0, 10).toString()).toBe('zINSTREAM\0');
  expect(sent.readUInt32BE(10)).toBe(64 * 1024);
  expect(sent.subarray(-4).equals(Buffer.alloc(4))).toBe(true);
});

test('reads a detection and its signature name', async () => {
  const { scanner } = await listen(socket => whenEnded(socket, 'stream: Eicar-Test-Signature FOUND'));
  expect(await scanner.scan(new Uint8Array([1, 2, 3]))).toEqual({ clean: false, signature: 'Eicar-Test-Signature' });
});

test('an error reply means the file was not scanned', async () => {
  const { scanner } = await listen(socket => whenEnded(socket, 'INSTREAM size limit exceeded. ERROR'));
  await expect(scanner.scan(new Uint8Array([1]))).rejects.toBeInstanceOf(ScannerUnavailableError);
});

test('a scanner that never answers times out as unavailable', async () => {
  const { scanner } = await listen(() => {});
  await expect(scanner.scan(new Uint8Array([1]))).rejects.toBeInstanceOf(ScannerUnavailableError);
});

test('a scanner that cannot be reached is unavailable, and ping reports it without throwing', async () => {
  const scanner = new ClamdScanner({ host: '127.0.0.1', port: 1, timeoutMs: 300 });
  await expect(scanner.scan(new Uint8Array([1]))).rejects.toBeInstanceOf(ScannerUnavailableError);
  expect(await scanner.ping()).toBe(false);
});

test('ping is true when clamd answers PONG', async () => {
  const { scanner } = await listen(socket => socket.on('data', (data: Buffer) => { if (data.toString().startsWith('zPING')) socket.end('PONG\0'); }));
  expect(await scanner.ping()).toBe(true);
});
