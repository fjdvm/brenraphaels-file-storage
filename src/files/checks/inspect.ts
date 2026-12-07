import type { Bucket, ObjectInfo, ObjectStore } from '../../storage/object-store.ts';
import { HttpError } from '../../http/errors.ts';
import { checkBytes } from './pipeline.ts';
import { SCANNER_UNAVAILABLE, type Rejection } from './reasons.ts';
import { ScannerUnavailableError, type Scanner } from './scanner.ts';

const baseType = (type: string) => type.split(';')[0]?.trim().toLowerCase();

// `cleaned` means the bytes differ from the stored object (a picture re-encoded without metadata), so the caller stores them.
export type Inspection = { rejection: Rejection } | { unavailable: true } | { bytes: Uint8Array; cleaned: boolean };

// Confirm and replace both ask this one question: does the stored object match its declaration, and do its bytes pass every check?
// The bytes are read once and handed back, so Variants reuse them. A failed read throws: the File stays Pending (fail closed).
// A scanner that cannot answer is `unavailable`, not a rejection: nothing is removed and the caller retries.
export async function inspect(
  deps: { store: ObjectStore; scanner: Scanner }, bucket: Bucket, key: string, found: ObjectInfo, declared: { size: number; contentType: string },
): Promise<Inspection> {
  if (found.size !== declared.size || baseType(found.contentType) !== baseType(declared.contentType)) return { rejection: { reason: 'type-mismatch' } };
  const bytes = await deps.store.get(bucket, key);
  if (!bytes) throw new Error('Uploaded object disappeared while checking');
  try {
    const outcome = await checkBytes({ bytes, declaredType: declared.contentType, scanner: deps.scanner });
    return 'rejection' in outcome ? outcome : { bytes: outcome.bytes, cleaned: outcome.bytes !== bytes };
  } catch (error) {
    if (error instanceof ScannerUnavailableError) return { unavailable: true };
    throw error;
  }
}

// The retryable answer when the scanner is down. Logged without contents or file names; the File and its object stay.
export function scannerUnavailable(fileId: string) {
  console.error(`Malware scanner unavailable while checking File ${fileId}`);
  return new HttpError(503, 'The malware scanner is unavailable; try again shortly', undefined, SCANNER_UNAVAILABLE, { 'Retry-After': '30' });
}
