# Open SEO Agent Kit

Universal, agent-agnostic SEO, GEO and AEO toolkit. Audit and optimize any website from any compatible AI coding agent.

**Primary invocation:** `website.com/open-seo`

When an installed compatible agent receives this command, it understands that the user wants Open SEO to audit and optimize the specified website.

## Status

**Phase 5B.2.12 — Google Software Application Structured Data Validator.** Implemented: `@open-seo-agent-kit/core` (contracts, audit engine, measurement model), `@open-seo-agent-kit/crawler` (secure transport + BFS crawler + bounded document/content/editorial/link/paragraph/structured-data signals), and `@open-seo-agent-kit/audits` (technical SEO, performance, on-page content, editorial transparency, content-quality, structured-data diagnostics, offline Schema.org vocabulary validation, and an offline Google Feature Registry with Article, Breadcrumb, Discussion Forum, Employer Aggregate Rating, Event, JobPosting, LocalBusiness, Product (Snippet, Merchant Listing, Variants), Profile Page, Q&A, Recipe, Review Snippet, Software App and Video validators) — 14/25 Google validators implemented, 1,287 tests across 48 files. See `docs/ROADMAP.md` and `docs/DECISIONS/ADR-0001.md`.

## Structured data (`@open-seo-agent-kit/crawler` + `@open-seo-agent-kit/audits`)

Bounded extraction of JSON-LD, Microdata and RDFa from the existing parse5 document into a unified `StructuredDataObservation` model (format, source block index, types, itemId, context, bounded properties, relationships, extraction status). JSON-LD is parsed with `JSON.parse` only (no `eval`/`Function`), supports objects, arrays, `@graph`, nested entities, multiple `@type`, and `@id` references; malformed blocks are isolated per block. Microdata and RDFa are implemented as documented subsets (itemref and unresolved prefixes marked partial). Remote `@context`/vocabularies are never fetched.

Diagnostics (`structured-data` module): inventory, JSON-LD syntax, entity structure, duplicate identity, and legacy `data-vocabulary.org` observations.

**Schema.org vocabulary validation (Phase 5B.1):** an offline, versioned registry pinned to Schema.org **30.1** (released 2026-09-16) validates observed types, properties, enumerations, inheritance, `domainIncludes` and `rangeIncludes`. The registry covers the **complete** published vocabulary (1016 types, 1694 properties, 81 enumeration types, 545 enumeration values, plus retired terms), generated from the official JSON-LD exports snapshotted under `data/schemaorg/30.1/`. Term resolution accepts equivalent `http://schema.org` / `https://schema.org` URIs, prefixed `schema:` terms, and compact terms only when the parsed context unambiguously maps them to Schema.org. Unknown external/custom vocabulary is not declared invalid; retired terms are reported distinctly; `domainIncludes`/`rangeIncludes` mismatches are advisory, never parsing errors. No network requests, no remote context fetch, no full JSON-LD processor. Schema.org vocabulary data is CC BY-SA 3.0 (see `NOTICE-vocabulary.md`). Regenerate with `npm run generate:vocabulary` and check with `npm run verify:vocabulary`. DomainIncludes/rangeIncludes are flexible usage guidance, not strict validity constraints. This is **not** Google Rich Results eligibility validation.

**Boundary:** Schema.org recognition/extraction is separate from Google Rich Results eligibility. This phase does not validate Rich Results eligibility and produces no aggregate schema score.

**Google Feature Registry (Phase 5B.2.1):** an offline, versioned catalog of Google Search structured data features derived from the Google Search Central Search Gallery (verification date 2026-12-07). It records 25 features including Article, Breadcrumb, Carousel, Course list, Dataset, Discussion forum, Event, Job posting, Local business, Organization, Product, Q&A, Recipe, Review snippet, Video, and others. Dataset is classified for Dataset Search (not Google Search rich results), Image metadata for Google Images, Organization for Knowledge Panels, and Speakable for Google Assistant; Practice Problem is excluded as no longer supported. Article, Breadcrumb, Discussion Forum, Employer Aggregate Rating, Event, JobPosting, LocalBusiness, Product, Profile Page, Q&A, Recipe, Review Snippet, Software App and Video validators are implemented (14/25 feature entries; Product covers Product Snippet, Merchant Listing and Product Variants profiles, Recipe covers Recipe rich results but not the Recipe host carousel, Event does not cover Event carousels, LocalBusiness covers standard LocalBusiness and its subtypes but not Restaurant carousels, Q&A covers standard QAPage only and excludes Education Q&A, Profile Page covers ProfilePage with a Person or Organization `mainEntity` while excluding standalone Person/Organization, Discussion Forum covers DiscussionForumPosting and SocialMediaPosting while excluding BlogPosting/Article/QAPage, Employer Aggregate Rating covers EmployerAggregateRating with an Organization `itemReviewed` while excluding standalone AggregateRating/Review and standalone Organization/JobPosting, Software App covers SoftwareApplication/MobileApplication/WebApplication (and VideoGame only when co-typed with one of them) with name, offers.price and aggregateRating/review, delegating rating/review detail to Review Snippet, Video covers the core VideoObject validator but not Clip, BroadcastEvent or SeekToAction enhancements, and Review Snippet covers Review and AggregateRating core validation); unimplemented features are reported as not validated, never falsely failed.

The registry supports technical validation of Article (no required properties; recommended author/author.name/author.url/author.sameAs/datePublished/dateModified/headline/image/image.url/image.contentUrl are advisory) and Breadcrumb (at least two ListItems, positive-integer positions, item required except on the last breadcrumb, name required unless the item is a Thing with its own name).

**Product & Recipe validators (Phase 5B.2.2):**
- **Product Snippet:** `Product.name` required, plus at least one of `review`/`aggregateRating`/`offers`. Nested `Offer` requires a numeric price (zero permitted for a free product) with currency recommended; `AggregateOffer` requires `lowPrice` and `priceCurrency`.
- **Merchant Listing:** `name`, `image` (URL or resolvable `ImageObject`) and a nested `Offer` (not `AggregateOffer`). The active price must be numeric and greater than zero; direct price takes precedence over `priceSpecification`; currency is checked as a three-letter ISO 4217 code; availability is recommended, not required. Purchase eligibility, seller identity and checkout are `notMeasured` from markup alone.
- **Product Variants:** `ProductGroup.name`; `variesBy` limited to color, size, suggestedAge, suggestedGender, material, pattern; inconsistent `productGroupID`/`inProductGroupWithID`; duplicate `sku`/`gtin` detected per graph scope only.
- **Recipe:** `name` and `image` required; recommended properties (aggregateRating, author, times, ingredients, instructions, yield, nutrition, video, …) are informational only; `nutrition.calories` requires `recipeYield`; `prepTime`/`cookTime` are encouraged together (or `totalTime`); ISO 8601 durations are validated (Date/DateTime distinguished from Duration); HowToStep/HowToSection instructions and repeated ingredients are supported. Recipe carousel eligibility is not validated in this phase.

