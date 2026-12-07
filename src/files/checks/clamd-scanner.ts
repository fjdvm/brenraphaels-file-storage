import { connect } from 'node:net';
import { ScannerUnavailableError, type ScanVerdict, type Scanner } from './scanner.ts';

export interface ClamdOptions { host: string; port: number; timeoutMs: number }

const CHUNK_BYTES = 64 * 1024;

// Talks to clamd over TCP with its INSTREAM command: length-prefixed chunks, a zero-length end, one reply line.
// Errors and replies never carry the file's bytes or name, only the scanner's own verdict text.
export class ClamdScanner implements Scanner {
  private readonly options: ClamdOptions;
  constructor(options: ClamdOptions) { this.options = options; }

  private exchange(command: string, body?: Uint8Array): Promise<string> {
    const { host, port, timeoutMs } = this.options;
    return new Promise((resolve, reject) => {
      const socket = connect({ host, port });
      const chunks: Buffer[] = [];
      let settled = false;
      const finish = (error: Error | null, reply?: string) => {
        if (settled) return;
        settled = true;
        socket.destroy();
        if (error) reject(new ScannerUnavailableError(error.message)); else resolve(reply ?? '');
      };
      socket.setTimeout(timeoutMs, () => finish(new Error('The malware scanner timed out')));
      socket.on('error', error => finish(new Error(`The malware scanner could not be reached (${(error as NodeJS.ErrnoException).code ?? 'error'})`)));
      // clamd closes the connection after one reply, or answers a NUL-terminated line at once.
      socket.on('data', (data: Buffer) => {
        chunks.push(data);
        const reply = Buffer.concat(chunks);
        if (reply.includes(0)) finish(null, reply.toString('utf8').replace(/\0.*$/s, '').trim());
      });
      socket.on('end', () => finish(null, Buffer.concat(chunks).toString('utf8').replace(/\0/g, '').trim()));
      socket.on('connect', () => {
        socket.write(`z${command}\0`);
        if (!body) return;
        for (let offset = 0; offset < body.byteLength; offset += CHUNK_BYTES) {
          const chunk = body.subarray(offset, offset + CHUNK_BYTES);
          const size = Buffer.alloc(4);
          size.writeUInt32BE(chunk.byteLength);
          socket.write(size);
          socket.write(chunk);
        }
        socket.write(Buffer.alloc(4));
      });
    });
  }

  async scan(bytes: Uint8Array): Promise<ScanVerdict> {
    const reply = await this.exchange('INSTREAM', bytes);
    if (reply.endsWith(' OK')) return { clean: true };
    const found = /^stream: (.+) FOUND$/.exec(reply);
    if (found) return { clean: false, signature: found[1]! };
    // Anything else (an ERROR line, a size-limit refusal, nothing) means the file was not scanned.
    throw new ScannerUnavailableError('The malware scanner did not give a verdict');
  }

  async ping(): Promise<boolean> {
    try { return (await this.exchange('PING')) === 'PONG'; } catch { return false; }
  }
}
