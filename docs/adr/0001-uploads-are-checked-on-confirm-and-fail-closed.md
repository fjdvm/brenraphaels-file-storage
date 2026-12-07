# Uploads are checked on confirm and fail closed

Status: accepted (spec #37, first step: real file type, ticket #38)

## Context

An upload reaches R2 directly through a signed address, so file-storage only sees the bytes afterwards. Until now a confirm compared the object's size and declared content type and never looked at the bytes, so a renamed executable became an Active File and was served to Staff and Customers.

## Decision

- **The check is at confirm.** `confirmUpload` and `confirmReplacement` read the object's bytes once and run them through one pipeline (`src/files/checks/pipeline.ts`) before a File becomes Active or a replacement goes live. A new rule is a small module added to that pipeline; neither flow changes.
- **Rejection reuses the existing 422 path.** The object is removed, no File remains (a rejected replacement leaves the existing File unchanged), an audit entry is written, and the caller receives `422 { error, reason }`. There is no new File status and no second lifecycle. `reason` is a stable code a Client System can map to a friendly message. `type-mismatch` came first; the malware scan, the picture, PDF, Office and text rules each added their own (see `docs/upload-checks.md`).
- **Fail closed.** If the bytes cannot be read, the confirm fails and the File stays Pending; it is never made Active unchecked. The same rule will apply to the malware scanner: an outage answers "try again shortly" instead of skipping the scan.
- **No content in logs.** Audit entries carry the reason, never file contents, names or personal data.

## Consequences

- Files already Active are untouched; nothing is rescanned.
- Confirming now reads the object once. Variants reuse those bytes instead of reading it again.
- Clients must treat any 422 from confirm or replace as a rejected upload and read `reason`.
