import type { CheckContext } from './pipeline.ts';
import type { Rejection } from './reasons.ts';
import { PdfTooLargeError, pdfSearchText } from './pdf-text.ts';

// A PDF name ends at whitespace or a delimiter, so /JS matches but /JSON does not.
const name = (key: string) => new RegExp(`/${key}(?=[\\s/<>\\[\\](){}%]|$)`);
const ENCRYPTED = name('Encrypt');
const ACTIVE = [name('JS'), name('JavaScript'), name('Launch'), name('EmbeddedFile'), name('EmbeddedFiles')];

// An encrypted PDF cannot be inspected, and one with a script, a launch action or an embedded file is refused.
export function pdfRules({ bytes, declaredType }: CheckContext): Rejection | null {
  if (declaredType !== 'application/pdf') return null;
  let text: string;
  try {
    text = pdfSearchText(bytes);
  } catch (error) {
    if (error instanceof PdfTooLargeError) return { reason: 'unsafe-pdf' };
    throw error;
  }
  if (ENCRYPTED.test(text)) return { reason: 'encrypted-pdf' };
  return ACTIVE.some(pattern => pattern.test(text)) ? { reason: 'unsafe-pdf' } : null;
}