**Event validator (Phase 5B.2.3):** `Event.name`, `startDate` and `location` are required. `startDate`/`endDate`/`previousStartDate` accept ISO 8601 date-only or date-time forms with real calendar validation; timezone offsets are preserved and date-only values are never treated as UTC timestamps. `location` must resolve to a physical `Place` with an `address` (`PostalAddress`); `Place.name` is recommended (informational only), and individual `PostalAddress` subproperties are not required. A `VirtualLocation` does not satisfy the required location, since virtual-only events are not supported by the Google Event experience. `endDate` is checked for chronological consistency only when the two values are reliably comparable. `eventStatus` accepts the documented values and defaults to scheduled when absent; `previousStartDate` requires `EventRescheduled`. `offers` supports one or many `Offer` entities with non-negative numeric price (zero valid for free events), three-letter ISO 4217 currency, documented availability (InStock/SoldOut/PreOrder), `validFrom` date-time and URL syntax. Ticket URLs, images and venue pages are never fetched, and no claim is made that an event is bookable, physically verified or eligible for display.

**JobPosting validator (Phase 5B.2.4):** `title`, `datePosted`, `description` and `hiringOrganization` are required, and a physical `jobLocation` (`Place` with `PostalAddress` including `addressCountry`) is required for on-site/hybrid jobs. `datePosted`/`validThrough` accept ISO 8601 date-only or date-time forms with real calendar validation; date-only values are never assumed to be UTC. `description` must be non-empty HTML with recognizable paragraph breaks (`<p>`, `<ul>`, `<li>`, `<br>` or newlines) and must not merely repeat the title. `hiringOrganization.name` is validated (with `confidential` accepted; a logo is never required). Remote-only jobs (`jobLocationType: TELECOMMUTE`, or the supported legacy `jobLocation.additionalProperty` `PropertyValue` with exact `value: "TELECOMMUTE"`, with or without a name) require `applicantLocationRequirements`; hybrid jobs validate their physical location with the remote declaration optional; ordinary physical jobs are not subject to remote requirements. Both remote representations are accepted, conflicting declarations are reported rather than silently resolved, and presence of `TELECOMMUTE` does not prove the visible description states the job is 100% remote, so that content-policy condition is `notMeasured`. Optional `employmentType`, `baseSalary` (single value or min/max range with documented `unitText`), `directApply` and `identifier` are validated when supplied. Whether the job exists, is authorized, is truthfully located, is applyable, or has an employer-provided salary cannot be confirmed from markup and is reported `notMeasured`; expiration is `notMeasured` without a stable audit timestamp.

**VideoObject validator (Phase 5B.2.5):** `name`, `thumbnailUrl` and `uploadDate` are required. `thumbnailUrl` accepts one or more absolute http(s) URLs; `uploadDate` accepts ISO 8601 date-time with optional timezone (date-only values are not accepted as a complete DateTime). Recommended properties (`contentUrl`, `embedUrl`, `creator`/`author`, `description`, `duration`, `expires`, `ineligibleRegion`, `regionsAllowed`, `interactionStatistic`) are validated when supplied but never fail validation when absent. `creator`/`author` resolve nested Person or Organization entities; `name` or `alternateName` is validated when present. `duration` uses ISO 8601 duration syntax; `expires` expiration status is `notMeasured` without a stable audit timestamp; `ineligibleRegion` and `regionsAllowed` must not both be present. `interactionStatistic` recognizes WatchAction, LikeAction, CommentAction and ShareAction with non-negative integer `userInteractionCount`. Thumbnails, content files, embed players and creator profiles are never fetched. Clip, BroadcastEvent and SeekToAction enhancements are out of scope.

**Review Snippet validator (Phase 5B.2.6):** `Review` requires `author` (Person or Organization with non-empty name under 100 chars), `itemReviewed` (standalone only) with `itemReviewed.name`, and `reviewRating` with `reviewRating.ratingValue` — except a rating may be omitted when both author and `datePublished` are present. `AggregateRating` requires `itemReviewed` (standalone only) with `itemReviewed.name`, `ratingValue`, and at least one of `ratingCount` or `reviewCount`. Rating values accept numeric (dot separator), fraction (`6 / 10`), or percentage (`60%`) forms; comma-decimal values and zero denominators are rejected. Recommended properties (`datePublished`, `bestRating`, `worstRating`, `ratingCount`, `reviewCount`) are advisory only. Supported reviewed item types: Book, Course, CreativeWorkSeason, CreativeWorkSeries, Episode, Event, Game, HowTo, LocalBusiness, MediaObject, Movie, MusicPlaylist, MusicRecording, Organization, Product, Recipe, SoftwareApplication. Self-serving review eligibility for LocalBusiness/Organization is reported `notMeasured`. Thumbnails, content files, author profiles and item pages are never fetched.

**LocalBusiness validator (Phase 5B.2.7):** validates `LocalBusiness` and active Schema.org subtypes (`Restaurant`, `Store`, `DaySpa`, `HealthClub`, etc.) established via the pinned registry without matching unrelated `Organization` subtypes. `name` (non-empty text) and `address` (resolving to `PostalAddress`, without requiring individual subproperties) are required. Recommended properties (`geo` with `latitude`/`longitude` range and 5-decimal precision guidance reporting `notMeasured` when JSON parsing strips lexical precision, `openingHoursSpecification` with `HH:mm`/`HH:mm:ss` times including overnight `18:00–03:00`, all-day `00:00–23:59`, closed `00:00–00:00`, day names/URLs, and `YYYY-MM-DD` seasonal date ranges, `priceRange` < 100 chars, `url`/`menu` syntax, international `telephone`, `servesCuisine` for `FoodEstablishment` subtypes, nested `department` entities with naming guidance, and `aggregateRating`/`review` type checks integrated with Review Snippet) are advisory only. URLs and phone numbers are never fetched; Restaurant carousel and provider-restricted carousel requirements are out of scope (`image` is not required).

**Q&A (`QAPage`) validator (Phase 5B.2.8):** validates standard `QAPage` structured data (`QAPage`, `Question`, `Answer`, `Comment`). Expects one `QAPage` per scope and one `Question` under `mainEntity` (`name` and non-negative integer `answerCount` required). Answered questions (`answerCount > 0`) require at least one `acceptedAnswer` or `suggestedAnswer` `Answer` entity (`Answer.text` required); unanswered questions (`answerCount: 0` with no answers) are structurally valid with `notMeasured` rich-result eligibility. `Comment` requires non-empty `text` and supports cycle-safe nested/threaded replies. Recommended properties (`author`, `author.url`, `datePublished`, `dateModified`, `upvoteCount`, `commentCount`, `comment`, `digitalSourceType` `TrainedAlgorithmicMediaDigitalSource`/`AlgorithmicMediaDigitalSource`, `image`, `video`, `url`) are advisory only. Pagination where total counts exceed marked-up replies and external acceptance/page-intent semantics are reported `notMeasured`. URLs/images/videos/profiles are never fetched. Education Q&A (`education-qa`) remains out of scope and unimplemented.

