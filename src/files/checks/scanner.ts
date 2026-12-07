export type ScanVerdict = { clean: true } | { clean: false; signature: string };

// The malware scanner the service talks to, like ObjectStore for R2: production uses clamd, tests use a fake.
export interface Scanner {
  /** Scans the bytes. Throws ScannerUnavailableError when the scanner cannot be reached or does not answer in time. */
  scan(bytes: Uint8Array): Promise<ScanVerdict>;
  /** True when the scanner answers; never throws. */
  ping(): Promise<boolean>;
}

// A scan that could not complete. The File must stay Pending: it is never made Active unscanned.
export class ScannerUnavailableError extends Error {
  constructor(message = 'The malware scanner is unavailable') { super(message); }
}
