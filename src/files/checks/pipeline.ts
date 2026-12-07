import type { Rejection } from './reasons.ts';
import type { Scanner } from './scanner.ts';
import { scanBytes } from './scan-bytes.ts';
import { typeMatches } from './type-matches.ts';

export interface CheckContext { bytes: Uint8Array; declaredType: string; scanner: Scanner }
export type Check = (context: CheckContext) => Rejection | null | Promise<Rejection | null>;

// The one place confirm and replace run their byte checks, in order. A later rule is added here, not in either flow.
const CHECKS: readonly Check[] = [typeMatches, scanBytes];

export async function checkBytes(context: CheckContext): Promise<Rejection | null> {
  for (const check of CHECKS) {
    const rejection = await check(context);
    if (rejection) return rejection;
  }
  return null;
}
