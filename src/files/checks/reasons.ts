// Stable codes a Client System can map to a friendly message. Later rules add their own.
export const REJECTION_REASONS = ['type-mismatch', 'malware'] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

// `signature` is the scanner's name for what it found. It is written to the audit entry only and never returned.
export interface Rejection { reason: RejectionReason; signature?: string }

// Not a rejection: the check could not run, so the File stays Pending and the caller may retry.
export const SCANNER_UNAVAILABLE = 'scanner-unavailable';

// What the caller is told. The wording never carries file contents, names or personal data.
export const rejectionMessage: Record<RejectionReason, string> = {
  'type-mismatch': 'The uploaded file is not the type it was declared to be',
  malware: 'The uploaded file was found to contain malware',
};
