# Development Roadmap — Open SEO

**Version:** 0.1.0 (Phase 1 — Core Foundation & Contracts)  
**Status:** Phase 1 implemented — `@open-seo-agent-kit/core` package published  
**Constraint:** Phases 2–8 are planned, not yet implemented.

## Current phase: Phase 0 — Research & Architecture (complete)

- [x] Inspect project directory (empty, `.git` only)
- [x] Research Claude SEO project and map capabilities (29 sub-skills)
- [x] Review Agent Skills specification (agentskills.io/specification)
- [x] Review MCP specification (modelcontextprotocol.io, TS SDK)
- [x] Research Agent Plugins Specification 1.0.0 (agent-plugins.org/specification)
- [x] Research Google Antigravity Native Plugin System (antigravity.google/docs/plugins/)
- [x] Research agent integration requirements (Claude Code, OpenCode, Gemini CLI, Cursor, Copilot, Codex, Antigravity)
- [x] Identify capabilities implementable without paid APIs
- [x] Design modular architecture (docs/ARCHITECTURE.md)
- [x] Define package boundaries (docs/ARCHITECTURE.md)
- [x] Define security and testing strategies (docs/SECURITY.md)
- [x] Create development roadmap (this document)
- [x] Identify technical risks and unresolved decisions
- [x] Create required documentation (README.md, docs/, ADR-0001.md)
- [x] Phase 0 review (gate before Phase 1)

## Phase 0.1 — Architecture Review Corrections (complete)

- [x] MCP SDK corrected: `@modelcontextprotocol/server` + `@modelcontextprotocol/client` v2 (`@modelcontextprotocol/sdk` is v1 legacy)
- [x] Google API classification: PageSpeed Insights (free, key recommended), Search Console (free, OAuth), CrUX (free quota, API key required); DataForSEO/Ahrefs/SEMrush/SE Ranking optional commercial
- [x] SSRF model hardened: per-connection DNS validation, reject non-public by default, IPv4/IPv6/IPv4-mapped IPv6, bind socket to validated IP with TLS SNI preserved, auto-redirect disabled + manual redirect validation, DNS revalidated every connection, TOCTOU prevention, deliberate operator authorization for allow-listing
- [x] Response size controls: configurable compressed transfer limit, default 2 MiB decompressed HTML body, separate decompressed size limit, request timeout, per-page/per-audit limits; streaming enforcement; Open SEO safety policy
- [x] GEO measurement model: GEO Readiness separated from AI Citation Visibility; `measurementState` applied to all findings
- [x] Package simplification: `@open-seo-agent-kit/core`, `@open-seo-agent-kit/crawler`, `@open-seo-agent-kit/audits`, `@open-seo-agent-kit/cli` initial workspaces
- [x] Revised 8-phase roadmap

## Phase 0.2 — Universal Plugin Packaging Architecture (complete)

- [x] Agent Plugins 1.0 packaging: `plugin.json` + `skills/` + `mcp.json` for conformant clients
- [x] Antigravity Native Plugin packaging: `.antigravity-plugin/plugin.json` + `skills/` + `mcp_config.json` + optional `agents/`, `rules/`, `hooks.json`, `agy plugin` CLI
- [x] Shared component strategy: `SKILL.md` core, no business logic in plugins, dual format from single source of truth
- [x] Honest compatibility matrix: Antigravity confirmed mechanism, untested; Agent Plugins 1.0 untested

## Phase 1 — Repository foundation and core contracts (complete — implemented)

Goal: Build the repository scaffolding and shared core contracts so audit modules can be added safely.

- [x] Initialize npm workspaces monorepo (TypeScript 7.0.2, strict mode, ESM, Node.js 26 LTS)
- [x] `@open-seo-agent-kit/core`: `AuditTarget`, `AuditContext`, `FindingEvidence`, `MeasurementState`, `FindingSeverity`, `FindingImpact`, `AuditStatus`, `Finding`, `AuditModuleResult`, `AuditResult`, `AuditModule` types
- [x] `@open-seo-agent-kit/core`: Measurement model with `measured`/`estimated`/`notMeasured`/`unavailable` discriminated union
- [x] `@open-seo-agent-kit/core`: `AuditEngine` class — register modules, execute in deterministic order, isolate errors, AbortSignal cancellation, typed `AuditResult`
- [x] Root `package.json` workspaces config, root `tsconfig.json`, core `tsconfig.json`
- [x] Build scripts, test scripts, typecheck scripts, clean scripts
- [x] `.gitignore`, package exports map
- [x] Vitest unit tests: 37 tests passing (types, measurement states, evidence integrity, module registration, execution, error isolation, empty audit, cancellation hardening, result status)
- [x] `npm install`, `npm run typecheck`, `npm run test`, `npm run build` all pass

Exit criteria: `@open-seo-agent-kit/core` package builds, typechecks, and passes all unit tests. Package exports resolve correctly via npm workspace symlink.

---

## Phase 2 — Secure crawler and network safety

Goal: Implement the single network entry point with full SSRF/private-network/DNS-rebinding/redirect protection and response-size controls.

### Phase 2A — Secure HTTP transport foundation (complete — implemented)