**Discussion Forum validator (Phase 5B.2.9):** validates `DiscussionForumPosting` and `SocialMediaPosting` (excluding `BlogPosting`, `Article`, `QAPage`, `FAQPage`, `Review`, `Question`, and standalone `Comment`/`InteractionCounter`) across JSON-LD, Microdata, and RDFa. Requires `author` (`Person`/`Organization` with non-empty `name`), `datePublished` (ISO 8601 DateTime with time component; UTC never assumed), and post content (`text`, `image`, or `video`), supporting multiple posts without requiring `mainEntity` and applying the paginated/category external canonical `url` omission exception only when page context establishes it (`notMeasured` otherwise). `Comment` requires `author`, `datePublished` (DateTime), and `text`/`image`/`video` (without the pagination exception) and uses cycle-safe source-order traversal. Validates `InteractionCounter` with property-specific `interactionType` sets (`LikeAction`, `DislikeAction`, `ViewAction`, `CommentAction`, `ReplyAction`, `ShareAction` for posts/comments; `FollowAction`, `LikeAction`, `BefriendAction` for `author.interactionStatistic`; `WriteAction`, `FollowAction`, `LikeAction` for `author.agentInteractionStatistic`), `sharedContent` (`WebPage`, `ImageObject`, `VideoObject`, `DiscussionForumPosting`, `Comment`), `digitalSourceType` (`TrainedAlgorithmicMediaDigitalSource`/`AlgorithmicMediaDigitalSource`), `creativeWorkStatus`, `isPartOf`, and URL syntax (`headline` is not recommended for `SocialMediaPosting`). UGC origin, first-hand perspective, visible parity, comment display order, and interaction authenticity remain `notMeasured`; URLs and media are never fetched.

**Profile Page validator (Phase 5B.2.10):** validates `ProfilePage` (and active Schema.org subtypes confirmed by registry ancestry) across JSON-LD, Microdata, and RDFa while enforcing format and graph-scope isolation. Requires `ProfilePage.mainEntity` to resolve to exactly one `Person` or `Organization`, with identity satisfied by non-empty `name` or `alternateName` (both are not required). Recommended `dateCreated`/`dateModified` (ISO 8601, UTC never assumed) and Person/Organization properties (`alternateName`, `description`, `identifier`, `image` URL or `ImageObject`, `sameAs` HTTP(S) URLs) are advisory only and never fail validation. `agentInteractionStatistic` allows `FollowAction`/`LikeAction`/`WriteAction`/`ShareAction`; `interactionStatistic` allows `FollowAction`/`LikeAction`/`BefriendAction`; `userInteractionCount` must be a non-negative integer. Optional `hasPart` activity references are never mandatory. Page focus, website affiliation, profile authenticity, and interaction authenticity are reported `notMeasured`; URLs, profiles, images, and videos are never fetched. Standalone `Person`/`Organization` do not trigger this validator.

**Employer Aggregate Rating validator (Phase 5B.2.11):** validates `EmployerAggregateRating` (and active Schema.org subtypes confirmed by registry ancestry) across JSON-LD, Microdata, and RDFa while enforcing format and graph-scope isolation. Requires `itemReviewed` resolving to exactly one `Organization` (with established active Organization subtypes accepted), `ratingValue` (numeric, fraction, or percentage), and at least one of `ratingCount` or `reviewCount`. Recommended `bestRating` (default 5) and `worstRating` (default 1) are advisory only and never fail validation. `ratingValue` accepts numeric (dot separator), fraction, or percentage forms; comma-decimal values and zero or negative fraction denominators are rejected. Counts are validated independently as non-negative integers. Whether ratings are genuinely submitted by users, hosted on the website, submittable by users, accurately calculated, visibly available, or refer to one specific hiring organization is reported `notMeasured`; technical validation never implies Google Search eligibility. URLs and external rating sources are never fetched. Ordinary `AggregateRating`, `Review`, standalone `Organization`, and `JobPosting` entities do not trigger this validator.

**Software App validator (Phase 5B.2.12):** validates `SoftwareApplication`, `MobileApplication`, `WebApplication` (and active Schema.org subtypes confirmed by registry ancestry) across JSON-LD, Microdata, and RDFa while enforcing format and graph-scope isolation. A standalone `VideoGame` is not matched (Google shows no Software App rich result for it); `VideoGame` is validated only when co-typed with `SoftwareApplication` or `MobileApplication`, and `GameApplication` is treated as an `applicationCategory` value, not a type. Requires a non-empty `name`, an `offers` resolving to `Offer` with a non-negative numeric `price` (zero = free app; comma-formatted, negative and non-finite values rejected), and at least one of `aggregateRating` or `review`. Nested `AggregateRating`/`Review` entities are validated by the Review Snippet validator through the shared engine (no duplicated findings); unresolved references are `notMeasured`/`partial`. Recommended `applicationCategory` (checked against Google's documented values, advisory), `operatingSystem` (non-empty text, multiple supported) and `offers.priceCurrency` (recommended when price > 0; ISO 4217 syntax) never fail validation. Whether app content is visible, the price is current, and ratings reflect real users is `notMeasured`; technical validation never implies Google Search eligibility. Offers, app stores and external URLs are never fetched.

Image URLs are never fetched; their crawlability or indexability is never claimed from markup alone. JSON-LD nested entities resolve to deterministic internal observation IDs independent of source `@id`; explicit `@id` values are preserved in `itemId` with an `identityKind` classification (`iri`/`source-blank-node`/`generated-anonymous`), so generated anonymous IDs can never collide with explicit blank-node identifiers. Validation runs over the existing crawl result: no second crawl, no network requests, no Rich Results Test API, no Search Console. Findings are advisory ("Google documented technical checks passed") and never imply Google confirmation of appearance. See `packages/audits/src/structured-data/google/`.

## GEO audit rules (`@open-seo-agent-kit/audits`)

Four GEO rules run as `SiteRule` checks inside `TechnicalSeoAuditModule` over the shared `CrawlResult` (one crawl per audit, no extra network requests). Findings are emitted inside the `technical-seo` `AuditModuleResult` with individual `Finding.module = "geo"`:

- **`geo-robots-accessibility`**: reports `robots.txt` fetch/parse status for the `OpenSEO` user-agent (`parsed` → `measured`, `unavailable`/`failClosed`/`rateLimited` → `unavailable`, `notFetched` → `notMeasured`), separates `robots.txt` `Sitemap` directives from independently discovered sitemap URLs, and reports discovered pages blocked by `robots.txt` (without claiming the seed page was blocked). `llms.txt` is not currently evaluated.
- **`geo-ai-crawler-accessibility`**: evaluates the already-fetched `robots.txt` in memory per RFC 9309 §2.2.1/§2.2.2 for nine officially documented tokens grouped by purpose — search (`OAI-SearchBot`, `Claude-SearchBot`, `PerplexityBot`), general Google Search (`Googlebot`), training/usage control (`GPTBot`, `ClaudeBot`, `Google-Extended`), and user-initiated retrieval (`Claude-User`, `Perplexity-User`; `ChatGPT-User` is intentionally excluded). `Google-Extended` is a usage-control token (not a separate crawler) and does not control Google Search ranking or AI Overviews; `Perplexity-User` generally ignores `robots.txt`, so its entry reports the declared directive only. Redirect semantics follow RFC 9309 §2.3.1.2: a redirect of `robots.txt` itself applies those rules to the initially queried authority, while a cross-origin seed-page redirect evaluates the destination path against the destination authority's own `robots.txt` (never applying one authority's policy to another). Declared robots permission does not guarantee reachability, crawling, indexing, or AI citations.
- **`geo-content-extractability`**: reports static HTML `contentRegion`, `regionSelectionMethod`, `regionCount`, heading/H1 counts, `wordCount`, and `paragraphCount` (`notMeasured` when unfetched, missing signals, or the heading, paragraph, or text evidence it consumes is incomplete). `body-fallback` is not confirmed semantic main content, and these observations do not predict AI citations, rankings, or model extraction.
- **`geo-attribution-signals`**: separates explicit metadata, `rel="author"`, semantic attributes, and heuristic selectors; distinguishes `publisher` from `og:site_name`/`application-name` (not proof of a legal publisher entity); separates `published`/`modified` dates from `contextual`/`ambiguous` dates (`estimated` for heuristic-only or unconfirmed date signals; `notMeasured` when extraction is incomplete). No E-E-A-T or credibility score is computed.

