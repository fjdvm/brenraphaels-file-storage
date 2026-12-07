# Upload checks

Confirming an upload (`POST /files/:id/confirm`) or a replacement (`POST /files/:id/replacement/confirm`) checks the real bytes before the File becomes Active. Both run the same pipeline, in `src/files/checks/`.

1. The size and content type the storage reports must match what was declared.
2. The file's first bytes must match the declared type: PNG, JPEG, GIF, WebP, PDF, MP4 and MOV (an `ftyp` box), a ZIP container for DOCX and XLSX, the OLE container for DOC and XLS, and no known binary signature for `text/plain` and `text/csv`.

A file that fails is rejected with **422** and `{ "error": "<message>", "reason": "<code>" }`:

| `reason` | Meaning |
| --- | --- |
| `type-mismatch` | The size, declared type or real bytes do not agree (for example an executable declared as a PDF) |
| `malware` | The malware scanner flagged the file. Its signature name is in the audit entry only |

The object is removed and no File remains. A rejected replacement leaves the existing File unchanged. The audit entry (`file.rejected` or `file.replacement_rejected`) records the reason and the declared and found size and type, never contents or file names.

3. The bytes are scanned by ClamAV (a sidecar container reached on localhost). A detection is rejected as `malware`.

If the scanner cannot be reached or does not answer within `CLAMAV_TIMEOUT_MS` (30 seconds by default), the answer is **503** `{ "error", "reason": "scanner-unavailable" }` with a `Retry-After` header. Nothing is removed: the File stays Pending with its object (a replacement request stays too) and confirming again after the scanner recovers succeeds. A `file.scan_unavailable` audit entry and a log line (File id only, no contents or names) record each outage. A Pending File that waits out an outage is still discarded by the 24-hour cleanup.

A File that passes gets `scanned_at`. Files confirmed before scanning existed keep it empty.

`GET /health` reports `scanner: "available" | "unavailable"`. An outage does not make the service unhealthy, so other routes keep working.

If the object cannot be read while checking, the confirm fails with 500 and the File stays Pending, so confirming again is safe. A File is never made Active unchecked.

Files that are already Active are not rechecked. The decision is recorded in `docs/adr/0001-uploads-are-checked-on-confirm-and-fail-closed.md`.