- [x] `@open-seo-agent-kit/crawler` package added to npm workspaces (depends on `@open-seo-agent-kit/core`)
- [x] URL validation: http/https only, no credentials, port policy, IDN, IP-literal rejection, normalization
- [x] IP classification: deny-by-default against IANA registries; IPv4-mapped IPv6 normalized; not only RFC1918
- [x] Per-connection DNS resolution + validation inside the socket `lookup` (rebinding-safe, no TOCTOU)
- [x] Mixed public/private answers rejected (no silent selection)
- [x] Exact private-target authorization (`{ hostname, addresses }`), no blanket bypass
- [x] IPv4, IPv6, IPv4-mapped IPv6 handled; socket pinned to validated IP; TLS SNI + certificate verification preserved
- [x] Automatic redirect following disabled; every redirect target re-validated; loops detected; max 5
- [x] Response size controls: 2 MiB compressed, 2 MiB decompressed, 10 s timeout, 16 KiB headers; streaming, never `Content-Length` only; gzip/deflate/br
- [x] AbortSignal across DNS, connect, TLS, headers, body, redirects; typed AbortError vs network failure
- [x] Connection reuse disabled (`agent: false`)
- [x] 102 crawler tests passing (IP, URL, DNS, limits, HTTP/TLS integration)

### Phase 2B — Website crawling engine (complete — implemented)

- [x] `robots.txt` parser (RFC 9309) with status handling, crawl-delay, sitemaps
- [x] Sitemap parser (saxes, streaming, DTD/XXE rejected, gzip, limits, same-origin, cycle protection)
- [x] HTML link discovery (parse5): a/area/canonical/alternate, normalized, deduped
- [x] Per-origin scheduler: concurrency cap, minimum interval, crawl-delay, bounded queue
- [x] Deterministic BFS crawling with max pages/depth/timeout and query-loop protection
- [x] Bounded 429/503 retry with backoff and `Retry-After`
- [x] AbortSignal cancellation across DNS (Resolver.cancel), requests, sitemaps, robots, retries; partial results preserved
- [x] 69 new tests (robots, sitemap, sitemap-fetch, html, scheduler, crawler, DNS cancellation)

Exit criteria (Phase 2 overall): met. SSRF, DNS rebinding, redirect validation, IPv4/IPv6/IPv4-mapped IPv6, response-size streaming enforcement, and the crawling layer are implemented and tested.

### Phase 2B.1 — Final crawler security hardening (complete)

- [x] Removed `getaddrinfo` fallback from the secure connection path; explicit cancellable A/AAAA queries via `Resolver` only
- [x] Family-tolerant resolution (A-only / AAAA-only accepted; rejected only when neither family is usable or any answer is forbidden)
- [x] Cross-origin redirect scope: seed establishes effective origin, frozen afterward; out-of-scope redirects reported, never scheduled
- [x] Sitemap limits exported, clamped to hard maximums, documented, and boundary-tested
- [x] 19 new tests (227 total)

---

## Phase 3 — Technical SEO audit

Goal: First audit capability, covering crawlability, indexability, security, URLs, mobile, CWV, schema detection, JS rendering, IndexNow.

### Phase 3A — Technical SEO audit foundation (complete)

- [x] `@open-seo-agent-kit/audits` package created (depends on core + crawler)
- [x] `TechnicalSeoAuditModule` implementing the core `AuditModule` contract with injected `WebsiteCrawler`
- [x] Bounded HTML document signals extracted (title, description, meta robots/googlebot, canonical, H1, lang, retrieval time, parse availability) — no raw HTML stored
- [x] Modular rules: availability, indexability, canonical, metadata, headings, redirects, HTTPS
- [x] Evidence + measurement states (`measured`/`estimated`/`notMeasured`/`unavailable`)
- [x] 56 new tests (283 total)

Exit criteria (3A): met. Technical audit produces evidence-backed findings; every finding has `url`, `evidence`/measurement state, `severity`.

### Phase 3B.1 — Crawl integrity & URL analysis (complete)

- [x] Sitemap consistency analysis (404/5xx, redirects, noindex, canonical mismatch, duplicates, unvisited, robots-blocked, truncation)
- [x] Internal link health (broken 404/410, 5xx, redirects, chains, loops, robots-blocked, unverified, clusters, incomplete extraction)
- [x] URL variant / canonical cluster analysis (observed redirect equivalence, shared canonical targets, sitemap/canonical conflict)
- [x] Crawler link observations (`PageLink`, bounded, `linksComplete`)
- [x] 37 new tests (333 total)

### Phase 3B.2 — Security headers, TLS & mobile readiness signals (complete)

- [x] Security header rules (HSTS, CSP + report-only + multiple, X-Content-Type-Options, Referrer-Policy, Permissions-Policy, frame embedding) — browser security hygiene
- [x] TLS observations (protocol, cipher, certificate validity/expiry, authorization result) from the established connection
- [x] Mobile signals (viewport declarations, Vary: User-Agent hint, parity/rendering `notMeasured`)
- [x] Bounded crawler observations (securityHeaders, tls, viewport) without storing secrets or raw chains
- [x] 37 new tests (373 total)

### Phase 3B.3 — Core Web Vitals & performance intelligence (complete)