## AEO audit rules (`@open-seo-agent-kit/audits`)

Three AEO rules run as `SiteRule` checks inside `TechnicalSeoAuditModule` over the shared `CrawlResult` (one crawl per audit, no extra network requests), reusing DOM-ordered `ContentSignals.sections`, `disclosures`, and `definitionGroups` extracted during the existing parse5 pass. Findings are emitted inside the `technical-seo` `AuditModuleResult` with individual `Finding.module = "aeo"`:

- **`aeo-question-answer-structure`**: observes explicit headings ending in `?` and whether each has immediately following content (`measured`), plus English interrogative-prefix headings without `?` only when `lang` starts with `en` (`estimated`, never confirmed question intent). Explicit `<summary>` questions ending in `?` are reported with their bounded answer snippets and raw `open`-attribute state; ambiguous disclosure grouping is `notMeasured`. Definition terms are never treated as questions. Missing sections or incomplete extraction are `notMeasured`.
- **`aeo-qa-content-alignment`**: compares `FAQPage` (`Question.name`, `acceptedAnswer.text`) and `QAPage` (`Question.name`, `acceptedAnswer.text`, `suggestedAnswer.text`) structured data strictly within the same `format` and `graphScope` against whitespace/case-normalized static HTML headings, paragraphs, section snippets, disclosure summaries/answer snippets, and definition terms/definitions. Emits no finding when no `FAQPage`/`QAPage` markup exists. Unmatched, truncated, >512-character, unresolved, ambiguous, or incomplete items are reported `notMeasured` — a bounded static HTML mismatch does not prove hidden, spam, or deceptive markup.
- **`aeo-direct-answer-structure`**: reports section counts, sections with following content, lead-paragraph availability, lists/tables per section, heading-only sections (informational only, not defects), and region totals, plus `<details>`/`<dl>` counts as additional answer formats — with no arbitrary universal word-count thresholds or subjective answer-quality scores (`notMeasured` when sections are missing or extraction is incomplete).

Disclosure and definition observations are bounded and DOM-ordered: `disclosures` carry summary text (≤256 chars), an answer snippet (≤512 chars) that excludes `<summary>` and nested `<details>`, the raw `open` attribute, and an ambiguity flag; `definitionGroups` keep each `<dt>` term run with its `<dd>` definitions in DOM order without inventing term-to-definition pairs (HTML5 `<div>` wrappers delimit groups). Nested disclosures are separate observations rather than part of a parent answer. The `open` attribute is raw static HTML only — it does not establish rendered or user-visible state, and disclosures without it are not represented as initially visible. Reaching item/text caps (100 disclosures, 100 groups, 20 terms/definitions per group, 256/512-char text limits) sets `extractionComplete = false`.

`ContentSignals.extractionComplete` keeps its aggregate meaning (false if any limit was reached), while optional `ContentSignals.extractionCompleteness` tracks `headings`, `paragraphs`, `sections`, `disclosures`, `definitionGroups`, `images`, and `text` independently. GEO/AEO rules gate each finding on the evidence it actually consumes: an image-only cap no longer suppresses heading, paragraph, text, disclosure, or definition measurements, and a disclosure or definition cap no longer suppresses section measurements. Relevant incomplete evidence still yields `notMeasured`; when scoped flags are absent (legacy signals), rules fall back conservatively to `extractionComplete`.

**Boundaries:** static HTML only; client-side rendered content, CSS visibility, and interactive state are not observed. FAQ/QAPage alignment is a bounded whitespace/case-normalized substring comparison, not semantic matching or rendered-visibility verification. Claim-to-citation analysis is deferred. None of these rules predict or guarantee featured snippets, AI citations, answer rankings, or answer quality.

## Content-quality diagnostics (`@open-seo-agent-kit/audits`)

Bounded paragraph observations (fingerprint, normalized snippet ≤512 chars, word count, order; ≤100 per page) are extracted from the content region (excluding nav/header/footer). Rules run over the same `CrawlResult` with module ids `onpage-content-integrity`, `onpage-content-repetition`, `onpage-content-structure`:

- **Integrity**: effectively empty content region (noting client rendering), explicit placeholder patterns (Lorem ipsum, TODO, TBD, "insert text here", etc.) as conservative `estimated` observations, and incomplete-extraction markers.
- **Repetition**: exact normalized paragraph matches across **≥3** pages, ignoring fragments < 80 chars. Reported as an informational repeated-content observation (clusters have deterministic IDs) — **not** a duplicate-content penalty; it does not prove plagiarism or scaled-content abuse, and legal disclaimers may legitimately repeat.
- **Structure**: paragraph count/distribution, long-paragraph observations, and a conservative English-only sentence estimate (`notMeasured` for other languages or truncated extraction).

**Boundaries:** no content-quality, originality, AI-detection, people-first or E-E-A-T score is computed. The engine cannot determine search-intent satisfaction, first-hand experience, factual accuracy, comprehensiveness, genuine originality, trustworthiness, or human/AI authorship.

## Editorial transparency analysis (`@open-seo-agent-kit/audits`)

Bounded `EditorialSignals` (authors, publisher metadata, dates) are extracted per HTML page. Rules run as site rules over the same `CrawlResult` with distinct module ids:

