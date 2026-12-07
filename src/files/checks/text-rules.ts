import type { CheckContext } from './pipeline.ts';
import type { Rejection } from './reasons.ts';

const TEXT_TYPES = new Set(['text/plain', 'text/csv']);

// Plain text and CSV never hold a NUL byte; one means the file is really something else (or UTF-16, which is not accepted).
export function textRules({ bytes, declaredType }: CheckContext): Rejection | null {
  return TEXT_TYPES.has(declaredType) && bytes.includes(0) ? { reason: 'not-text' } : null;
}