- [x] CrUX field-data provider (origin/page × phone/desktop, bounded, p75, collection period)
- [x] PageSpeed/Lighthouse lab provider (seed page, mobile/desktop, PSI field data ignored)
- [x] CWV threshold classification and overall assessment (p75, no false-good)
- [x] Field-vs-lab comparison with scope/form-factor/unit guards
- [x] Performance findings and `createPerformanceSiteRules` (provider isolation)
- [x] 64 new tests (440 total)

### Phase 3B.4 — remaining technical checks (not yet implemented)

- [ ] JavaScript rendering gap detection (optional headless)
- [ ] IndexNow support check
- [ ] Per-category scoring (deferred; no SEO score)

---

## Phase 4 — On-page, Content SEO and E-E-A-T

Goal: Cover on-page, content, and E-E-A-T requirements.

### Phase 4A — On-page SEO & content analysis foundation (complete)

- [x] Bounded `ContentSignals` extraction (region selection, statistics, headings, images, limits)
- [x] Enriched `PageLink` (anchor text, aria-label, image alt)
- [x] On-page rules: content-structure, heading-quality, image-alt, link-text
- [x] Integrated as site rules over the same CrawlResult (one crawl)
- [x] 35 new tests (475 total)

### Phase 4B.1 — Authorship & editorial trust analysis (complete)

- [x] Bounded `EditorialSignals` (authors, publisher, dates)
- [x] Rules: authorship, publisher-transparency, source-attribution, publication-dates
- [x] E-E-A-T measurement boundaries (no score; no expertise/identity/trust verification)
- [x] 33 new tests (508 total)

### Phase 4B.2 — People-first content quality analysis (complete)

- [x] Bounded paragraph observations in ContentSignals
- [x] Repeated-content analysis (≥3 pages, deterministic clusters, informational)
- [x] Conservative placeholder detection
- [x] Content structure diagnostics (distribution, long paragraphs, English-only sentence estimate)
- [x] 35 new tests (557 total)

### Phase 4B.3 — remaining content analysis (not yet implemented)

### Phase 5A — Structured data detection & extraction foundation (complete)

- [x] Bounded JSON-LD / Microdata / RDFa extraction into a unified observation model
- [x] Resource limits clamped to hard maximums; truncation reported
- [x] Diagnostics: inventory, JSON-LD syntax, entity structure, duplicate identity, legacy vocabulary
- [x] Schema.org vs Google Rich Results kept separate (no eligibility claims, no schema score)
- [x] 34 new tests (595 total)

### Phase 5A.1 — JSON-LD graph identity & entity semantics (complete)

- [x] `graphScope` on observations; merge only within `format:graphScope:itemId`
- [x] Distributed descriptions merged; node references vs descriptions separated
- [x] Cross-scope references reported, never merged
- [x] 6 new tests (601 total)

### Phase 5A.1.1 — Named graph identity hardening (complete)

- [x] Default graph identity preserved (`block<N>:default`)
- [x] Named graphs distinguished by `@graph` + optional `@id`; root-level `@graph` is default
- [x] Unnamed graphs handled conservatively (partial + `unnamed-graph-scope`)
- [x] 7 new tests (608 total)

### Phase 5B.1 — Schema.org vocabulary validation engine (complete)

- [x] Offline, versioned registry pinned to Schema.org 30.1 (2026-09-16)
- [x] Types, properties, enumerations, multiple inheritance, retired terms
- [x] DomainIncludes/rangeIncludes advisory validation; unknown/custom terms not declared invalid
- [x] Reproducible generator (`scripts/generate-vocabulary.mjs`); CC BY-SA 3.0 attribution
- [x] No second crawl, no network requests, no Rich Results eligibility
- [x] 38 new tests (646 total)

### Phase 5B.1.1 — Complete Schema.org vocabulary registry (complete)

- [x] Official 30.1 JSON-LD exports snapshotted and checksummed in `data/schemaorg/30.1/`
- [x] Full registry: 1016 types, 1694 properties, 81 enumeration types, 545 values, 3 retired terms (`coverage: "full"`)
- [x] Official `supersededBy` replacements; multiple inheritance and domain/range preserved
- [x] Generator hardening with `--verify` mode and source/generated count reporting
- [x] 11 new tests (657 total)

### Phase 5B.2.1 — Google Rich Results Feature Registry & Initial Validators (complete)

- [x] Offline, versioned Google Feature Registry derived from the Search Gallery (verification date 2026-12-07)
- [x] 25 features catalogued; Dataset (Dataset Search), Image metadata (Google Images), Organization (Knowledge Panels), Speakable (Google Assistant) classified; Practice Problem excluded
- [x] Shared validation engine over the existing crawl result; no second crawl, no network requests
- [x] Article validator (no required properties; recommended author/dates/headline/image advisory)
- [x] Breadcrumb validator (≥2 ListItems, positive-integer positions, item except last, name unless Thing)
- [x] Advisory statuses; findings never imply Google confirmation
- [x] 45 new tests (702 total)

### Phase 5B.2.1.1 — Nested Entity Resolution & Article Recommendation Accuracy (complete)

