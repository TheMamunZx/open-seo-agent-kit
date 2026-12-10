# Schema.org 30.1 source snapshots

Unmodified official machine-readable exports used to generate the Open SEO
Schema.org vocabulary registry.

- Release: Schema.org 30.1 (2026-09-16)
- Downloaded from: https://schema.org/version/30.1/
  - `schemaorg-current-https.jsonld`
  - `schemaorg-all-https.jsonld`
- License: Creative Commons Attribution-ShareAlike 3.0 (CC BY-SA 3.0)
- Attribution: Schema.org vocabulary data, copyright Schema.org contributors.

SHA-256 checksums (`checksums.json`):

| File | SHA-256 |
|---|---|
| schemaorg-current-https.jsonld | 0A4B8C4C910FC831EC8695196510973390906A5EE34DC6B862DFEC4D21A12F74 |
| schemaorg-all-https.jsonld | 07E7C663DBC12A0937581745E59A98ED12B8698F38E8E3B03650287D9DF88AE5 |

These files are kept byte-for-byte as published and must not be edited. The
`current` export contains all terms in all sections of the current vocabulary;
the `all` export additionally contains retired terms.

Regenerate the registry from these snapshots with `npm run generate:vocabulary`
and verify it with `npm run verify:vocabulary`.
