import type { CheckContext } from './pipeline.ts';
import type { Rejection } from './reasons.ts';

// Rejects a file the scanner flags. The signature goes on the rejection for the audit entry only, never to the caller.
// A scanner that cannot answer throws ScannerUnavailableError, which the flows turn into a retryable 503.
export async function scanBytes({ bytes, scanner }: CheckContext): Promise<Rejection | null> {
  const verdict = await scanner.scan(bytes);
  return verdict.clean ? null : { reason: 'malware', signature: verdict.signature };
}