- [x] JSON-LD nested entities resolve to deterministic local observation IDs independent of source `@id`
- [x] Anonymous nested objects receive path-based internal IDs (never `_:` prefix), preventing collision with explicit blank-node `@id` values
- [x] `identityKind` classifies source identifiers (`iri`, `source-blank-node`, `generated-anonymous`)
- [x] Parent properties carry `nestedEntityId` linking to child's internal observation ID; graph scope preserved; no cross-scope merging
- [x] Article validator inspects `author.name`/`author.url`/`author.sameAs`, `image` URL, `ImageObject.url`/`contentUrl`
- [x] Nested types validated against the Schema.org 30.1 registry
- [x] `publisher` removed from the Google Article recommended-property matrix
- [x] Extraction limits bound nested entities; truncated relationships reported partial
- [x] 22 new tests (724 total)

### Phase 5B.2.2 — Product & Recipe Rich Results Validators (complete)

- [x] Product Snippet validator: `Product.name` required; at least one of `review`/`aggregateRating`/`offers`; nested `Offer` (price, zero permitted, currency recommended) and `AggregateOffer` (`lowPrice`, `priceCurrency`)
- [x] Merchant Listing validator: `name`, `image` and a nested `Offer` (not `AggregateOffer`); active price must be numeric and greater than zero; ISO 4217 currency format; availability recommended, not required
- [x] Product Group / Variants validator: `ProductGroup.name`; `hasVariant`/`isVariantOf`; `productGroupID`/`inProductGroupWithID`; duplicate `sku`/`gtin` per graph scope; `variesBy` limited to color, size, suggestedAge, suggestedGender, material, pattern
- [x] Recipe validator: `name` and `image` required; recommended properties informational only; conditional `nutrition.calories` → `recipeYield`; ISO 8601 duration syntax; HowToStep/HowToSection instructions; repeated ingredients
- [x] Merchant purchase eligibility / seller ownership reported `notMeasured`; Recipe carousel eligibility explicitly not validated
- [x] 70 new tests (794 total)

### Phase 5B.2.3 — Google Event Structured Data Validator (complete)

- [x] `Event.name`, `startDate`, `location` required; `location` must resolve to a physical `Place` with `PostalAddress` (`Place.name` recommended only; `VirtualLocation` does not satisfy the requirement)
- [x] ISO 8601 date/date-time validation with real calendar checks; timezone offsets preserved; date-only never treated as UTC
- [x] `endDate` validated and chronologically compared only when reliably comparable
- [x] `eventStatus` (EventScheduled/Cancelled/Postponed/Rescheduled) with scheduled default; `previousStartDate` requires `EventRescheduled`
- [x] Multiple `Offer` entities: non-negative numeric price (zero valid), ISO 4217 currency, InStock/SoldOut/PreOrder availability, `validFrom` date-time, URL syntax; ticket URLs never fetched
- [x] Unresolved references `notMeasured`/`partial`; no bookability, physical verification or eligibility claims; Event carousel out of scope
- [x] 44 new tests (838 total)

### Phase 5B.2.4 — Google JobPosting Structured Data Validator (complete)

- [x] `title`, `datePosted`, `description`, `hiringOrganization` required; `jobLocation` required for physical/hybrid jobs (Place + PostalAddress + addressCountry)
- [x] ISO 8601 date/date-time validation with calendar checks; date-only never assumed UTC
- [x] HTML description checks (paragraph breaks; no duplication of title) without claiming completeness
- [x] Remote-only (`TELECOMMUTE`, including the legacy `jobLocation.additionalProperty` PropertyValue) requires `applicantLocationRequirements`; hybrid validates both; physical unaffected
- [x] Conflicting root-level and legacy remote declarations reported; remote-job visible-description policy `notMeasured` without keyword heuristics
- [x] Optional `employmentType`, `baseSalary` (value or min/max range, documented unitText), `directApply`, `identifier` validated when supplied
- [x] Unresolved references `notMeasured`/`partial`; job existence, authorization, location truth, applyability and salary source `notMeasured`; expiration `notMeasured` without a stable audit timestamp
- [x] 71 new tests (910 total)

### Phase 5B.2.5 — Google VideoObject Structured Data Validator (complete)

- [x] `name`, `thumbnailUrl`, `uploadDate` required; `thumbnailUrl` accepts one or more absolute http(s) URLs (never fetched)
- [x] `uploadDate` accepts ISO 8601 date-time with optional timezone; date-only is not accepted as a complete DateTime
- [x] Recommended properties (`contentUrl`, `embedUrl`, `creator`/`author`, `description`, `duration`, `expires`, `ineligibleRegion`, `regionsAllowed`, `interactionStatistic`) validated when supplied, never fail when absent
- [x] `creator`/`author` resolve nested Person or Organization; `name` or `alternateName` validated; unresolved references `notMeasured`/`partial`
- [x] ISO 8601 duration syntax; `expires` expiration `notMeasured` without stable audit timestamp
- [x] `ineligibleRegion`/`regionsAllowed` conflict reported; both not accepted; region validity `notMeasured`
- [x] `interactionStatistic`: InteractionCounter, interactionType limited to WatchAction/LikeAction/CommentAction/ShareAction, non-negative integer `userInteractionCount`
- [x] Multiple independent VideoObject observations; graph-scope isolation; JSON-LD, Microdata and RDFa supported
- [x] Clip, BroadcastEvent and SeekToAction explicitly out of scope; not implemented or marked as implemented
- [x] 55 new tests (965 total)

