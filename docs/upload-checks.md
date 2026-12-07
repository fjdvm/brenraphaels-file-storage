# Upload checks

Confirming an upload (`POST /files/:id/confirm`) or a replacement (`POST /files/:id/replacement/confirm`) checks the real bytes before the File becomes Active. Both run the same pipeline, in `src/files/checks/`.

1. The size and content type the storage reports must match what was declared.
2. The file's first bytes must match the declared type: PNG, JPEG, GIF, WebP, PDF, MP4 and MOV (an `ftyp` box), a ZIP container for DOCX and XLSX, the OLE container for DOC and XLS, and no known binary signature for `text/plain` and `text/csv`.

A file that fails is rejected with **422** and `{ "error": "<message>", "reason": "<code>" }`:

| `reason` | Meaning |
| --- | --- |
| `type-mismatch` | The size, declared type or real bytes do not agree (for example an executable declared as a PDF) |

The object is removed and no File remains. A rejected replacement leaves the existing File unchanged. The audit entry (`file.rejected` or `file.replacement_rejected`) records the reason and the declared and found size and type, never contents or file names.

If the object cannot be read while checking, the confirm fails with 500 and the File stays Pending, so confirming again is safe. A File is never made Active unchecked.

Files that are already Active are not rechecked. The decision is recorded in `docs/adr/0001-uploads-are-checked-on-confirm-and-fail-closed.md`.
