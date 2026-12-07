import { ScannerUnavailableError, type ScanVerdict, type Scanner } from '../../src/files/checks/scanner.ts';

// The standard EICAR antivirus test string: harmless, and every scanner reports it as malware.
export const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';

// Stands in for clamd. It flags the EICAR string, and `down` plays an outage.
export class FakeScanner implements Scanner {
  down = false;
  scanned = 0;
  async scan(bytes: Uint8Array): Promise<ScanVerdict> {
    if (this.down) throw new ScannerUnavailableError();
    this.scanned++;
    return new TextDecoder('latin1').decode(bytes).includes(EICAR) ? { clean: false, signature: 'Eicar-Test-Signature' } : { clean: true };
  }
  async ping() { return !this.down; }
}