### Phase 5B.2.6 — Google Review Snippet Structured Data Validator (complete)

- [x] `Review` requires `author` (Person/Organization, non-empty name < 100 chars), `itemReviewed` (standalone) with name, `reviewRating` with `ratingValue`
- [x] Review rating omission exception when author and `datePublished` both present (documented exception)
- [x] `AggregateRating` requires `itemReviewed` (standalone) with name, `ratingValue`, at least one of `ratingCount`/`reviewCount`
- [x] Rating values: numeric (dot separator), fraction (`6 / 10`), percentage (`60%`); comma-decimal and zero denominators rejected
- [x] `bestRating`/`worstRating` defaults (1-5) and overrides; boundary validation
- [x] Supported reviewed item types: Book, Course, CreativeWorkSeason, CreativeWorkSeries, Episode, Event, Game, HowTo, LocalBusiness, MediaObject, Movie, MusicPlaylist, MusicRecording, Organization, Product, Recipe, SoftwareApplication
- [x] Nested reviews/aggregate ratings resolve parent name; unresolved references `notMeasured`/`partial`
- [x] Self-serving review eligibility for LocalBusiness/Organization reported `notMeasured`
- [x] Recommended properties (`datePublished`, `bestRating`, `worstRating`, `ratingCount`, `reviewCount`) advisory only
- [x] Multiple independent entities; graph-scope isolation; JSON-LD, Microdata and RDFa supported
- [x] 65 new tests (1030 total)

### Phase 5B.2.7 — Google LocalBusiness Structured Data Validator (complete)

- [x] `LocalBusiness` and active Schema.org subtypes (`Restaurant`, `Store`, `DaySpa`, `HealthClub`, etc.) established via `ctx.registry.isSubtypeOf(...)`; unrelated `Organization` subtypes excluded
- [x] Required: `name` (non-empty text) and `address` (`PostalAddress` entity without requiring individual subproperties); unresolved nested references `notMeasured`/`partial`
- [x] `geo` (`GeoCoordinates`): finite latitude `[-90, 90]`, longitude `[-180, 180]`, 5-decimal precision guidance (`notMeasured` when JSON parsing strips trailing zeros)
- [x] `openingHoursSpecification`: `HH:mm`/`HH:mm:ss` times (overnight, `00:00–23:59`, `00:00–00:00`), full/short `dayOfWeek`, seasonal `YYYY-MM-DD` `validFrom`/`validThrough` ranges
- [x] `department`: nested `LocalBusiness` entities with graph-scope/format isolation and naming guidance; no fabricated parent/child requirements
- [x] `priceRange` (< 100 chars), `url`/`menu` syntax (never fetched), international `telephone`, `servesCuisine` for `FoodEstablishment` subtypes
- [x] `aggregateRating` and `review` entity type checks integrated with Review Snippet without duplication
- [x] Restaurant carousel, `Carousel`/`ItemList`, and carousel image requirements explicitly out of scope
- [x] JSON-LD, Microdata and RDFa supported; 9/25 Google features implemented
- [x] 34 new tests (1064 total)

### Phase 5B.2.8 — Google Q&A (`QAPage`) Structured Data Validator (complete)

- [x] `QAPage`, `Question`, `Answer`, and `Comment` validation; standalone `Question`/`Answer`/`Comment` not treated as QAPage
- [x] Expects one `QAPage` per scope (and flags duplicate `QAPage` across formats on the same page) and one `Question` under `mainEntity` without merging unrelated graphs
- [x] `Question.name`, `Question.answerCount` (non-negative integer), and `acceptedAnswer`/`suggestedAnswer` when `answerCount > 0`
- [x] `answerCount: 0` with no answers marked structurally valid with `notMeasured` rich-result eligibility; `acceptedAnswer` site acceptance mechanism `notMeasured`
- [x] `Answer.text` and `Comment.text` required; nested/threaded comments with cycle-safe traversal
- [x] Recommended properties (`author`, `author.url`, `datePublished`, `dateModified` without UTC assumption, `upvoteCount`, `commentCount`, `digitalSourceType` `TrainedAlgorithmicMediaDigitalSource`/`AlgorithmicMediaDigitalSource`, `image`, `video`, `url`) advisory only
- [x] Pagination-aware `answerCount`/`commentCount` semantics (`notMeasured` when totals exceed markup)
- [x] `education-qa` left unimplemented and excluded
- [x] JSON-LD, Microdata and RDFa supported; 10/25 Google features implemented
- [x] 38 new tests (1102 total)

### Phase 5B.2.9 — Google Discussion Forum Structured Data Validator (complete)

