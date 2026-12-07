import type { Rejection } from './reasons.ts';
import { sniffType, type SniffedKind } from './sniff-type.ts';
import type { CheckContext } from './pipeline.ts';

// Which real types each declared content type may have. Text has no signature, so it must look like none of the others.
const EXPECTED: Record<string, readonly SniffedKind[]> = {
  'image/png': ['png'],
  'image/jpeg': ['jpeg'],
  'image/gif': ['gif'],
  'image/webp': ['webp'],
  'application/pdf': ['pdf'],
  'video/mp4': ['iso-media'],
  'video/quicktime': ['iso-media'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['zip'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['zip'],
  'application/msword': ['ole'],
  'application/vnd.ms-excel': ['ole'],
  'text/plain': ['unknown'],
  'text/csv': ['unknown'],
};

export function typeMatches({ bytes, declaredType }: CheckContext): Rejection | null {
  const allowed = EXPECTED[declaredType];
  return allowed?.includes(sniffType(bytes)) ? null : { reason: 'type-mismatch' };
}
