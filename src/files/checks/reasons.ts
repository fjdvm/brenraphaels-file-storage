// Stable codes a Client System can map to a friendly message. Later rules add their own.
export const REJECTION_REASONS = ['type-mismatch'] as const;
export type RejectionReason = (typeof REJECTION_REASONS)[number];

export interface Rejection { reason: RejectionReason }

// What the caller is told. The wording never carries file contents, names or personal data.
export const rejectionMessage: Record<RejectionReason, string> = {
  'type-mismatch': 'The uploaded file is not the type it was declared to be',
};
