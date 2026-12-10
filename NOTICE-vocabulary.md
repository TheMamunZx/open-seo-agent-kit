# Third-party vocabulary notice: Schema.org

Open SEO includes a generated, offline registry derived from the official
Schema.org vocabulary dataset.

- Vocabulary: Schema.org 30.1 (released 2026-09-16)
- Source: https://schema.org/version/latest
- Machine-readable source: official Schema.org JSON-LD exports
  (`schemaorg-current-https.jsonld`, `schemaorg-all-https.jsonld`)
- Source snapshots: `data/schemaorg/30.1/` (unmodified, checksummed)
- License: Creative Commons Attribution-ShareAlike 3.0 Unported
  (CC BY-SA 3.0) — https://creativecommons.org/licenses/by-sa/3.0/
- Attribution: Schema.org vocabulary data, copyright Schema.org contributors.

The generated files are:

- `packages/audits/src/structured-data/vocabulary/registry-data.json`
- `packages/audits/src/structured-data/vocabulary/registry-metadata.json`

They carry the same attribution and license in `registry-metadata.json`.
Derivative vocabulary data must remain available under CC BY-SA 3.0.

This notice does **not** apply to Open SEO's own source code, which is covered
by the project's own license. Schema.org vocabulary data is not claimed as the
exclusive property of Open SEO.

## Coverage

The bundled registry covers the **complete** published Schema.org 30.1
vocabulary (`coverage: "full"`): all current types (1016), properties (1694),
enumeration types (81), enumeration values (545), plus retired terms present in
the `all` export. Counts are recorded in `registry-metadata.json` and are
computed from the pinned source snapshots, not hardcoded.

## Updating

1. Check https://schema.org/docs/releases.html for a newer stable release.
2. Download the current and all JSON-LD exports into `data/schemaorg/<version>/`
   and update `checksums.json`.
3. Run `npm run generate:vocabulary` (update the version paths/args first),
   then `npm run verify:vocabulary`, `npm run typecheck`, `npm run test` and
   `npm run build`.