- **onpage-authorship**: explicit metadata, `rel=author`, semantic `itemprop=author`, and heuristic byline selectors (heuristic is `estimated`, never confirmed). Profile links are classified internal/external and marked `notMeasured` when unvisited. No identity, credential or expertise verification.
- **onpage-publisher**: `publisher`/`og:site_name`/`application-name` metadata; candidate informational pages (about, contact, editorial-policy, corrections, methodology, team, authors) matched from internal link paths (no substring domain matching). Unvisited candidates are `notMeasured`; missing pages are never errors.
- **onpage-sources**: external references with descriptive vs generic anchors; nofollow is not a trust failure; external destinations are `notMeasured` (not crawled). No trust scores, no accuracy claims, no originality claims.
- **onpage-dates**: published/modified/visible dates with raw values and timezone preserved; invalid dates are never silently corrected; conflicts, future dates reported. Old content is never labeled stale by age alone.

**E-E-A-T boundaries:** these rules report observable HTML signals and clearly labeled heuristics only. They never verify expertise, identity, reputation, first-hand experience, or factual accuracy, and never compute an E-E-A-T, trust, or authority score. Trust is the most important E-E-A-T component but cannot be fully measured from static HTML.

## On-page content analysis (`@open-seo-agent-kit/audits`)

Bounded `ContentSignals` are extracted per HTML page by the crawler (`main` → `article` → `role=main` → `body` fallback, with the method recorded). Rules run as site rules over the same `CrawlResult` (one crawl per audit) with distinct module identifiers:

- **onpage-content** (`content-structure`, `heading-quality`): region selection (body fallback explicitly not confirmed main content), word/paragraph/list/table observations (word count is not a quality verdict; no universal minimum), empty headings, informational level jumps, multiple H1 as informational only, extraction-incompleteness as `notMeasured`.
- **onpage-images** (`image-alt`): missing vs empty vs non-empty alt. `alt=""` is treated as decorative (info), never as missing. Image URLs are never fetched.
- **onpage-links** (`link-text`): accessible name from aria-label, anchor text, or image alt; empty names and generic anchors ("click here", "read more") are low severity, not confirmed ranking penalties; nofollow links are not flagged.

No AI-content detection, plagiarism, grammar, originality or keyword-density scoring is implemented.

## Performance intelligence (`@open-seo-agent-kit/audits`)

Field and lab data are kept strictly separate; no combined score is produced.

- **CrUX field data** (`queryCrux`): official Chrome UX Report API, p75 over a rolling ~28-day window. Bounded to 4 requests by default (origin + seed page × phone/desktop; hard max 8). Origin-level data is never assigned to pages. Requires `OPEN_SEO_GOOGLE_API_KEY`; a missing key yields `notMeasured`, never a failed audit.
- **Lighthouse lab data** (`queryPsi`): official PageSpeed Insights API, seed page only, mobile + desktop, performance category. PSI's own field-data objects are ignored. Requires explicit enablement. TBT is a lab diagnostic, not INP.
- **Thresholds**: LCP (≤2500 good / ≤4000 needs), INP (≤200 / ≤500), CLS (≤0.1 / ≤0.25) at p75; overall assessment never infers good from missing data.
- **Comparison**: field vs lab only when metric, form factor and units match; origin/page scope mismatch is marked, never hidden.

Enabling performance sends the target URL to Google APIs; it is off unless configured. Baseline Open SEO works with no paid API.

## Technical SEO audit (`@open-seo-agent-kit/audits`)

`TechnicalSeoAuditModule` implements the core `AuditModule` contract. It takes a `WebsiteCrawler` via dependency injection, performs exactly one crawl per execution, passes the `AbortSignal` through, and runs all technical rules against the shared `CrawlResult`. It never fetches pages directly and never creates its own HTTP client.

Rules run in deterministic order and are error-isolated. Findings are deduplicated by deterministic ID. On crawl cancellation the module returns `cancelled` while preserving findings from completed pages.

### Rules

| Rule | Category | Severity (typical) |
|---|---|---|
| `broken-internal-page`, `server-error`, `auth-restricted-page`, `unfetchable-page`, `redirect-failure`, `robots-blocked` | Availability | medium / high / info |
| `meta-noindex`, `googlebot-noindex`, `meta-nofollow`, `conflicting-indexation-directives` | Indexability | high / medium / low |
| `multiple-canonical`, `conflicting-canonical`, `invalid-canonical`, `canonical-target-error`, `canonical-target-noindex`, `canonical-target-redirects`, `cross-origin-canonical` | Canonical | medium / low / info |
| `missing-title`, `empty-title`, `duplicate-title`, `title-length-appearance`, `missing-description`, `empty-description`, `duplicate-description` | Metadata | medium / low / info |
| `missing-h1`, `multiple-h1` (informational), `empty-h1` | Headings | low / info |
| `single-redirect`, `redirect-chain`, `redirect-loop`, `internal-link-redirects` | Redirects | info / medium / high |
| `served-over-http`, `mixed-http-https` | HTTPS | medium / low |
| `security-hsts-*`, `security-csp-*`, `security-xcto-*`, `security-referrer-*`, `security-permissions-*`, `security-frame-protection-missing` | Security headers (browser hygiene) | low / info |
| `tls-expiring-7`, `tls-expiring-30`, `tls-legacy-version`, `tls-not-authorized`, `tls-observation-unavailable` | TLS observations | high / medium / info |
| `mobile-viewport-*`, `mobile-dynamic-serving-hint`, `mobile-rendering-not-measured` | Mobile signals | medium / low / info |

**Note:** Security-header findings are **browser security hygiene**, not direct Google ranking factors. TLS findings are connection-specific. Viewport presence does not prove mobile friendliness, and mobile rendering/parity is `notMeasured` (no browser rendering or device emulation in this phase). No aggregate security score is produced.

### Site-level analyses (Phase 3B.1)

Run once per crawl against the same `CrawlResult` (no additional crawl, no per-rule fetching):

- **Sitemap consistency** (`sitemapConsistencyRule`): sitemap URLs returning 4xx/5xx, redirecting, noindex, canonicalizing elsewhere, duplicate entries, unvisited URLs (not marked broken), robots-blocked URLs, and truncated/partial coverage. A missing sitemap is not an error.
- **Internal link health** (`internalLinkHealthRule`): broken (404/410), server errors, redirecting links, redirect chains/loops, robots-blocked and unverified destinations, broken-link clusters, and truncated link extraction. A link to an unvisited or robots-blocked page is not broken.
- **URL variants** (`urlVariantRule`): requested URLs converging on one final URL (observed), shared canonical targets (estimated candidate), and sitemap/canonical conflicts. Query parameters and path case are preserved; regional variants and shared titles are never treated as duplicates.

### Evidence and measurement