- [x] Supports `DiscussionForumPosting` and `SocialMediaPosting` while excluding `BlogPosting`, `Article`, `QAPage`, `FAQPage`, `Review`, `Question`, and standalone `Comment`/`InteractionCounter`
- [x] Requires `author` (`Person`/`Organization` with non-empty `name`), `datePublished` (ISO 8601 DateTime with time component; UTC never assumed), and content (`text`, `image`, or `video`), without requiring `mainEntity`
- [x] Conservative paginated/category external canonical `url` exception (`notMeasured` when page context cannot confirm pagination)
- [x] `Comment` requires `author`, `datePublished` (DateTime), and `text`/`image`/`video` (without pagination exception) with cycle-safe, duplicate-free, source-order traversal
- [x] Property-specific `InteractionCounter` validation (post/comment vs `author.interactionStatistic` vs `author.agentInteractionStatistic`) and `sharedContent` (`WebPage`, `ImageObject`, `VideoObject`, `DiscussionForumPosting`, `Comment`)
- [x] Recommended properties (`author.url`, `comment`, `commentCount`, `creativeWorkStatus`, `dateModified`, `digitalSourceType`, `headline` for `DiscussionForumPosting` only, `image`, `interactionStatistic`, `isPartOf`, `sharedContent`, `url`, `video`) advisory only
- [x] UGC origin, first-hand perspective, forum platform status, visible parity, comment order, and interaction authenticity reported `notMeasured`
- [x] JSON-LD, Microdata and RDFa supported; 11/25 Google features implemented
- [x] 38 new tests (1140 total)

### Phase 5B.2.10 — Google Profile Page Structured Data Validator (complete)

- [x] Validates `ProfilePage` (and active Schema.org subtypes confirmed by registry ancestry) across JSON-LD, Microdata, and RDFa while enforcing format and graph-scope isolation
- [x] Requires `ProfilePage.mainEntity` to resolve to exactly one `Person` or `Organization`; identity satisfied by non-empty `name` or `alternateName` (both are not required)
- [x] Recommended `dateCreated`/`dateModified` (ISO 8601, UTC never assumed) and Person/Organization properties (`alternateName`, `description`, `identifier`, `image` URL or `ImageObject`, `sameAs` HTTP(S) URLs) advisory only and never fail validation
- [x] `agentInteractionStatistic` (`FollowAction`/`LikeAction`/`WriteAction`/`ShareAction`) and `interactionStatistic` (`FollowAction`/`LikeAction`/`BefriendAction`); `userInteractionCount` non-negative integer; optional `hasPart` activity references never mandatory
- [x] Identity multi-value regression correction: removed duplicate `mainEntity.alternateName` from recommended properties; removed incorrect `sharedContent` availability limitation (a Discussion Forum property, not Profile Page)
- [x] Page focus, website affiliation, profile authenticity, crawlability, indexability, and interaction authenticity reported `notMeasured`; URLs, profiles, images, and videos never fetched; standalone `Person`/`Organization` do not trigger this validator; Q&A/Discussion Forum validation not duplicated on activity references
- [x] JSON-LD, Microdata and RDFa supported; 12/25 Google features implemented; 13 remaining
- [x] 44 new ProfilePage tests (1,185 total tests across 46 files)
- [x] Typecheck, build, and vocabulary verification passed

### Phase 5B.2.11 — Google Employer Aggregate Rating Structured Data Validator (complete)

- [x] Validates `EmployerAggregateRating` (and active Schema.org subtypes confirmed by registry ancestry) across JSON-LD, Microdata, and RDFa while enforcing format and graph-scope isolation
- [x] Requires `itemReviewed` resolving to exactly one `Organization` (established active Organization subtypes accepted, non-empty identity validated); inline, nested-reference, null-ID, unresolved and wrong-type cases handled without fabricated missing-property findings
- [x] Requires `ratingValue` (numeric with dot separator, fraction, or percentage); comma-decimal, hexadecimal, malformed scientific notation, and zero/negative denominators rejected; `bestRating`/`worstRating` bounds respected with documented 5/1 defaults
- [x] Requires at least one of `ratingCount` or `reviewCount`, each validated independently as a non-negative integer; a valid sibling never hides an invalid supplied count; unresolved nested counts produce `partial`/`notMeasured`
- [x] Recommended `bestRating`/`worstRating` advisory only: supplied invalid values reported, missing boundaries never fail validation, single-bound fallback uses the documented default
- [x] Ordinary `AggregateRating`, `Review`, standalone `Organization`, and `JobPosting` entities do not trigger this validator; Review Snippet and JobPosting validators are not recursively invoked
- [x] Whether ratings are genuine, hosted, submittable, accurately aggregated, visibly available, or specific to one hiring organization reported `notMeasured`; technical validation kept separate from Google Search eligibility; no URLs or external rating sources fetched
- [x] JSON-LD, Microdata and RDFa supported; 13/25 Google features implemented; 12 remaining
- [x] 48 new EmployerAggregateRating tests (1,233 total tests across 47 files)
- [x] Typecheck, build, and vocabulary verification passed

### Phase 5B.2.12 — Google Software Application Structured Data Validator (complete)

