import type { Rejection } from './reasons.ts';
import type { Scanner } from './scanner.ts';
import { cleanPicture } from './clean-picture.ts';
import { officeRules } from './office-rules.ts';
import { pdfRules } from './pdf-rules.ts';
import { scanBytes } from './scan-bytes.ts';
import { textRules } from './text-rules.ts';
import { typeMatches } from './type-matches.ts';

export interface CheckContext { bytes: Uint8Array; declaredType: string; scanner: Scanner }
// A check passes (null), rejects, or hands back changed bytes (a cleaned picture) that the later checks and the stored object use.
export type CheckResult = Rejection | { bytes: Uint8Array } | null;
export type Check = (context: CheckContext) => CheckResult | Promise<CheckResult>;
export type CheckOutcome = { rejection: Rejection } | { bytes: Uint8Array };

// The one place confirm and replace run their byte checks, in order. A later rule is added here, not in either flow.
// The malware scan is last so it sees exactly the bytes that will be stored.
const CHECKS: readonly Check[] = [typeMatches, textRules, pdfRules, officeRules, cleanPicture, scanBytes];

export async function checkBytes(context: CheckContext): Promise<CheckOutcome> {
  let bytes = context.bytes;
  for (const check of CHECKS) {
    const result = await check({ ...context, bytes });
    if (result && 'reason' in result) return { rejection: result };
    if (result) bytes = result.bytes;
  }
  return { bytes };
}