Every finding carries a `measurementState`:
- **measured** — directly observed, with evidence (actual HTTP status, title text, header, canonical URL, robots directive, redirect chain).
- **estimated** — heuristic, with the method named.
- **notMeasured** — explains why no measurement was possible (e.g., canonical target not crawled).
- **unavailable** — explains why data could not be obtained.

The audit never invents evidence and never converts unavailable data into zero. No aggregate SEO score is produced in this phase.

### Informational vs confirmed signals

Some rules are **informational**, not confirmed ranking problems: `multiple-h1` (multiple H1s are valid HTML5), `cross-origin-canonical` (not inherently invalid), `title-length-appearance` (no fixed Google limit), `robots-blocked` (a crawl restriction, not a noindex). Missing meta description is a search-appearance improvement, not a ranking penalty.

### Limitations

- The crawler does not capture redirect status codes, so permanent vs temporary redirects are reported as `notMeasured`.
- Dynamically generated metadata (client-side JS) is not observed and is never reported as measured.
- Canonical selection/acceptedness by search engines is never asserted.
- Indexed status of a crawled page is never asserted; only directives are reported.
- Duplicate detection is exact-string across crawled pages only.

## Implemented Crawler API (`@open-seo-agent-kit/crawler`)

The crawler provides the secure HTTP transport foundation. It depends on `@open-seo-agent-kit/core`; core never depends on crawler.

| Export | Description |
|---|---|
| `validateUrl` | Validate/normalize a URL: http/https only, no credentials, port policy, IP-literal rejection, IDN handling |
| `classifyAddress` / `isAllowedAddress` / `isForbiddenAddress` | IANA-based IP classification (deny-by-default, IPv4-mapped IPv6 normalized) |
| `parseIPv4` / `parseIPv6` / `formatIPv6` | Strict IP parsing (rejects ambiguous representations) |
| `resolveAndValidate` | Resolve A/AAAA and validate every answer; rejects mixed public/private |
| `createPinnedLookup` | Node `lookup` function that resolves+validates inside the socket connection (rebinding-safe) |
| `readBoundedBody` | Streaming compressed/decompressed size enforcement via `node:zlib` |
| `SafeHttpClient` | GET-only client: pinned IP, TLS verification + SNI preserved, manual redirects, limits, AbortSignal |
| Error classes | `UrlValidationError`, `ForbiddenAddressError`, `DnsResolutionError`, `ResourceLimitError`, `ResponseEncodingError`, `RedirectError`, `RequestTimeoutError`, `RequestCancelledError` |

### Security guarantees

- **Deny-by-default SSRF protection** using the IANA special-purpose registries (not only RFC1918): private, loopback, link-local, unspecified, multicast, CGNAT, documentation, benchmarking, reserved, cloud metadata, IPv6 unique-local/link-local, and IPv4-mapped IPv6 containing forbidden IPv4.
- **DNS-rebinding protection**: A/AAAA resolution and validation happen inside the socket's `lookup` callback, so the connection is pinned to the exact validated IP. Fresh validation per connection; no connection reuse (`agent: false`).
- **TLS**: certificate verification never disabled; hostname-based verification and SNI preserved.
- **Redirects**: automatic following disabled; every redirect target re-validated; loops detected; max 5 by default.
- **Resource limits**: compressed transfer, decompressed body, request timeout, header size; streaming counts, never `Content-Length` only.

### Website crawling engine (Phase 2B)

`WebsiteCrawler.crawl(target, options?)` performs deterministic breadth-first crawling over a single origin by default, returning a typed `CrawlResult` (pages, internal/external URLs, sitemap and robots info, stats, status, timestamps, duration). Each page result carries requested/final URL, HTTP status, content type, depth, parent, discovery source, headers, crawl status, and error.

- **robots.txt** (RFC 9309): UTF-8, grouped user-agents, `*`/`$` patterns, longest-match with allow-on-tie, sitemap directives, malformed-line tolerance, 500 KiB limit. `2xx` parse, `4xx` unavailable, `429` backoff, `5xx`/network fail-closed. Open SEO uses its own `OpenSEO` token and never impersonates Googlebot.
- **Sitemaps** (sitemaps.org): urlset and sitemapindex, namespaces, lastmod, dedupe, cycle protection, same-origin by default, gzip with strict decompressed limit. Streaming saxes XML with DTD/XXE rejected and depth/element/URL limits.
- **Link discovery** (parse5): `a[href]`, `area[href]`, canonical/alternate; relative resolved against the final URL; fragments stripped; query preserved; deduped; non-HTTP(S) and credentialed URLs rejected. No JavaScript execution.

#### Crawl defaults (hard limits in parentheses)

| Option | Default | Hard limit |
|---|---|---|
| `maxPages` | 100 | 5000 |
| `maxDepth` | 3 | 20 |
| `maxConcurrency` | 2 | 16 |
| `minRequestIntervalMs` | 1000 | — |
| `maxAuditDurationMs` | 120000 | 1800000 |

Rate limiting uses a bounded per-origin scheduler (concurrency + minimum start interval, honoring robots `crawl-delay`), with bounded 429/503 retry and backoff. Cancellation via `AbortSignal` stops queued requests, in-flight requests (including outstanding DNS via `Resolver.cancel()`), sitemap/robots retrieval, and retry scheduling, returning a `cancelled` result with completed pages preserved.

### Known limitations

- Only a single `Content-Encoding` is supported (identity, gzip, deflate, br). Raw (headerless) deflate is not distinguished from zlib-wrapped deflate.
- GET only; no POST, bodies, auth, or cookies.
- Connection reuse is disabled by design in this phase.
- Private-target authorization is exact hostname + address matching only (no wildcards or subnets).
- JavaScript is not executed, so dynamically generated links are not discovered.
- DNS uses explicit, cancellable A/AAAA queries only. The `getaddrinfo` fallback was removed from the secure connection path, so hosts resolvable only via `/etc/hosts`, mDNS, or other OS-specific resolver sources will not resolve. This is a deliberate trade-off for cancellability and consistency.

#### Crawl scope

The seed URL's redirect chain establishes the **effective crawl origin**, which is then frozen. Redirects from discovered pages never expand scope: a target outside the effective origin is reported as out-of-scope and is not scheduled. The result records `seedRequestedUrl`, `seedFinalUrl`, and `effectiveOrigin`.

#### Sitemap limits (defaults / hard maximums)

| Limit | Default | Hard max |
|---|---|---|
| Compressed sitemap response | 2 MiB (SafeHttpClient) | 16 MiB |
| Decompressed sitemap size | 50 MiB | 50 MiB |
| Maximum sitemap URLs | 50,000 | 50,000 |
| Maximum index entries | 1,000 | 50,000 |
| XML nesting depth | 100 | 256 |
| XML element count | 500,000 | 2,000,000 |
| Maximum URL length | 2,048 | 8,192 |
| Maximum index recursion depth | 4 | 10 |

Requested limits are clamped to the hard maximums. Truncation is reported explicitly (`truncated` + reason), never silently treated as complete.