- [x] Validates `SoftwareApplication`, `MobileApplication`, `WebApplication` (and active Schema.org subtypes confirmed by registry ancestry) across JSON-LD, Microdata, and RDFa while enforcing format and graph-scope isolation
- [x] `VideoGame` excluded when standalone (no Software App rich result), matched only when co-typed with `SoftwareApplication`/`MobileApplication`; `GameApplication` treated as an `applicationCategory` value, not a type
- [x] Requires non-empty `name`, `offers` resolving to `Offer` (or active subtype) with a non-negative numeric `price` (zero = free), and at least one of `aggregateRating` or `review`; comma-formatted, negative and non-finite prices rejected
- [x] `Offer.price` is the only accepted price path; `priceSpecification.price` and `AggregateOffer.lowPrice` are reported as informational non-substitutes
- [x] Nested `AggregateRating`/`Review` deeply validated by Review Snippet through the shared engine (no duplicated findings); wrong referenced types, unresolved references `partial`/`notMeasured`
- [x] Nested `AggregateRating`/`Review` deeply validated by Review Snippet through the shared engine (no duplicated findings); unresolved references `partial`/`notMeasured`
- [x] Recommended `applicationCategory` (checked against Google's documented values), `operatingSystem` and `offers.priceCurrency` (when price > 0) advisory only, never failing validation
- [x] Unverifiable visibility, price currency and rating authenticity reported `notMeasured`; no offers, app stores or external URLs fetched
- [x] JSON-LD, Microdata and RDFa supported; 14/25 Google features implemented; 11 remaining
- [x] 54 new SoftwareApplication tests (1,287 total tests across 48 files)
- [x] Typecheck, build, and vocabulary verification passed

Internal modules within `@open-seo-agent-kit/audits`:
- On-page: title tags, meta descriptions, H1–H3 hierarchy, keyword placement, internal linking, image alt text
- Content: word-count floors by page type (guidance, not ranking factor), readability proxy (Flesch), freshness dates, thin content, AI content markers, E-E-A-T Who/How/Why test
- AI citation readiness (shared with GEO): quotable statements, structured answers, attribution
- Draft cleanup helper (deterministic invisible-character + AI-phrasing passes on user-provided text, no provenance stripping)

Exit criteria: On-page + content audits run on a sample site; E-E-A-T breakdown reported as heuristic.

---

## Phase 5 — GEO and AEO

Goal: GEO and AEO are first-class capabilities, separate from technical and on-page SEO.

Internal module within `@open-seo-agent-kit/audits`:
- GEO Readiness (website-side, measurable): citability, structural readability, AI crawler access (OAI-SearchBot, Claude-SearchBot, PerplexityBot vs training-only GPTBot/ClaudeBot/Google-Extended), llms.txt detection (no weight per Google), RSL 1.0, SSR vs CSR
- AI Citation Visibility: NOT claimed from HTML inspection alone; requires actual platform-specific observation or authorized external data source (`unavailable` unless confirmed)
- Platform breakdown: Google AIO/AI Mode, ChatGPT, Perplexity, Bing Copilot (qualitative unless paid data source present)
- Output: GEO/AEO readiness score (heuristic, labeled as such), top 5 highest-impact changes

Exit criteria: GEO audit distinguishes citability (search) from training access (model training) and never merges them; uses explicit `measurementState` values.

---

## Phase 6 — Remaining SEO capabilities and research integrations

Goal: Cover the remaining core requirements and optional paid research integrations.

Internal modules within `@open-seo-agent-kit/audits`:
- Schema: structured data validation, recommendations (Article, Organization, Person, Product, FAQ/QAPage)
- Backlinks: backlink profile heuristics (free); `unavailable` unless paid adapter confirms
- Local: local business signals, NAP consistency, maps
- E-commerce: product markup, merchant signals, category SEO
- International: hreflang, x-default, regional targeting, canonical alignment
- Keyword research: on-page keyword extraction (free); volume/difficulty/intent via paid adapter (`unavailable` without credentials)
- Competitor analysis: compare audited site against competitor URLs/domains (free heuristics + paid SERP data)

Exit criteria: All 18 core requirements have at least a free implementation path.

---

## Phase 7 — Reporting, authorized fixes and progress tracking

Goal: Turn findings into actionable plans and verified fixes.

- `@open-seo-agent-kit/report`: Markdown/JSON report rendering, progress tracking, re-audit diff (before/after findings), improvement plan generation
- `@open-seo-agent-kit/fixes`: fix proposals, diff review, explicit authorization, sandboxed writes to repo, test validation after apply
- CLI: `open-seo report <auditId>`, `open-seo plan <auditId>`, `open-seo fix <findingId> --authorize`
- Read-only-by-default enforcement verified in tests

Exit criteria: Full `audit → report → plan → (authorized) fix → validate → re-audit` loop works on a local repo.

---

## Phase 8 — MCP, Agent Skills, CLI installers, compatibility testing and beta release

Goal: Expose Open SEO to agents and release a beta.

- `@open-seo-agent-kit/mcp`: official MCP server exposing audit tools/resources (`@modelcontextprotocol/server` v2)
- `skills/open-seo-audit/`, `skills/open-seo-geo/`, etc.: Agent Skills `SKILL.md` definitions (portable, shared across agents)
- Agent Plugins 1.0 packaging: `plugin.json` + `skills/` + `mcp.json` for conformant clients (Claude Code, OpenCode, Gemini CLI, Cursor, Copilot, Codex)
- Antigravity Native Plugin packaging: `.antigravity-plugin/plugin.json` + `skills/` + `mcp_config.json` + optional `agents/`, `rules/`, `hooks.json`, validated with `agy plugin validate --strict`
- Agent-specific integration templates: Claude Code (`.claude/skills/`, `.claude/commands/`), OpenCode, Gemini CLI (`.gemini/skills/`), Cursor (`.cursor/skills/`), Copilot (VS Code), Codex CLI (`.agents/skills/`)
- `skills-ref validation` in CI for every `SKILL.md`; plugin manifests validated against their respective schemas
- CLI installer packaging (npm)
- Beta release (npm `@open-seo-agent-kit/cli`)

Exit criteria: `open-seo` skill installs and runs in at least Claude Code and OpenCode; Agent Plugins 1.0 plugin validates against `schemas/1.0.0`; Antigravity Native Plugin validates with `agy plugin validate --strict`; MCP server passes protocol conformance checks; beta available; all security requirements from docs/SECURITY.md have test coverage.

---

## Release cadence (guidance)

| Phase | Target | Gate |
|---|---|---|
| Phase 0 | Complete | Review required before Phase 1 |
| Phase 0.1 | Complete | Architecture review |
| Phase 0.2 | Complete | Architecture review |
| Phase 1 | Complete | Implemented — `@open-seo-agent-kit/core` |
| Phase 1.1 | Complete | Audit engine cancellation hardening |
| Phase 2A | Complete | Secure HTTP transport foundation — `@open-seo-agent-kit/crawler` |
| Phase 2B | Complete | Website crawling engine (robots, sitemap, BFS) |
| Phase 2B.1 | Complete | Final crawler security hardening (DNS cancellation, redirect scope, sitemap limits) |
| Phase 3A | Complete | Technical SEO audit foundation — `@open-seo-agent-kit/audits` |
| Phase 3A.1 | Complete | Indexability directive accuracy |
| Phase 3B.1 | Complete | Crawl integrity & URL analysis |
| Phase 3B.2 | Complete | Security headers, TLS & mobile readiness signals |
| Phase 3B.3 | Complete | Core Web Vitals & performance intelligence |
| Phase 4A | Complete | On-page SEO & content analysis foundation |
| Phase 4B.1 | Complete | Authorship & editorial trust analysis |
| Phase 4B.2 | Complete | People-first content quality analysis |
| Phase 5A | Complete | Structured data detection & extraction foundation |
| Phase 5A.1 | Complete | JSON-LD graph identity & entity semantics |
| Phase 5A.1.1 | Complete | Named graph identity hardening |
| Phase 5B.1 | Complete | Schema.org vocabulary validation engine |
| Phase 5B.1.1 | Complete | Complete Schema.org vocabulary registry |
| Phase 5B.2.1 | Complete | Google Rich Results feature registry & initial validators |
| Phase 5B.2.1.1 | Complete | Nested entity resolution & Article recommendation accuracy |
| Phase 5B.2.2 | Complete | Product & Recipe rich results validators |
| Phase 5B.2.3 | Complete | Google Event structured data validator |
| Phase 5B.2.4 | Complete | Google JobPosting structured data validator |
| Phase 5B.2.5 | Complete | Google VideoObject structured data validator |
| Phase 5B.2.6 | Complete | Google Review Snippet structured data validator |
| Phase 5B.2.7 | Complete | Google LocalBusiness structured data validator |
| Phase 5B.2.8 | Complete | Google Q&A (`QAPage`) structured data validator |
| Phase 5B.2.9 | Complete | Google Discussion Forum structured data validator |
| Phase 5B.2.10 | Complete | Google Profile Page structured data validator |
| Phase 5B.2.11 | Complete | Google Employer Aggregate Rating structured data validator |
| Phase 5B.2.12 | Complete | Google Software Application structured data validator |
| Phase 3 | 4–6 weeks | Technical SEO audit |
| Phase 4 | 4–6 weeks | On-page, Content SEO and E-E-A-T |
| Phase 5 | 4–6 weeks | GEO and AEO |
| Phase 6 | 6–8 weeks | Remaining SEO capabilities and research integrations |
| Phase 7 | 3–4 weeks | Reporting, authorized fixes and progress tracking |
| Phase 8 | 4–6 weeks | MCP, Agent Skills, CLI installers, compatibility testing and beta release |

Total to beta: roughly 6–9 months of part-time effort, depending on contributor availability.

---

## Dependencies awareness

Stable, maintained dependencies only (per technical direction). No Bun. Initial dependency candidates (to be confirmed in Phase 1):

- `@modelcontextprotocol/server` and `@modelcontextprotocol/client` — official MCP TS SDK v2 (`@modelcontextprotocol/sdk` is the v1 maintenance line)
- `zod` — schema validation
- `typescript` 7.0.2 — runtime (installed)
- `vitest` 5.1.2 — testing (installed)
- `eslint` + `prettier` — lint/format
- `playwright` (optional, devDependency) — JavaScript rendering comparison
- `undici` / `node:http` — HTTP fetch (prefer native `fetch` in Node 18+)

Paid adapters (optional, not installed by default): `dataforseo-api-client`, `googleapis`.

---

## Assumptions

- Contributors have Node.js LTS and npm available.
- Audits target publicly accessible websites.
- No paid API key is required for a usable free tier.
- Agents consume structured Markdown/JSON directly; no UI needed initially.

## Unresolved decisions

- Exact default `max pages per crawl` (thoroughness vs politeness).
- Whether to bundle an offline keyword dataset or require a paid API for volume/difficulty.
- Whether `llms.txt` generation ships as a built-in feature (Google states it carries no ranking weight).
- State persistence: flat JSON file vs directory of JSON files per audit run.
