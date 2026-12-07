# Upload checks

Confirming an upload (`POST /files/:id/confirm`) or a replacement (`POST /files/:id/replacement/confirm`) checks the real bytes before the File becomes Active. Both run the same pipeline, in `src/files/checks/`.

1. The size and content type the storage reports must match what was declared.
2. The file's first bytes must match the declared type: PNG, JPEG, GIF, WebP, PDF, MP4 and MOV (an `ftyp` box), a ZIP container for DOCX and XLSX, the OLE container for DOC and XLS, and no known binary signature for `text/plain` and `text/csv`.
3. The rules for the kind of file (below).
4. The malware scan (below). It runs last, so it scans exactly the bytes that will be stored.

A file that fails is rejected with **422** and `{ "error": "<message>", "reason": "<code>" }`:

| `reason` | Meaning |
| --- | --- |
| `type-mismatch` | The size, declared type or real bytes do not agree (for example an executable declared as a PDF) |
| `malware` | The malware scanner flagged the file. Its signature name is in the audit entry only |
| `unreadable-image` | A JPEG, PNG or WebP that cannot be decoded |
| `image-too-large` | A picture over 50 megapixels (width times height) |
| `unsafe-pdf` | A PDF with JavaScript, a launch action or an embedded file (or one that inflates too large to inspect) |
| `encrypted-pdf` | An encrypted PDF |
| `unsafe-office-file` | A DOCX or XLSX that is not a real container of its type, or that holds a macro project |
| `not-text` | A `text/plain` or `text/csv` file that contains NUL bytes |

The object is removed and no File remains. A rejected replacement leaves the existing File unchanged. The audit entry (`file.rejected` or `file.replacement_rejected`) records the reason and the declared and found size and type, never contents or file names.

The malware scan: the bytes are scanned by ClamAV (a sidecar container reached on localhost). A detection is rejected as `malware`.

If the scanner cannot be reached or does not answer within `CLAMAV_TIMEOUT_MS` (30 seconds by default), the answer is **503** `{ "error", "reason": "scanner-unavailable" }` with a `Retry-After` header. Nothing is removed: the File stays Pending with its object (a replacement request stays too) and confirming again after the scanner recovers succeeds. A `file.scan_unavailable` audit entry and a log line (File id only, no contents or names) record each outage. A Pending File that waits out an outage is still discarded by the 24-hour cleanup.

## Rules by kind of file (`src/files/checks/`)

- **Pictures** (`clean-picture.ts`): a JPEG, PNG or WebP is re-encoded without EXIF, GPS, XMP or any other metadata, with its orientation applied and any colour profile converted to sRGB, so it looks the same. The cleaned bytes **replace the uploaded original** in storage (a Public picture is clean at the CDN too), the Variants are made from them, and the File's `size` is the cleaned object's actual size, which differs from the size declared at upload. GIF, MP4 and MOV are kept as uploaded.
- **PDFs** (`pdf-rules.ts`, `pdf-text.ts`): the file and every stream in it are searched, with Flate (also behind ASCII-hex or ASCII85) streams inflated and `#xx` name escapes decoded, so a keyword hidden in a compressed object stream is still found. A PDF with `/JS`, `/JavaScript`, `/Launch` or an `/EmbeddedFile` is `unsafe-pdf`; one with `/Encrypt` is `encrypted-pdf`; a stream that inflates past 32 MB is refused as `unsafe-pdf`. A clean PDF is stored unchanged.
- **DOCX and XLSX** (`office-rules.ts`, `zip-entries.ts`): the ZIP's central directory must hold the parts every real file of the type has (`[Content_Types].xml`, `_rels/.rels` and `word/document.xml` or `xl/workbook.xml`), no `vbaProject.bin` or `vbaData.xml`, and no macro-enabled content type. Legacy DOC and XLS keep only the type check and the malware scan.
- **Text and CSV** (`text-rules.ts`): a NUL byte means it is not text.

A File that passes gets `scanned_at`. Files confirmed before scanning existed keep it empty.

`GET /health` reports `scanner: "available" | "unavailable"`. An outage does not make the service unhealthy, so other routes keep working.

If the object cannot be read while checking, the confirm fails with 500 and the File stays Pending, so confirming again is safe. A File is never made Active unchecked.

Files that are already Active are not rechecked. The decision is recorded in `docs/adr/0001-uploads-are-checked-on-confirm-and-fail-closed.md`.