## Implemented Core API (`@open-seo-agent-kit/core`)

The core package provides the foundational contracts for the Open SEO audit engine. It contains no SEO-specific crawling or auditing logic.

### Types

| Type | Description |
|---|---|
| `AuditTarget` | The website URL and domain being audited |
| `AuditContext` | Execution context including `AbortSignal` for cancellation |
| `FindingEvidence` | Traceable evidence supporting a finding |
| `MeasurementState` | Discriminated union: `measured` \| `estimated` \| `notMeasured` \| `unavailable` |
| `FindingSeverity` | `critical` \| `high` \| `medium` \| `low` \| `info` |
| `FindingImpact` | `high` \| `medium` \| `low` |
| `AuditStatus` | `pending` \| `running` \| `completed` \| `cancelled` \| `failed` |
| `Finding` | A single audit finding with evidence and measurement state |
| `AuditModuleResult` | Result from a single audit module |
| `AuditResult` | Complete result of an audit run |
| `AuditModule` | Interface for pluggable audit modules |

### Audit Engine

`AuditEngine` is a minimal, pluggable engine that:

- Registers audit modules in deterministic execution order
- Executes modules against an `AuditTarget` with `AuditContext`
- Collects findings and returns a typed `AuditResult`
- Isolates module-level errors (one failure doesn't stop others)
- Supports cooperative cancellation via `AbortSignal`:
  - If the signal is already aborted, no modules execute.
  - Before each module, the engine checks `signal.aborted`.
  - After each module resolves, the engine checks `signal.aborted`.
  - If a module throws an `AbortError` while the signal is aborted, the
    module is classified as `cancelled` (not `failed`).
  - If a module throws any other error, it is classified as `failed` and
    remaining modules continue.
  - Modules must cooperatively observe `AbortSignal`; the engine cannot
    forcibly stop non-cooperative code.
  - The engine's running state is always released, including on error
    and cancellation paths.
- Provides clear execution status (`completed`, `cancelled`, `failed`)

No SEO-specific rules are hardcoded into the engine. Audit modules are registered externally and contain the domain-specific logic.


## What it is

Open SEO is a production-quality, open-source toolkit covering:

| Capability | Status |
|---|---|
| Technical SEO | Planned |
| On-page SEO | Planned |
| Off-page SEO | Planned |
| Content SEO | Planned |
| Keyword Research | Planned (free + paid) |
| Competitor Analysis | Planned |
| GEO (Generative Engine Optimization) | First-class |
| AEO (Answer Engine Optimization) | First-class |
| AI Search Visibility | Planned |
| Schema and Structured Data | Partial (extraction + vocabulary validation + Google feature registry) |
| E-E-A-T Analysis | Planned |
| Backlink Analysis | Planned (free + paid) |
| Local SEO | Planned |
| E-commerce SEO | Planned |
| International SEO | Planned |
| Website Crawling | Planned |
| Automated SEO Fixes | Planned (opt-in, authorized) |
| Progress Tracking and Reporting | Planned |

SEO, GEO and AEO are first-class capabilities in the architecture — not afterthoughts.

## How it works

1. A user tells a compatible agent: audit `https://website.com` (convention: `website.com/open-seo`).
2. The agent detects project context, selects the Open SEO skill/MCP integration.
3. Open SEO crawls accessible pages **read-only by default**, audits them, and produces evidence-backed findings.
4. Findings are prioritized by severity and impact into an actionable SEO + GEO + AEO improvement plan.
5. Code fixes are applied **only** when repository access is available and the user explicitly authorizes them. Every modification is validated with tests.
6. Open SEO never modifies a production website without explicit authorization.

## CLI (`@open-seo-agent-kit/cli`)

Run an audit from a terminal without writing any application code. The CLI wires the existing pipeline (`WebsiteCrawler → TechnicalSeoAuditModule → AuditEngine`), performs exactly one crawl per audit, and keeps the crawler's safety defaults (SSRF/DNS-rebinding protection, robots, rate limits) enabled.

```bash
open-seo --help
open-seo audit https://example.com
open-seo audit https://example.com --max-pages 20 --max-depth 3
open-seo audit https://example.com --json
open-seo audit https://example.com --output report.txt
open-seo audit https://example.com --json --output report.json
```

During development (before the package is installed globally), invoke the built entry point directly:

```bash
npm install
npm run build
node packages/cli/dist/main.js audit https://example.com
```

Text reports group findings by severity with rule id, affected URL, measurement state and recommendation; `--json` emits the raw `AuditResult`. Exit codes: `0` audit completed (findings may still be present), `1` crawl/audit failure or cancellation, `2` invalid arguments.

## MCP Server (`@open-seo-agent-kit/mcp`)

Expose the Open SEO audit engine to MCP-compatible AI agents over `stdio` using the official MCP TypeScript SDK v2 (`@modelcontextprotocol/server`). The server wires the same read-only pipeline (`WebsiteCrawler → TechnicalSeoAuditModule → AuditEngine`) with SSRF/DNS-rebinding protections, robots.txt compliance, rate limits, and request cancellation (`ctx.mcpReq.signal`) intact.

**Exposed tool:** `open_seo_audit` (`url` required `http(s)` URL; optional `maxPages` positive integer; optional `maxDepth` non-negative integer). Returns the serialized `AuditResult` JSON (status, target, duration, module results, findings, severities, measurement states, evidence, and recommendations). `stdout` is reserved exclusively for MCP JSON-RPC protocol messages; startup and diagnostic logs go to `stderr`.

Build and run from source:

```bash
npm install
npm run build
node packages/mcp/dist/main.js
```

Generic MCP client configuration (`stdio` transport):

```json
{
  "mcpServers": {
    "open-seo": {
      "command": "node",
      "args": ["/path/to/open-seo-agent-kit/packages/mcp/dist/main.js"]
    }
  }
}
```

When installed globally or via `npx`, use `"command": "open-seo-mcp"` with `"args": []`.

## Agent compatibility goals

- Claude Code — skill + custom command (`.claude/skills/`, `.claude/commands/`)
- OpenAI Codex — skill (`.agents/skills/`)
- Google Antigravity — Native Plugin adapter (`.antigravity-plugin/plugin.json` + `skills/` + `mcp_config.json`, `agy plugin` CLI)
- Gemini CLI — skill (`.gemini/skills/`)
- Cursor — skill (`.cursor/skills/`)
- OpenCode — skill (`.opencode/skills/`, `.claude/skills/`, `.agents/skills/`)
- GitHub Copilot — VS Code agent skills (workspace/user)
- Other agents supporting the [Agent Skills specification](https://agentskills.io/specification), [MCP](https://modelcontextprotocol.io/), or [Agent Plugins 1.0](https://agent-plugins.org/specification)

Shared capabilities live in the core library; agent-specific integration code (`SKILL.md`, plugin manifests, adapter configs) lives under `skills/`, `integrations/`, and `plugins/`. No agent compatibility is claimed until implemented and verified.

## Agent Skills

The canonical portable skill is `skills/open-seo-audit/SKILL.md`. Copy the entire `skills/open-seo-audit/` folder into the agent's supported project skill location:

- Codex: `.agents/skills/`
- Claude Code: `.claude/skills/`
- GitHub Copilot: `.github/skills/`

Agent clients must support the Agent Skills specification. Copying the folder into the repository's `skills/` directory does not by itself make every agent discover or load it. The Open SEO MCP tool (`open_seo_audit`) or the Open SEO CLI (`open-seo audit`) is a separate runtime prerequisite and must be available for the skill to function.

### Installing the Skill

Use the dependency-free installer script to copy `skills/open-seo-audit/` into verified agent project or user skill directories. Shared destinations (such as `.agents/skills/`) are deduplicated automatically so the skill is copied only once per unique path. Pass `--scope user` for user-level directories, or `--force` to replace existing copies:

```bash
# List all installer-supported agents, destinations, shared counts, and caveats
node scripts/install-skill.mjs --list-agents

# Install for an individual agent
node scripts/install-skill.mjs --agent codex --scope project
node scripts/install-skill.mjs --agent claude --scope user
node scripts/install-skill.mjs --agent copilot --scope project

# Install for all 25 supported agents (deduplicated: 6 project / 6 user destinations)
node scripts/install-skill.mjs --agent all --scope project
```

See [docs/agent-compatibility.md](docs/agent-compatibility.md) for the full 28-agent research registry, exact paths, MCP transport support, excluded agents (`Continue`, `Aider`, `Amazon Q Developer CLI`), and caveats. This script installs Skill files only — registering the Open SEO MCP server (`open_seo_audit`) or CLI (`open-seo`) is a separate step. Only Codex has a completed Open SEO end-to-end runtime verification test.

### Configuring the MCP Server

Build Open SEO first so `packages/mcp/dist/main.js` exists (`npm install && npm run build`). Then use the separate dependency-free MCP configurator to register `@open-seo-agent-kit/mcp` (`stdio` transport, tool `open_seo_audit`) without touching unrelated MCP servers or Agent Skill files:

```bash
# List automated JSON agents (20), manual/extension agents (5), paths, and adapters
node scripts/configure-mcp.mjs --list-agents

# Preview without modifying any files
node scripts/configure-mcp.mjs --agent claude --scope project --dry-run

# Configure a single agent (project or explicit user scope)
node scripts/configure-mcp.mjs --agent claude --scope project
node scripts/configure-mcp.mjs --agent copilot --scope user

# Configure all automatically supported agents for a scope (16 project / 19 user)
node scripts/configure-mcp.mjs --agent all --scope project
node scripts/configure-mcp.mjs --agent all --scope user --force
```

Agents using TOML, YAML, Bash-like scripts, or extensions (`codex`, `vibe`, `goose`, `crush`, `pi`) are reported as manual setup with suggested commands rather than edited with regexes. See [docs/mcp-compatibility.md](docs/mcp-compatibility.md) for exact schemas, manual setup examples, and runtime limitations.

## Technical direction

- Node.js runtime, TypeScript
- npm workspaces monorepo
- Official Agent Skills specification
- Official Model Context Protocol (MCP) + `@modelcontextprotocol/server` and `@modelcontextprotocol/client` v2
- Official Agent Plugins Specification 1.0.0 (`plugin.json`, `skills/`, `mcp.json`)
- Antigravity Native Plugin system (`.antigravity-plugin/plugin.json`, `skills/`, `mcp_config.json`, `agy plugin` CLI)
- Cross-platform CLI
- No mandatory paid API
- No unnecessary database dependency
- No frontend dashboard in the initial product
- No Bun

## Security

Auditing is **read-only by default**. Protections are designed against SSRF, private network access, DNS rebinding, malicious redirects, excessive crawling, resource exhaustion, unsafe file modifications, and secret/credential exposure. See `docs/SECURITY.md`.

## Repository structure (Phase 2A)

```
packages/
  core/      @open-seo-agent-kit/core        — shared types, measurement model, finding model, audit engine
  crawler/   @open-seo-agent-kit/crawler     — URL validation, IP classification, DNS-pinned lookup, Safe HTTP client, BFS crawler, document signals
  audits/    @open-seo-agent-kit/audits      — technical SEO audit module and rules
  cli/       @open-seo-agent-kit/cli         — terminal CLI: runs the audit pipeline and renders text/JSON reports
  mcp/       @open-seo-agent-kit/mcp         — stdio MCP server exposing the open_seo_audit tool
skills/             Agent Skills (SKILL.md per skill — portable across agents)
integrations/       Agent-specific integration code
plugins/            Provider-specific plugin packages (Agent Plugins 1.0, Antigravity Native)
docs/               Product, architecture, compatibility, security, roadmap, ADRs
```

Additional workspace packages (`@open-seo-agent-kit/fixes`, `@open-seo-agent-kit/report`) are introduced in later phases as their boundaries justify separation.


## Plugin packaging

Open SEO is distributed to agents through portable plugin packages. The core SEO/GEO/AEO capabilities live in the `@open-seo-agent-kit/*` npm packages and are independent of any agent-specific configuration. Plugin packaging is a thin distribution layer:

- **Agent Skills** (`SKILL.md`) — the portable, cross-agent component, reused across Claude Code, OpenCode, Gemini CLI, Cursor, Copilot, and Codex.
- **Agent Plugins 1.0** (`plugin.json` + `skills/` + `mcp.json`) — for clients conforming to the [Agent Plugins Specification 1.0.0](https://agent-plugins.org/specification).
- **Antigravity Native Plugin** (`.antigravity-plugin/plugin.json` + `skills/` + `mcp_config.json` + optional `agents/`, `rules/`, `hooks.json`) — for Google Antigravity, validated with `agy plugin validate --strict`.

Plugin packages contain no SEO business logic — skills instruct the agent to invoke the Open SEO CLI or MCP server. All crawling, auditing, scoring, and reporting logic lives exclusively in the `@open-seo-agent-kit/*` packages.

## Free vs paid integrations

Open SEO works with no paid API. Free capabilities use only public, unauthenticated data (HTTP fetch, robots.txt, sitemap, HTML meta/headings/structured data, security headers, local heuristics). Some free Google APIs require an API key for automated use: PageSpeed Insights (key recommended), Search Console (free, OAuth), CrUX (free quota, API key required). Optional paid integrations (DataForSEO, Ahrefs, SEMrush, SE Ranking) require user-supplied API keys and are opt-in. See `docs/ROADMAP.md` and `docs/ARCHITECTURE.md`.

## License

MIT (planned — see `docs/PRODUCT.md`).

## Contributing

Phase 1 is complete. Review `docs/` for architecture and decisions. See `docs/DECISIONS/ADR-0001.md` for the governing architectural decision. Future phases implement crawler, audit modules, CLI, MCP server, and agent integrations.
