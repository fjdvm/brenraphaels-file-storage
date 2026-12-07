import type { CheckContext } from './pipeline.ts';
import type { Rejection } from './reasons.ts';
import { listEntries, readEntry, ZipError } from './zip-entries.ts';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
// The parts every real file of the type has. A ZIP renamed to .xlsx lacks them.
const REQUIRED: Record<string, readonly string[]> = {
  [DOCX]: ['[Content_Types].xml', '_rels/.rels', 'word/document.xml'],
  [XLSX]: ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml'],
};
const MACRO_PART = /(^|\/)vba(Project|Data)\.(bin|xml)$/i;
const MACRO_TYPE = /macroEnabled|vbaProject/i;

// A DOCX or XLSX must be a real container of its type and carry no macro project. Legacy DOC and XLS are not opened here.
export function officeRules({ bytes, declaredType }: CheckContext): Rejection | null {
  const required = REQUIRED[declaredType];
  if (!required) return null;
  try {
    const entries = listEntries(bytes);
    const names = new Set(entries.map(entry => entry.name));
    if (!required.every(part => names.has(part))) return { reason: 'unsafe-office-file' };
    if (entries.some(entry => MACRO_PART.test(entry.name))) return { reason: 'unsafe-office-file' };
    const types = entries.find(entry => entry.name === '[Content_Types].xml');
    return types && MACRO_TYPE.test(readEntry(bytes, types)) ? { reason: 'unsafe-office-file' } : null;
  } catch (error) {
    if (error instanceof ZipError) return { reason: 'unsafe-office-file' };
    throw error;
  }
}
