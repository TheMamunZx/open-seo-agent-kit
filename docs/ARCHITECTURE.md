# Architecture — Open SEO

**Applies to:** v0.1.0  
**Status:** Implemented — all 5 `@open-seo-agent-kit/*` packages (`core`, `crawler`, `audits`, `cli`, `mcp`) published on npm  
**Governing decision:** `docs/DECISIONS/ADR-0001.md`

## 1. Design principles

| Principle | Meaning for Open SEO |
|---|---|
| Agent-agnostic | No dependency on Claude Code or any single vendor. Core library is pure TypeScript; agent integrations are thin adapters. |
| SEO / GEO / AEO first-class | GEO and AEO are separate audit modules with equal status to technical and on-page SEO. |
| Read-only by default | Auditing never writes to the target website. Fixes require explicit authorization + repository access. |
| No mandatory paid API | Everything works with public, unauthenticated data. Paid sources are opt-in, key-gated adapters. |
| No unnecessary database | State is JSON files in the working directory. No database in the initial product. |
| No frontend dashboard | Output is Markdown/JSON reports and CLI. Agents consume structured output directly. |
| Evidence-backed | Every finding cites page, element, status code, rule, and severity. Scores are labeled as heuristics. |
| Secure by design | URL safety, SSRF/private-network/DNS-rebinding/redirect protection, rate limits, secret sanitization. |

## 2. Implemented package: `@open-seo-agent-kit/core`

Phase 1 implements a single workspace package:

```
packages/core/
├── package.json          # @open-seo-agent-kit/core, ESM, exports map
├── tsconfig.json         # Strict TypeScript, composite build
├── src/
│   ├── index.ts          # Public API exports
│   ├── types.ts          # All shared types and measurement model
│   └── audit-engine.ts   # Pluggable audit engine
└── test/
    ├── types.test.ts     # Type/model validation tests
    └── audit-engine.test.ts  # Audit engine behavior tests
```

### Public API exports

| Export | Kind | Description |
|---|---|---|
| `AuditTarget` | type | Website URL and domain being audited |
| `AuditContext` | type | Execution context with `AbortSignal` |
| `FindingEvidence` | type | Traceable evidence supporting a finding |
| `MeasurementState` | type | Discriminated union: `measured` \| `estimated` \| `notMeasured` \| `unavailable` |
| `FindingSeverity` | type | `critical` \| `high` \| `medium` \| `low` \| `info` |
| `FindingImpact` | type | `high` \| `medium` \| `low` |
| `AuditStatus` | type | `pending` \| `running` \| `completed` \| `cancelled` \| `failed` |
| `Finding` | type | Single audit finding with evidence and measurement state |
| `AuditModuleResult` | type | Result from a single audit module |
| `AuditResult` | type | Complete result of an audit run |
| `AuditModule` | type | Interface for pluggable audit modules |
| `AuditEngine` | class | Pluggable audit engine |

### Audit Engine behavior

`AuditEngine` is a minimal, pluggable engine with no SEO-specific logic:

- **Module registration**: `register(module)` adds modules in deterministic order
- **Execution**: `execute(target, signal?)` runs all modules against the target
- **Deterministic order**: Modules execute in registration order
- **Error isolation**: Module failures are captured per-module; other modules continue
- **Cancellation**: Cooperative cancellation via `AbortSignal`:
  - If the signal is already aborted, no modules execute (`status: 'cancelled'`).
  - Before each module, the engine checks `signal.aborted`; if aborted, execution stops.
  - After each module resolves, the engine checks `signal.aborted`; if aborted, execution stops.
  - If a module throws an `AbortError` while the signal is aborted, the module is
    classified as `cancelled` (not `failed`).
  - If a module throws any other error, it is classified as `failed` and remaining
    modules continue to execute.
  - Modules must cooperatively observe `AbortSignal`; the engine cannot forcibly
    stop non-cooperative code.
  - The engine's running state is always released, including on error and
    cancellation paths (via `finally`).
- **Status**: Returns `completed`, `cancelled`, or `failed` with timestamps and duration

No SEO rules, crawling, or fetching logic exists in this package.

## 3. Package boundaries (npm workspaces)

| Package | Responsibility | Depends on | Status |
|---|---|---|---|
| `@open-seo-agent-kit/core` | Shared types, measurement model, finding model, audit engine | none | **Implemented (Phase 1)** |
| `@open-seo-agent-kit/crawler` | Secure HTTP transport: URL validation, IP classification, DNS-pinned lookup, Safe HTTP client, response limits | `@open-seo-agent-kit/core` | **Implemented (Phase 2A)** |
| `@open-seo-agent-kit/audits` | Audit capabilities as internal modules (technical SEO implemented) | `@open-seo-agent-kit/core`, `@open-seo-agent-kit/crawler` | **Implemented (Phase 3A)** |
| `@open-seo-agent-kit/cli` | Cross-platform CLI, orchestrates audits | `@open-seo-agent-kit/core`, `@open-seo-agent-kit/crawler`, `@open-seo-agent-kit/audits` | **Implemented (Phase CLI.1)** |
| `@open-seo-agent-kit/mcp` | Stdio MCP server exposing `open_seo_audit` | `@open-seo-agent-kit/core`, `@open-seo-agent-kit/crawler`, `@open-seo-agent-kit/audits`, `@modelcontextprotocol/server` | **Implemented (Phase MCP.1)** |

Individual audit capabilities are internal modules within `@open-seo-agent-kit/audits` initially. Separate packages (e.g., `@open-seo-agent-kit/fixes`, `@open-seo-agent-kit/report`) are introduced only when their implementation phase arrives and their boundaries justify separation.

Agent-specific skill/command definitions live under `skills/`, `integrations/`, and `plugins/` and are **not** npm packages — they follow the Agent Skills `SKILL.md` format.

## 3.5 Plugin packaging and distribution

