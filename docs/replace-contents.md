# Replace a File's contents

Any known Client System can replace an Active File's bytes without changing its id or address.

1. `POST /files/:id/replacement` with `{ "contentType": "image/png", "size": 1234 }` returns 201 with the
   File's metadata plus `uploadUrl` (PUT the bytes there with the declared content type). The bytes go to a
   staging object, not the live one. Requesting again replaces the earlier declaration.
2. `POST /files/:id/replacement/confirm` checks the staged object's size and type against the declaration. On a
   match it swaps the staged object over the original, regenerates Variants (removing stale ones if the new
   type is not a picture) and returns the File.

A mismatch returns 422 `{ "error", "reason": "type-mismatch" }`, deletes the staging object, clears the request and leaves the live File untouched.
The bytes must match the declared type (checked from the file's first bytes, not its name), the same check as on confirm; see `docs/upload-checks.md`.
Confirming with nothing requested or uploaded returns 409. An abandoned request changes nothing.
Supplying `visibility` returns 400: Visibility never changes. Pending, expired and unknown Files return 404.

Public originals (set on confirm and on replace) and Variants are stored with `Cache-Control: public, max-age=300`, so a replaced picture shows
within about 5 minutes. Audit entries: `file.replacement_requested`, `file.replaced`, `file.replacement_rejected`.

Apply migration `0006_replacement.sql` before deploying.

A replacement picture (JPEG, PNG or WebP) is cleaned like a first upload (`docs/upload-checks.md`): the stored original is the re-encoded copy without metadata, and the File's `size` becomes that copy's actual size, which can differ from the `size` declared in step 1. A replacement PDF, DOCX, XLSX or text file runs the same rules and is rejected with its reason, leaving the live File unchanged.