Open SEO is distributed to agents through portable plugin packages. The core SEO/GEO/AEO capabilities live in the `@open-seo-agent-kit/*` npm packages and are **independent of any agent-specific configuration**. Plugin packaging is a thin distribution layer that points agents at the shared CLI/MCP entry points.

### Portable Agent Skills (all agents)

Every agent integration uses Agent Skills (`SKILL.md` per the [Agent Skills specification](https://agentskills.io/specification)) as the common, cross-agent component. Skills are discovered from `skills/` directories and reference the Open SEO CLI or MCP server for execution. A single skill definition can be reused across Claude Code, OpenCode, Gemini CLI, Cursor, Copilot, and Codex.

### Agent Plugins 1.0 packaging

For clients that conform to the [Agent Plugins Specification 1.0.0](https://agent-plugins.org/specification), Open SEO ships a plugin directory with:

| File | Purpose | Schema |
|---|---|---|
| `plugin.json` | Required closed-schema manifest | `https://agent-plugins.org/schemas/1.0.0/plugin.schema.json` |
| `skills/<name>/SKILL.md` | Agent Skills components | Agent Skills specification |
| `mcp.json` | MCP server configuration | `https://agent-plugins.org/schemas/1.0.0/mcp.schema.json` |

Key constraints:
- `plugin.json` is closed: only `$schema`, `name`, `version`, `description`, `author`, `homepage`, `repository`, `license`, `keywords`, and `extensions` are permitted. Client-specific data goes under `extensions`.
- `$schema` identifies the Agent Plugins version targeted. Clients do not fetch schemas at load time.
- Skills are discovered from immediate child directories of `skills/` containing `SKILL.md`.
- MCP servers are configured in `mcp.json` with `stdio`, `streamable-http`, or `sse` transports.

### Antigravity Native Plugin packaging

For Google Antigravity, Open SEO ships a dedicated native plugin adapter under `.antigravity-plugin/`:

| File | Purpose | Schema |
|---|---|---|
| `.antigravity-plugin/plugin.json` | Required manifest (takes precedence over root `plugin.json` in multi-provider repos) | `https://antigravity.google/schemas/v1/plugin.json` |
| `skills/<name>/SKILL.md` | Agent Skills components | Agent Skills specification |
| `mcp_config.json` | MCP server configuration | Antigravity native format |
| `agents/`, `rules/`, `hooks.json` | Optional Antigravity-specific components | Antigravity native format |

Key differences from Agent Plugins 1.0:
- Manifest location: `.antigravity-plugin/plugin.json` (or root `plugin.json` as fallback), not root `plugin.json`.
- MCP config filename: `mcp_config.json`, not `mcp.json`.
- Manifest schema: `https://antigravity.google/schemas/v1/plugin.json`, not the Agent Plugins schema.
- Antigravity supports additional component types (`agents`, `rules`, `hooks`) that are outside Agent Plugins v1.
- Name constraints differ: Antigravity requires kebab-case `^[a-z0-9]+(-[a-z0-9]+)*$`; Agent Plugins allows `a-z`, `0-9`, `-`, `.`.

### No duplicated business logic

Plugin packages contain **no SEO business logic**. `SKILL.md` files instruct the agent to invoke the Open SEO CLI (`open-seo audit <url>`) or the MCP server (`@open-seo-agent-kit/mcp`). All crawling, auditing, scoring, and reporting logic lives exclusively in the `@open-seo-agent-kit/*` npm packages. The plugin layer is purely manifest + skill references.

### Generation and validation

A generation/validation mechanism produces provider-specific packaging from a single source of truth:

- **Source of truth**: the shared `skills/open-seo-audit/SKILL.md` and the `@open-seo-agent-kit/cli` + `@open-seo-agent-kit/mcp` entry points.
- **Agent Plugins 1.0 output**: `plugin.json` + `skills/` + `mcp.json`, validated against the Agent Plugins schemas.
- **Antigravity output**: `.antigravity-plugin/plugin.json` + `skills/` + `mcp_config.json` + optional `agents/`/`rules/`/`hooks.json`, validated with `agy plugin validate --strict`.
- **Validation in CI**: `skills-ref validate` for `SKILL.md` files; plugin manifests validated against their respective schemas; `mcp.json`/`mcp_config.json` validated against MCP server schemas.

### Honest compatibility

Compatibility is claimed **only** for agents where the plugin package has been installed, validated, and tested end-to-end. `docs/COMPATIBILITY.md` is a plan, not a promise. Antigravity compatibility requires testing with `agy plugin validate` and `agy plugin install` before being claimed.

## 4. Core data model (`@open-seo-agent-kit/core`)

```ts
interface AuditTarget {
  readonly url: string;
  readonly domain: string;
}

interface AuditContext {
  readonly target: AuditTarget;
  readonly signal: AbortSignal;
  readonly startedAt: Date;
}

interface FindingEvidence {
  readonly selector?: string;
  readonly content: string;
  readonly sourceUrl: string;
  readonly retrievedAt: Date;
}

type MeasurementState =
  | { readonly kind: 'measured'; readonly evidence: FindingEvidence }
  | { readonly kind: 'estimated'; readonly method: string }
  | { readonly kind: 'notMeasured'; readonly reason: string }
  | { readonly kind: 'unavailable'; readonly reason: string };

type FindingSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';
type FindingImpact = 'high' | 'medium' | 'low';
type AuditStatus = 'pending' | 'running' | 'completed' | 'cancelled' | 'failed';

interface Finding {
  readonly id: string;
  readonly module: string;
  readonly rule: string;
  readonly title: string;
  readonly description: string;
  readonly severity: FindingSeverity;
  readonly impact: FindingImpact;
  readonly url: string;
  readonly selector?: string;
  readonly evidence: FindingEvidence | null;
  readonly recommendation: string;
  readonly measurementState: MeasurementState;
}

interface AuditModuleResult {
  readonly module: string;
  readonly findings: readonly Finding[];
  readonly status: 'completed' | 'failed' | 'cancelled';
  readonly error?: Error;
}

interface AuditResult {
  readonly target: AuditTarget;
  readonly status: AuditStatus;
  readonly modules: readonly AuditModuleResult[];
  readonly findings: readonly Finding[];
  readonly startedAt: Date;
  readonly finishedAt: Date;
  readonly durationMs: number;
}

interface AuditModule {
  readonly name: string;
  execute(target: AuditTarget, context: AuditContext): Promise<AuditModuleResult>;
}
```

### Measurement model rules

- **measured**: must carry supporting `FindingEvidence` with `sourceUrl`, `content`, and `retrievedAt`
- **estimated**: must identify the estimation `method`
- **notMeasured**: must provide a `reason`
- **unavailable**: must provide a `reason` explaining why measurement could not be obtained
- Never represent missing data as zero. Never invent measurements.

## 4.5 Implemented package: `@open-seo-agent-kit/crawler` (Phase 2A)

The crawler is the single network entry point. It depends on `@open-seo-agent-kit/core`; core never depends on crawler.

```
packages/crawler/
├── package.json          # @open-seo-agent-kit/crawler, ESM, exports map, depends on @open-seo-agent-kit/core
├── tsconfig.json         # Strict TS + noUncheckedIndexedAccess, composite build
├── src/
│   ├── index.ts          # Public API exports
│   ├── errors.ts         # Typed error hierarchy
│   ├── ip.ts             # IP parsing + IANA classification (SSRF)
│   ├── url.ts            # URL validation + normalization
│   ├── dns.ts            # Per-connection resolve+validate, pinned lookup
│   ├── limits.ts         # Streaming compressed/decompressed size enforcement
│   └── http.ts           # SafeHttpClient (GET, manual redirects, TLS)
└── test/
    ├── ip.test.ts, url.test.ts, dns.test.ts, limits.test.ts, http.test.ts
    └── fixtures/         # Self-signed TLS certs for local HTTPS tests
```

### Layers

| Module | Responsibility |
|---|---|
| `ip.ts` | Parse IPv4/IPv6, normalize IPv4-mapped IPv6, classify against IANA registries, deny-by-default |
| `url.ts` | Scheme/credential/port policy, IDN punycoding, IP-literal rejection, normalization (`normalizeUrl`, `validateUrl`) |
| `dns.ts` | Resolve A+AAAA, validate every answer, exact authorization, `createPinnedLookup`, `Resolver.cancel()` on abort |
| `limits.ts` | Count real streamed bytes (compressed + decompressed), zlib decode, abort on overflow |
| `http.ts` | `SafeHttpClient.get`: pinned connection, TLS verification + SNI, manual redirects, timeout, AbortSignal |
| `robots.ts` | RFC 9309 parser + policy matching, status handling, crawl-delay, sitemaps |
| `sitemap.ts` | Streaming saxes XML parsing, urlset/index, gzip, same-origin, cycle protection |
| `html.ts` | parse5 link discovery (`a`/`area`/`link`), normalization, dedupe |
| `scheduler.ts` | Bounded per-origin queue: concurrency + minimum start interval |
| `crawler.ts` | `WebsiteCrawler`: deterministic BFS, robots/sitemap integration, limits, cancellation |

### Design notes

- **Rebinding safety** comes from doing resolution and validation inside the socket `lookup` callback (`createPinnedLookup`), not a separate preflight. Node connects to exactly the address the callback returns.
- **Deny-by-default** classification means new or obscure special-purpose ranges are rejected unless explicitly in the global-unicast allow path.
- **Cancellable DNS only**: resolution uses explicit A/AAAA queries through a `Resolver`; on abort, `Resolver.cancel()` stops outstanding queries. There is no `getaddrinfo` fallback on the secure path (it cannot be cancelled). Family-specific NODATA is tolerated when the other family yields usable public answers; the hostname is rejected only when neither family is usable or any answer is forbidden.
- **Frozen crawl scope**: the seed redirect chain establishes the effective origin; it is frozen thereafter. Out-of-scope redirect targets from discovered pages are reported and never scheduled. Robots cross-authority redirects remain RFC 9309-compliant, and sitemaps stay same-origin.
- **Testability seams**: the combined resolver (`resolve`), per-family resolver (`dnsResolver`), and a `ca` option allow deterministic tests without disabling verification.

## 4.6 Implemented package: `@open-seo-agent-kit/audits` (Phase 3A)

Depends on `@open-seo-agent-kit/core` and `@open-seo-agent-kit/crawler`.

```
packages/audits/src/
  index.ts
  technical/
    index.ts
    technical-audit.ts       # TechnicalSeoAuditModule (AuditModule)
    rule-context.ts          # RuleContext + TechnicalRule
    finding.ts               # evidence/finding builders, directive parsing
    rules/
      index.ts               # ordered TECHNICAL_RULES
      availability.ts indexability.ts canonical.ts metadata.ts
      headings.ts redirects.ts https.ts
      security-headers.ts tls.ts mobile.ts
    site-rules/
      index.ts               # ordered SITE_RULES (run once per CrawlResult)
      sitemap-consistency.ts internal-links.ts url-variants.ts util.ts
```

**Site-level rules (Phase 3B.1):** `SITE_RULES` run once against the same `CrawlResult` after the per-page rules, each isolated in its own try/catch: sitemap consistency, internal link health, and URL variant clustering. No site rule fetches independently.

**Crawler link model:** `CrawlPageResult.links` holds bounded `PageLink` observations (`targetUrl`, `href`, `element`, `rel`, `internal`), capped at `MAX_LINKS_PER_PAGE` (1000). `linksComplete` is `false` when the cap was hit, so the audit never claims complete graph coverage.

**Phase 3B.2 observations:** `CrawlPageResult.securityHeaders` holds bounded, separate multi-values for HSTS, CSP, CSP-Report-Only, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, X-Frame-Options (`complete=false` on limit). `CrawlPageResult.tls` holds bounded TLS metadata (protocol, cipher, certificate validFrom/validTo, subjectAltName, authorization result) captured from the established socket. `DocumentSignals.viewport` holds bounded viewport declarations with parsed properties. CSP policies are never merged; certificate chains, keys, and session secrets are never stored.

**Execution:** `TechnicalSeoAuditModule.execute(target, context)` injects a `CrawlProvider` (satisfied by `WebsiteCrawler`), runs exactly one crawl with `context.signal` forwarded, builds a `RuleContext` (page index by requested/final URL, duplicate title/description sets), and applies each rule per page in deterministic order. Rule exceptions are isolated. Findings are deduplicated by ID. Status is `cancelled` if the crawl was cancelled or the signal aborted, else `completed`; `failed` only if the crawl throws while not aborted.

**Evidence model:** findings are built via `makeFinding`, which derives a deterministic ID (`rule:url[:suffix]`) and a `measurementState`. When observed evidence is supplied the state is `measured` with a `FindingEvidence` (content, source URL, retrieval time); otherwise an explicit `notMeasured`/`unavailable` reason is required.

**Phase 3B.3 performance (`src/performance/`):** `thresholds.ts` (pure LCP/INP/CLS rating + overall assessment), `comparison.ts` (field-vs-lab guards), `performance-provider.ts` (fixed Google-endpoint transport, key redaction, origin allow-list), `providers/crux-provider.ts` (field), `providers/pagespeed-provider.ts` (lab), `rules/performance-rules.ts` (findings + `createPerformanceSiteRules`). Providers reuse the seed URL from `CrawlResult` and never crawl the site; CrUX and PSI failures are isolated per provider.

**Phase 4A on-page (`packages/audits/src/onpage/`, `packages/crawler/src/content-signals.ts`):** the crawler extracts bounded `ContentSignals` (region selection main→article→role=main→body, word/paragraph/list/table counts, headings ≤100, images ≤200, 250 KiB text cap, `extractionComplete`) and enriched `PageLink` (anchor text, aria-label, image alt). On-page rules (`content-structure`, `heading-quality`, `image-alt`, `link-text`) run as site rules over the same `CrawlResult`. Static HTML only: CSS/rendered visibility is never claimed.

**Phase 4B.1 editorial (`packages/audits/src/onpage/editorial.ts`, `packages/crawler/src/editorial-signals.ts`):** the crawler extracts bounded `EditorialSignals` (authors with method/confidence, publisher metadata, dates with raw values preserved). Editorial rules (`authorship`, `publisher-transparency`, `source-attribution`, `publication-dates`) run as site rules over the same `CrawlResult`. They separate observable signals, heuristic observations, and unverifiable claims (expertise, identity, reputation, accuracy, trust), and never compute an E-E-A-T or trust score.

**Phase 4B.2 content quality (`packages/audits/src/onpage/content-quality.ts`, `packages/crawler/src/content-signals.ts`):** `ContentSignals.paragraphs` holds bounded `ParagraphObservation`s (fingerprint, snippet ≤512, word count, order; ≤100). Rules: `content-integrity` (empty region, placeholders, incomplete extraction), `content-repetition` (exact normalized matches across ≥3 pages, deterministic cluster IDs, short fragments ignored), `content-paragraph-structure` (distribution, long paragraphs, English-only conservative sentence estimate). No quality/originality/AI/people-first/E-E-A-T score.

**Phase 5A structured data (`packages/crawler/src/structured-data.ts`, `packages/audits/src/structured-data/`):** `extractStructuredData` produces bounded `StructuredDataObservation`s for JSON-LD (full-ish graph walk), Microdata (itemscope/itemtype/itemprop/itemid, nested scopes, itemref marked partial) and RDFa (documented subset: vocab/typeof/property/resource/about/prefix, unresolved prefixes preserved). Limits are clamped to hard maximums and enforced during parsing. Diagnostics: inventory, JSON-LD syntax, entity structure, duplicate identity, legacy vocabulary. Schema.org extraction is separate from Google Rich Results eligibility.

**Phase 5B.1 vocabulary validation (`packages/audits/src/structured-data/vocabulary/`):** an offline, generated registry pinned to Schema.org 30.1 (`registry-data.json` + `registry-metadata.json`) covers the complete published vocabulary: all current types, properties, enumerations, multiple inheritance, `domainIncludes`, `rangeIncludes`, retired terms, official `supersededBy` replacements and equivalent HTTP/HTTPS URIs. `validateSchemaVocabulary(page)` runs over the existing crawl result (no second crawl, no network) and emits `unknown-schema-type`, `retired-schema-type`, `unknown-schema-property`, `retired-schema-property`, `domain-includes-mismatch`, `range-includes-mismatch`, `unresolved-context`, `unresolved-inheritance` and `vocabulary-data-incomplete`. Ancestry is cached per process with cycle/unknown-parent detection. Domain/range findings are advisory; custom vocabulary terms are preserved rather than rejected. `scripts/generate-vocabulary.mjs` deterministically regenerates from the official JSON-LD exports snapshotted in `data/schemaorg/30.1/` (checksummed) and has a `--verify` mode. Vocabulary data is CC BY-SA 3.0 (`NOTICE-vocabulary.md`). This is not Google Rich Results validation.

**Phase 5B.2.1 Google feature registry (`packages/audits/src/structured-data/google/`):** an offline, versioned catalog of Google Search structured data features derived from the Google Search Central Search Gallery (verification date 2026-12-07). It records 25 features across search surfaces (Google Search rich results, Dataset Search, Google Images, Knowledge Panels, Google Assistant). Dataset is classified for Dataset Search (not standard rich results), Image metadata for Google Images, Organization for Knowledge Panels, Speakable for Google Assistant; Practice Problem is excluded as no longer supported. The initial validators (Phase 5B.2.1) are Article (no required properties; recommended author/author.name/author.url/author.sameAs/datePublished/dateModified/headline/image/image.url/image.contentUrl are advisory; `publisher` is not in the Google recommended set) and Breadcrumb (at least two ListItems, positive-integer positions, item required except on the last breadcrumb, name required unless the item Thing has its own name). A shared validation engine runs feature validators over the existing crawl result: no second crawl, no network requests, no Rich Results Test API, no Search Console. Findings reuse the core `Finding` contract, are advisory ("Google documented technical checks passed"), and never imply Google confirmation of appearance. Unimplemented features are reported as not validated, never falsely failed.

**Phase 5B.2.1.1 nested entity resolution (`packages/crawler/src/structured-data.ts`):** JSON-LD nested entities resolve to deterministic local observation IDs that are independent of the source `@id`. Explicit `@id` values are preserved in `itemId` with an `identityKind` classification (`iri`, `source-blank-node`, or `generated-anonymous`). Anonymous nested objects receive path-based internal IDs, never using the `_:` prefix, so they can never collide with explicit blank-node `@id` values. Parent properties carry `nestedEntityId` linking to the child's internal observation ID. Graph scope is preserved, and entities are never merged across graph scopes. Extraction limits bound nested entity creation and truncated relationships are reported partial.

**Phase 5B.2.2 Product & Recipe validators (`packages/audits/src/structured-data/google/validators/`):** four additional Google feature validators run inside the same shared engine over the existing crawl result. `product-snippet.ts` requires `Product.name` and at least one of `review`/`aggregateRating`/`offers`; nested `Offer` requires a numeric price (zero permitted for a free product) with currency recommended, and `AggregateOffer` requires `lowPrice` and `priceCurrency`. `merchant-listing.ts` requires `name`, `image` (URL or resolvable `ImageObject`) and a nested `Offer` (not `AggregateOffer`); the active price must be numeric and greater than zero with direct-price precedence over `priceSpecification`, currency format checked as three-letter ISO 4217, and availability treated as recommended. `product-variants.ts` validates `ProductGroup.name`, `variesBy` against the documented set (color, size, suggestedAge, suggestedGender, material, pattern), inconsistent `productGroupID`/`inProductGroupWithID`, and duplicate `sku`/`gtin` per graph scope (never across scopes). `recipe.ts` requires `name` and `image`, treats recommended properties as informational, enforces the `nutrition.calories` → `recipeYield` conditional, validates ISO 8601 durations (distinguishing Date/DateTime), and walks HowToStep/HowToSection instructions. Nested entities resolve through internal observation IDs; unresolved relationships become `notMeasured` or `partial`, never fabricated missing-property failures. Merchant purchase eligibility and seller ownership are `notMeasured` from markup alone; Recipe carousel eligibility is explicitly not validated. The feature registry remains the 25-feature Google Search Gallery catalog with `product` and `recipe` marked implemented.

**Phase 5B.2.3 Event validator (`packages/audits/src/structured-data/google/validators/event.ts`):** validates `Event.name`, `startDate` and `location` as required, plus optional `endDate`, `eventStatus`, `previousStartDate` and `offers`. ISO 8601 values are parsed with real calendar/time-range checks; date-only, date-time and timezone-qualified values are tracked distinctly, and `endDate` is only compared to `startDate` when both share a comparable shape. `location` must resolve to a physical `Place` with a `PostalAddress` address (not requiring every subproperty); `Place.name` is recommended (informational only), and `VirtualLocation` does not satisfy the required location because virtual-only events are not supported by the Google Event experience. Offer price must be numeric and non-negative with ISO 4217 currency format, documented availability, `validFrom` date-time and URL syntax. Unresolved references become `notMeasured`/`partial`; ticket, image and venue URLs are never fetched; no bookability, physical verification or eligibility claim is made. `event` is marked implemented in the 25-feature catalog.

**Phase 5B.2.4 JobPosting validator (`packages/audits/src/structured-data/google/validators/job-posting.ts`):** validates `title`, `datePosted`, `description` and `hiringOrganization` as required, plus `jobLocation` for physical/hybrid jobs (Place with PostalAddress including addressCountry). `datePosted`/`validThrough` reuse the shared ISO 8601 calendar parser; date-only values are never treated as UTC. Descriptions are checked for HTML paragraph breaks and title duplication. Remote-only jobs (`jobLocationType: TELECOMMUTE`, or the supported legacy `jobLocation.additionalProperty` `PropertyValue` with exact `value: "TELECOMMUTE"`, with or without a name) require `applicantLocationRequirements`; hybrid jobs validate both physical and remote declarations; physical jobs are not subject to remote rules. Both remote representations are accepted, conflicting declarations produce a bounded consistency finding instead of a silent choice, and the presence of `TELECOMMUTE` never proves that the visible description states the job is 100% remote, so that content-policy condition is `notMeasured`. Nested Organization, Place, PostalAddress, Country, MonetaryAmount, QuantitativeValue and PropertyValue entities resolve through internal observation IDs, preserving graph scope. Optional `employmentType`, `baseSalary`, `directApply` and `identifier` are validated when supplied. Job existence, authorization, truthful location, applyability and salary source are reported `notMeasured`; expiration is `notMeasured` without a stable audit timestamp. The catalog remains 25 features with 8 implemented.

**Phase 5B.2.5 VideoObject validator (`packages/audits/src/structured-data/google/validators/video-object.ts`):** validates `name`, `thumbnailUrl` and `uploadDate` as required. `thumbnailUrl` accepts one or more absolute http(s) URLs (never fetched); `uploadDate` accepts ISO 8601 date-time with optional timezone — a date-only value is not accepted as a complete DateTime. Recommended properties (`contentUrl`, `embedUrl`, `creator`/`author`, `creator.url`/`author.url`, `description`, `duration`, `expires`, `ineligibleRegion`, `regionsAllowed`, `interactionStatistic`) are validated when supplied but never fail validation when absent. `creator`/`author` resolve nested Person or Organization entities through internal observation IDs, preserving graph scope; `name` or `alternateName` is validated when present and unresolved references are `notMeasured`/`partial`. `duration` uses ISO 8601 duration syntax; `expires` expiration status is `notMeasured` without a stable audit timestamp; `ineligibleRegion` and `regionsAllowed` must not both be present (a conflict is reported), and region validity is `notMeasured`. `interactionStatistic` recognizes InteractionCounter entities with interactionType limited to WatchAction, LikeAction, CommentAction or ShareAction, and userInteractionCount as a non-negative integer. Multiple independent VideoObject observations are validated per entity with graph-scope isolation. Clip, BroadcastEvent and SeekToAction enhancements are explicitly out of scope and are not implemented or marked as implemented.

**Phase 5B.2.6 Review Snippet validator (`packages/audits/src/structured-data/google/validators/review-snippet.ts`):** validates `Review` and `AggregateRating` entities. `Review` requires `author` (Person or Organization with non-empty name under 100 chars), `itemReviewed` (standalone only) with `itemReviewed.name`, and `reviewRating` with `reviewRating.ratingValue` — except a rating may be omitted when both author and `datePublished` are present (documented exception). `AggregateRating` requires `itemReviewed` (standalone only) with `itemReviewed.name`, `ratingValue`, and at least one of `ratingCount` or `reviewCount`. Rating values accept numeric (dot separator), fraction (`6 / 10`), or percentage (`60%`) forms; comma-decimal values and zero denominators are rejected. Recommended properties (`datePublished`, `bestRating`, `worstRating`, `ratingCount`, `reviewCount`) are advisory only and never fail validation. Supported reviewed item types: Book, Course, CreativeWorkSeason, CreativeWorkSeries, Episode, Event, Game, HowTo, LocalBusiness, MediaObject, Movie, MusicPlaylist, MusicRecording, Organization, Product, Recipe, SoftwareApplication. Nested reviews and aggregate ratings resolve their parent's name through internal observation IDs; unresolved references become `notMeasured`/`partial`. Self-serving review eligibility for LocalBusiness/Organization is reported `notMeasured`. Review content, author profiles and item pages are never fetched.

**Phase 5B.2.7 LocalBusiness validator (`packages/audits/src/structured-data/google/validators/local-business.ts`):** validates `LocalBusiness` and active Schema.org subtypes (`Restaurant`, `Store`, `DaySpa`, `HealthClub`, etc.) established via `ctx.registry.isSubtypeOf(...)`, excluding unrelated `Organization` subtypes. `name` (non-empty) and `address` (resolving to `PostalAddress`, without requiring individual subproperties) are required; unresolved nested references yield `partial`/`notMeasured`. Recommended properties (`geo`, `openingHoursSpecification`, `telephone`, `url`, `menu`, `priceRange`, `servesCuisine`, `department`, `aggregateRating`, `review`) are advisory only. `GeoCoordinates` enforces finite bounds (`[-90, 90]`, `[-180, 180]`) and 5-decimal precision guidance (`notMeasured` when JSON parsing strips trailing zeros). `OpeningHoursSpecification` validates `HH:mm`/`HH:mm:ss` times (including overnight `18:00–03:00`, all-day `00:00–23:59`, closed `00:00–00:00`), full/short `dayOfWeek` values, and `YYYY-MM-DD` `validFrom`/`validThrough` ranges. `department` resolves nested `LocalBusiness` entities within graph scope and format with naming guidance; `aggregateRating`/`review` verify entity types and integrate with Review Snippet without duplicating validation. Restaurant carousel and provider-restricted carousel features are explicitly out of scope (`image` is not required). Catalog stands at 25 features with 9 implemented.

**Phase 5B.2.8 Q&A (`QAPage`) validator (`packages/audits/src/structured-data/google/validators/qa.ts`):** validates standard `QAPage` structured data (`QAPage`, `Question`, `Answer`, `Comment`) across JSON-LD, Microdata, and RDFa while preserving format and graph-scope isolation. Expects one `QAPage` per scope and one `Question` under `mainEntity`; requires `Question.name` (non-empty), `Question.answerCount` (non-negative integer), and at least one `acceptedAnswer` or `suggestedAnswer` `Answer` when `answerCount > 0` (`answerCount: 0` with no answers is structurally valid with `notMeasured` rich-result eligibility). `Answer.text` and `Comment.text` are required; threaded `Comment` hierarchies use cycle-safe traversal. Recommended properties (`author`, `author.url`, `datePublished`, `dateModified` without assuming UTC, `upvoteCount`, `commentCount`, `comment`, `digitalSourceType` `TrainedAlgorithmicMediaDigitalSource`/`AlgorithmicMediaDigitalSource`, `image`, `video`, `url`) are advisory only and never fail validation. Pagination/hidden reply count discrepancies (`answerCount` / `commentCount` > marked-up entities), external `acceptedAnswer` acceptance mechanisms, page focus, and visible-content parity are reported `notMeasured`. URLs, profiles, images, and videos are never fetched. `education-qa` remains out of scope and unimplemented.

**Phase 5B.2.9 Discussion Forum validator (`packages/audits/src/structured-data/google/validators/discussion-forum.ts`):** validates `DiscussionForumPosting` and `SocialMediaPosting` (excluding `BlogPosting`, `Article`, `QAPage`, `FAQPage`, `Review`, `Question`, and standalone `Comment`/`InteractionCounter`) across JSON-LD, Microdata, and RDFa while enforcing format and graph-scope isolation. Requires `author` (`Person`/`Organization` with non-empty `name`), `datePublished` (ISO 8601 DateTime including time component; UTC never assumed), and post content (`text`, `image`, or `video`), supporting multiple posts without requiring `mainEntity` and applying the paginated/category external canonical `url` omission exception conservatively (`notMeasured` when page context cannot confirm it). Each nested `Comment` requires `author`, `datePublished` (DateTime), and `text`/`image`/`video` (without the pagination exception) with cycle-safe source-order traversal. Validates `InteractionCounter` with property-specific action types (posts/comments vs `author.interactionStatistic` vs `author.agentInteractionStatistic`), `sharedContent` (`WebPage`, `ImageObject`, `VideoObject`, `DiscussionForumPosting`, `Comment`), `digitalSourceType` (`TrainedAlgorithmicMediaDigitalSource`/`AlgorithmicMediaDigitalSource`), `creativeWorkStatus`, `isPartOf`, and URL syntax (`headline` omitted silently on `SocialMediaPosting`). UGC origin, first-hand perspective, forum platform focus, visible parity, comment order, and interaction authenticity remain `notMeasured`; URLs and media are never fetched. Catalog stands at 25 features with 12 implemented.

**Phase 5B.2.10 Profile Page validator (`packages/audits/src/structured-data/google/validators/profile-page.ts`):** validates `ProfilePage` (and active Schema.org subtypes confirmed by registry ancestry) across JSON-LD, Microdata, and RDFa while enforcing format and graph-scope isolation. Requires `ProfilePage.mainEntity` to resolve to exactly one `Person` or `Organization` (established active subtypes accepted), with identity satisfied by non-empty `name` or `alternateName` (both are not required). Recommended `dateCreated`/`dateModified` (ISO 8601, UTC never assumed) and Person/Organization properties (`alternateName`, `description`, `identifier`, `image` URL or `ImageObject`, `sameAs` HTTP(S) URLs) are advisory only and never fail validation. `agentInteractionStatistic` allows `FollowAction`/`LikeAction`/`WriteAction`/`ShareAction`; `interactionStatistic` allows `FollowAction`/`LikeAction`/`BefriendAction`; `userInteractionCount` must be a non-negative integer. Optional `hasPart` activity references are never mandatory. Page focus, website affiliation, profile authenticity, and interaction authenticity are reported `notMeasured`; URLs, profiles, images, and videos are never fetched. Standalone `Person`/`Organization` do not trigger this validator, and Q&A/Discussion Forum validation is not duplicated on activity references.

**Phase 5B.2.11 Employer Aggregate Rating validator (`packages/audits/src/structured-data/google/validators/employer-aggregate-rating.ts`):** validates `EmployerAggregateRating` (and active Schema.org subtypes confirmed by registry ancestry) across JSON-LD, Microdata, and RDFa while enforcing format and graph-scope isolation. Requires `itemReviewed` resolving to exactly one `Organization` (established active Organization subtypes accepted, with non-empty organization identity validated) via strict in-scope nested resolution, `ratingValue` (numeric with dot separator, fraction, or percentage; comma-decimal, hexadecimal, malformed scientific notation and zero/negative denominators rejected), and at least one of `ratingCount` or `reviewCount` (each validated independently as a non-negative integer). Recommended `bestRating` (default 5) and `worstRating` (default 1) are advisory only: supplied invalid values are reported, but missing boundaries never fail validation, and a single supplied boundary uses the documented default for the other. Unresolved `itemReviewed`/count references produce `partial`/`notMeasured` rather than fabricated missing-property findings. Ordinary `AggregateRating`, `Review`, standalone `Organization`, and `JobPosting` entities do not trigger this validator, and Review Snippet/JobPosting validation is never recursively invoked. Whether ratings are genuinely user-submitted, hosted, submittable, accurately aggregated, visibly available, or specific to one hiring organization is reported `notMeasured`; technical validation is separate from Google Search eligibility. URLs and external rating sources are never fetched. The catalog now stands at 25 features with 13 implemented.

**Phase 5B.2.12 Software Application validator (`packages/audits/src/structured-data/google/validators/software-app.ts`):** validates `SoftwareApplication`, `MobileApplication`, `WebApplication` (and active Schema.org subtypes confirmed by registry ancestry) across JSON-LD, Microdata, and RDFa while enforcing format and graph-scope isolation. `VideoGame` (a Schema.org subtype of `SoftwareApplication`) is deliberately excluded when standalone and validated only when co-typed with `SoftwareApplication` or `MobileApplication`; `GameApplication` is an `applicationCategory` value, never a matched type. Requires a non-empty `name`, `offers` resolving to `Offer` (or active subtype) with a non-negative numeric `price` (zero valid for a free app; comma-formatted, negative and non-finite values rejected via a strict decimal parser), and at least one of `aggregateRating` or `review`. Nested `AggregateRating`/`Review` entities are deeply validated by the Review Snippet validator through the shared engine, so this validator only checks presence and reports unresolved references (`partial`/`notMeasured`) without duplicating rating findings. Recommended `applicationCategory` (validated against Google's documented value set, advisory), `operatingSystem` (non-empty text, multiple supported) and `offers.priceCurrency` (recommended when price > 0, ISO 4217 syntax validated) never fail validation. Whether app content is visible, the price is current, and ratings reflect genuine users is reported `notMeasured`; technical validation is separate from Google Search eligibility. Offers, app stores, review pages and external URLs are never fetched. The catalog now stands at 25 features with 14 implemented.

### 4.7 Implemented package: `@open-seo-agent-kit/cli` (Phase CLI.1)

`packages/cli/` provides the `open-seo` executable (`bin: dist/main.js`):

```
packages/cli/
  src/
    main.ts     # parseArgs parsing, pipeline wiring, SIGINT cancellation, exit codes
    report.ts   # renderTextReport() + serializeJsonReport()
  test/         # argument, orchestration, report and local-fixture integration tests
```

`main.ts` parses arguments with `node:util` `parseArgs` (no third-party CLI dependency), then wires `WebsiteCrawler → TechnicalSeoAuditModule → AuditEngine` for exactly one crawl per audit. Crawl limits (`--max-pages`, `--max-depth`) are forwarded through `CrawlOptions`; the crawler's safety defaults are untouched. `SIGINT` aborts the shared `AbortController`, and the process sets `process.exitCode` (0 completed, 1 execution failure or cancellation, 2 invalid arguments). `report.ts` renders a severity-grouped text report or a faithful JSON serialization of the `AuditResult` (Errors expanded to `{ name, message }`, never dropped). Findings never fail the process by themselves.

### 4.8 Implemented package: `@open-seo-agent-kit/mcp` (Phase MCP.1)

`packages/mcp/` provides the `open-seo-mcp` executable (`bin: dist/main.js`) built on `@modelcontextprotocol/server` v2 (`McpServer`, `serveStdio`, `registerTool`, `fromJsonSchema`):

```
packages/mcp/
  src/
    server.ts   # createOpenSeoMcpServer(), open_seo_audit tool, schema & AuditResult JSON serialization
    main.ts     # serveStdio() entrypoint, stderr diagnostics, SIGINT/SIGTERM & stdin EOF shutdown
    index.ts    # public exports
  test/         # InMemoryTransport tool/cancellation tests + StdioClientTransport protocol integration tests
```

`server.ts` registers a single read-only, open-world tool (`open_seo_audit`) with JSON Schema Draft 2020-12 validation via `fromJsonSchema` (`url` required `http(s)` URL, optional positive integer `maxPages`, optional non-negative integer `maxDepth`, `additionalProperties: false`) and runs `WebsiteCrawler → TechnicalSeoAuditModule → AuditEngine` for one crawl per call. `ctx.mcpReq.signal` is forwarded through `AuditEngine` and `WebsiteCrawler` so MCP request cancellation aborts in-flight crawl work. The tool returns the complete `AuditResult` JSON (with `Error` instances expanded to `{ name, message }`) without exposing raw HTML or internal crawl state, and returns clear MCP tool errors (`isError: true`) on validation or crawl failures. `main.ts` uses `serveStdio()` so `stdout` carries MCP protocol messages exclusively while all startup and error diagnostics go to `stderr`.

## 5. Future phases (not yet implemented)

The following components are planned for later phases and do not exist in the codebase yet:

- **Audit modules** (`@open-seo-agent-kit/audits`, later Phase 3 sub-steps): on-page, content, E-E-A-T, GEO/AEO, schema, backlinks, local, e-commerce, international (technical SEO is implemented in Phase 3A)
- **Fix engine** (`@open-seo-agent-kit/fixes`, Phase 7): Authorized-only fix proposals and application
- **Reporting** (`@open-seo-agent-kit/report`, Phase 7): Markdown/JSON report rendering, progress tracking

No SEO audit rules, scoring, MCP server, Agent Skills, CLI commands, database, or dashboard exists as of Phase 2B.

## 6. Free vs paid integration boundary

Free (no API key required for baseline functionality):

- HTTP fetch of public pages; robots.txt; sitemap.xml
- HTML meta tags, headings, structured data, canonical tags
- Security headers (CSP, HSTS, X-Frame-Options, etc.)
- robots.txt AI crawler analysis; llms.txt detection
- Local E-E-A-T and content heuristics
- Markdown/JSON report generation

Free but may require authorization / quota / API key for automated use:

- **PageSpeed Insights API**: available without an API key; a key is recommended for frequent automated usage.
- **Google Search Console API**: free, with OAuth authorization and usage quotas.
- **CrUX API**: free quota, requires a Google Cloud API key.

Optional external commercial integrations (user-supplied API key, opt-in adapters):

- DataForSEO: keyword volume/difficulty/intent, real SERP, AI mention tracking
- Ahrefs / SEMrush / SE Ranking: backlinks, competitor data, rank tracking

No paid API is required for baseline functionality. Adapters degrade gracefully: when credentials are absent, the module reports `measurementState: 'unavailable'` rather than fabricating data. AI Citation Visibility requires actual platform-specific observation or an authorized external data source — it is never claimed from HTML inspection alone.

## 7. GEO measurement model

Open SEO separates two distinct concepts:

- **GEO Readiness**: measurable website-side signals (crawler access, server-side rendering, citable passage structure, entity clarity, heading hierarchy, schema, llms.txt presence). These can be measured from HTML inspection alone.
- **AI Citation Visibility**: whether a site is actually cited by ChatGPT, Gemini, Perplexity, or other AI platforms. This requires actual platform-specific observation or an authorized external data source. It is never claimed from HTML inspection alone.

Every finding and every module score carries an explicit `measurementState`:

| State | Meaning |
|---|---|
| `measured` | Verified by direct fetch/inspection of the target site. |
| `estimated` | Derived from heuristics or a model; labeled as an estimate. |
| `notMeasured` | Applicable but not checked in this run (e.g., no tooling available). |
| `unavailable` | Cannot be determined (e.g., no API key, no platform access). |

The same evidence discipline applies to backlinks, competitor rankings, and keyword search volumes: a backlink count from HTML inspection is `measured`; a backlink count from a paid API is `measured` only when the API returns it; otherwise `unavailable`. AI citation visibility is `unavailable` unless a platform-specific observation or authorized data source confirms it.

## 8. Assumptions

- Agents consume structured Markdown/JSON output directly; no dedicated UI needed initially.
- Target websites are publicly accessible over HTTPS/HTTP.
- Node.js LTS is available in the agent/CI environment.
- TypeScript strict mode is used across all packages.

## 9. Unresolved decisions

- Whether to bundle a small offline keyword dataset or require a paid API for volume/difficulty.
- Whether `llms.txt` generation ships as a built-in feature (Google states it carries no ranking weight).
- Whether state persistence uses a flat JSON file or a small directory of JSON files per audit run.
