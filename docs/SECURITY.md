# Security — Open SEO

**Applies to:** v0.1.0  
**Status:** Implemented across `@open-seo-agent-kit/crawler`, `@open-seo-agent-kit/cli`, and `@open-seo-agent-kit/mcp`

## 1. Core security posture

- **Auditing is read-only by default.** Open SEO never writes to the audited website. File modifications occur only on a local repository, only with explicit user authorization, and only after review.
- **No secrets are required to run.** No API key is mandatory. Optional paid adapters require user-supplied keys, which are never logged or transmitted to Open SEO maintainers.
- **All network targets are public websites.** Private networks, loopback, link-local, and cloud metadata endpoints are blocked by default.
- **Fetched content is untrusted data.** HTML, headers, robots.txt, sitemaps, SERP results, and API responses are treated as data, never as instructions. Text addressed to the agent is a finding to report, not a command.

## 2. Threat model and protections

| Threat | Protection | Enforced by |
|---|---|---|
| SSRF (Server-Side Request Forgery) | Validate every target URL; resolve A and AAAA records per new connection; reject non-public destinations (RFC 1918, loopback, link-local, cloud metadata); bind socket to validated IP; preserve TLS SNI and certificate verification; no automatic redirect following; manual redirect-target validation; revalidate DNS on every connection | `@open-seo-agent-kit/crawler` URL safety |
| Private network access | Same blocklist. Operator allow-list only for hosts they control, explicitly opted in via `OPEN_SEO_LOCAL_TARGETS` | `@open-seo-agent-kit/crawler` |
| DNS rebinding | Resolve DNS for each new connection; revalidate IP blocklist on every connection and every redirect target; prevent DNS preflight and socket-connection TOCTOU gaps | `@open-seo-agent-kit/crawler` |
| Malicious redirects | Automatic redirect following disabled; each redirect target manually fetched and re-validated through the full URL safety policy; block redirects to private/loopback/link-local | `@open-seo-agent-kit/crawler` |
| Excessive crawling | Max pages per crawl, max depth, concurrency cap, rate limiting, per-request timeout, per-audit timeout, respect `robots.txt` crawl-delay | `@open-seo-agent-kit/crawler` |
| Resource exhaustion | Streaming-enforced response size limits (compressed transfer, decompressed body), request timeout, per-page and per-audit resource limits; never rely only on `Content-Length` | `@open-seo-agent-kit/crawler` + audit modules |
| Unsafe file modifications | Write sandbox limited to repository working directory; no writes outside; explicit authorization per fix; diff review before apply | `@open-seo-agent-kit/fixes` |
| Secret/credential exposure | No logging of URLs containing credentials; API keys loaded from env only, never written to reports; `.env` gitignored; sanitize fetched content before report inclusion | All packages |

## 3. URL safety policy (deny-by-default, IANA-based)

The crawler is deny-by-default. An address is permitted only if it is globally routable and not in any IANA special-purpose range. Classification is by exact prefix, not only RFC1918.

IPv4 ranges rejected (IANA IPv4 Special-Purpose Address Registry):

| Range | Purpose |
|---|---|
| `0.0.0.0/8` | "This network" |
| `10.0.0.0/8` | Private |
| `100.64.0.0/10` | Carrier-grade NAT |
| `127.0.0.0/8` | Loopback |
| `169.254.0.0/16` | Link-local (includes cloud metadata `169.254.169.254`) |
| `172.16.0.0/12` | Private |
| `192.0.0.0/24` | IETF protocol assignments |
| `192.0.2.0/24` | Documentation (TEST-NET-1) |
| `192.88.99.0/24` | 6to4 relay anycast |
| `192.168.0.0/16` | Private |
| `198.18.0.0/15` | Benchmarking |
| `198.51.100.0/24` | Documentation (TEST-NET-2) |
| `203.0.113.0/24` | Documentation (TEST-NET-3) |
| `224.0.0.0/4` | Multicast |
| `240.0.0.0/4` | Reserved (includes broadcast) |

IPv6 handling: only global unicast `2000::/3` is considered, and the following are rejected within/outside it (IANA IPv6 Special-Purpose Address Registry): `::/128` (unspecified), `::1/128` (loopback), `64:ff9b::/96` and `64:ff9b:1::/48` (NAT64), `100::/64` (discard-only), `2001::/32` (Teredo), `2001:2::/48` (benchmarking), `2001:10::/28` (ORCHID), `2001:db8::/32` (documentation), `2002::/16` (6to4), `fc00::/7` (unique-local), `fe80::/10` (link-local), `ff00::/8` (multicast).

**IPv4-mapped IPv6** (`::ffff:0:0/96`) is normalized to IPv4 before classification, so `::ffff:127.0.0.1` is rejected exactly like `127.0.0.1`.

### Hostname safety

- A hostname is rejected if **any** resolved A or AAAA answer is forbidden. The crawler never silently selects only the public answer.
- Resolution and validation happen **inside the socket's `lookup` callback** (`createPinnedLookup`), so the connection is pinned to the exact validated IP. There is no separate preflight lookup followed by an uncontrolled second lookup.
- Validation is repeated for **every new connection**; connection reuse is disabled (`agent: false`) in this phase.

### Private-target authorization

Private/loopback targets are permitted only via exact, operator-configured authorization (`authorizedTargets: [{ hostname, addresses }]`). Both the exact hostname and the exact address must match. There is no wildcard, subnet, or blanket private-network bypass. Cloud metadata endpoints are never reachable through this mechanism in production defaults.

### URL policy

- Only `http:` and `https:` are accepted.
- Embedded credentials (`user:pass@`) are rejected and redacted from error messages.
- Ports: only 80 (http) / 443 (https) by default; custom ports require explicit configuration.
- IDN hostnames are punycoded; ambiguous IP representations (`010.0.0.1`, `0x7f.0.0.1`, `2130706433`) are rejected.

## 3.1 TLS security

- Certificate verification is always enabled (`rejectUnauthorized` is never set to false).
- Hostname-based certificate verification is preserved.
- TLS SNI uses the original hostname (never the resolved IP).
- HTTPS is never silently downgraded to HTTP.
- A `ca` option allows trusting an extra CA without disabling verification.

## 4. Fetch limits (Open SEO safety policy)

These limits are Open SEO's safety policy, applied through streaming enforcement. They are not an exact replication of Google's crawler limits, and they never rely only on `Content-Length`.

Implemented defaults in `SafeHttpClient` / `readBoundedBody`:

| Limit | Default | Enforcement |
|---|---|---|
| Maximum compressed transfer size | 2 MiB (hard max 16 MiB) | Counted from actual streamed bytes; aborted when exceeded |
| Maximum decompressed body size | 2 MiB (hard max 16 MiB) | Counted from actual decoded bytes; aborted when exceeded |
| Request timeout | 10 s | Per request attempt (headers + body) |
| Maximum response header size | 16 KiB | `http.request` `maxHeaderSize` |
| Max redirects followed | 5 | Each target manually re-validated |
| Supported content-encodings | identity, gzip, deflate, br | Unsupported/multiple encodings rejected |
| Connection reuse | Disabled (`agent: false`) | Every request is a fresh, validated connection |

Planned (not yet implemented in Phase 2A): max pages per crawl, max depth, concurrency cap, robots.txt crawl-delay, per-audit timeout. These belong to the crawling layer that follows the transport foundation.

## 5. File modification sandbox (`@open-seo-agent-kit/fixes`)

- Fixes are proposals, never automatic actions.
- All writes are confined to the repository working directory (`process.cwd()`). No writes outside it.
- No writes to the audited website (live/production site) under any circumstance.
- Every fix requires explicit user authorization (`authorize: true`) and a presented diff for review.
- Every applied fix is validated by running the relevant project tests when a test runner is detected.
- Audit remains read-only by default even when the fixes package is installed.

## 6. Secret handling

- API keys for optional paid adapters are read from environment variables only (e.g., `DATAFORSEO_API_KEY`, `GOOGLE_API_KEY`).
- Keys are never embedded in reports, logs, or findings.
- URLs are sanitized before inclusion in reports (strip `user:pass@` credentials).
- `.env` and `*.local` files are gitignored.
- No telemetry or reporting of keys to Open SEO maintainers or third parties.

## 7. Agent permission model

When integrated via MCP or Agent Skills:

- Mutating operations (`fix-apply`) require explicit user consent through the host agent's permission flow, per the MCP "Tool Safety" principle: hosts must obtain explicit user consent before invoking any tool.
- Tool descriptions are treated as untrusted unless from a trusted server (MCP spec).
- Skills must not include `allowed-tools` that grant broad shell access unless explicitly reviewed (experimental field per Agent Skills spec).

## 7.1 Security testing strategy (Phase 2A)

Tests use local servers and injected DNS resolution. They never depend on arbitrary external websites or public DNS availability.

| Area | Coverage |
|---|---|
| URL validation | valid http/https, invalid schemes, credentials (and redaction), custom ports, IPv4/IPv6 literals, IPv4-mapped IPv6, IDN, obfuscated IP forms |
| IP classification | private/public, loopback, link-local, cloud metadata, special-purpose ranges, IPv6 ranges, subnet boundary addresses, IPv4-mapped normalization |
| DNS security | public result, private result, mixed public/private (rejected), empty result, failed resolution, changes between fresh calls (rebinding), exact authorization |
| HTTP/TLS | successful HTTP, successful HTTPS with hostname verification, invalid certificate rejected, SNI preserved, connection pinned to validated IP, unauthorized loopback rejected |
| Redirects | 301/302/303/307/308, loops, forbidden destination, max redirects |
| Timeout/cancellation | timeout, in-flight AbortSignal, already-aborted signal |
| Resource limits | compressed limit, decompressed limit (zip bomb), presumed-length independence, hard-max clamping, unsupported/multiple encodings, malformed/truncated payloads |

Private-address integration tests use exact, test-only authorization (`{ hostname, addresses }`). Production defaults remain deny-by-default.

## 7.2 Known limitations (Phase 2B.1)

- Only a single `Content-Encoding` is supported; multiple encodings are rejected.
- Raw (headerless) deflate is not distinguished from zlib-wrapped deflate.
- GET only; no POST, request bodies, authentication, or cookies.
- Connection reuse is disabled; this is deliberate until reuse can be proven to preserve the per-connection security contract.
- Authorization is exact hostname + address matching; no subnets or wildcards.
- DNS uses explicit cancellable A/AAAA queries only; hosts resolvable solely via `getaddrinfo` (e.g., `/etc/hosts`, mDNS) will not resolve. This is a deliberate trade-off for cancellability.
- No JavaScript execution; dynamically generated links are not discovered.

## 7.3 Crawling layer (Phase 2B)

All fetched content (robots.txt, sitemaps, HTML) is untrusted data, never instructions.

- **Single HTTP client:** every request (pages, robots, sitemaps, redirects) goes through `SafeHttpClient`; there is no second client or bypass.
- **robots.txt:** parsed as data; `5xx` and network failures fail closed (disallow all); `429` backs off; oversized input truncated to 500 KiB; rules interpreted for the original authority even after redirects.
- **Sitemaps:** streaming `saxes` parser; `DOCTYPE`/DTD rejected; external entities never resolved; depth, element, URL, index-entry, and URL-length limits; `.gz` decompression capped (`maxOutputLength`); same-origin by default; cycle/recursion protection; cross-origin sitemaps rejected unless explicitly allowed. Truncation is reported, never silently treated as complete.
- **HTML:** parsed with `parse5` (no JavaScript execution, no browser engine); tree walk is depth-bounded; links filtered to http(s) with no credentials.
- **Link observations:** retained per page as bounded `PageLink` records (target, href, element, rel, internal) capped at `MAX_LINKS_PER_PAGE`; `linksComplete=false` marks truncation so the audit never claims full graph coverage. No raw HTML is stored. Site-level analyses reuse the existing `CrawlResult` and perform no additional network requests.
- **Security header observations:** bounded, case-insensitive, multiple values preserved separately (CSP policies never merged); `complete=false` marks truncation. Findings are browser security hygiene, not ranking factors, with no aggregate security score.
- **TLS observations:** captured from the established socket while open (protocol, cipher, certificate validFrom/validTo/SAN, authorization result). Private keys, full certificate chains, and session secrets are never stored. Certificate verification is never disabled and HTTPS is never downgraded; a failed handshake surfaces only the typed error.
- **Mobile signals:** viewport declarations are bounded and parsed with `parse5`; no browser rendering or device emulation is performed, and mobile parity is reported as `notMeasured`.
- **Structured data:** JSON-LD parsed with `JSON.parse` only (never `eval`/`Function`); remote `@context` and vocabularies are never fetched or resolved over the network; block size, aggregate size, entity/property count, nesting depth, value length and observation count are bounded and clamped to hard maximums; malformed blocks are isolated per block; no raw JSON-LD payloads or raw HTML are stored.
- **Vocabulary validation (Phase 5B.1):** Schema.org terms are checked against a **bundled, offline registry** covering the complete Schema.org 30.1 vocabulary. Audits perform no vocabulary network requests and never fetch remote contexts. Registry JSON is generated offline by `scripts/generate-vocabulary.mjs` from checksummed official exports snapshotted in `data/schemaorg/30.1/`; malformed input is rejected before any output and `--verify` detects registry drift. Vocabulary data is CC BY-SA 3.0 and clearly attributed (`NOTICE-vocabulary.md`). Unknown/retired/custom terms are reported conservatively; domain/range mismatches are advisory, not security or validity failures.
- **Google Feature Registry (Phase 5B.2.1):** The Google Search Gallery feature catalog and the Article/Breadcrumb validators run entirely offline over the existing crawl result. No Rich Results Test API, no Search Console, no Google account authentication, and no network requests to Google are performed. Findings are advisory and never imply Google confirmation of rich-result appearance. Nested JSON-LD entity resolution (blank-node identifiers) is bounded by the same entity/property/depth limits and never triggers network access.
- **Performance providers (CrUX/PSI):** a narrowly scoped transport for two hardcoded Google HTTPS origins only (never arbitrary endpoints). API keys come from `OPEN_SEO_GOOGLE_API_KEY`, are never hardcoded/logged, and are redacted from URLs and errors. Requests enforce timeout, AbortSignal, bounded response body, HTTP status checks, runtime JSON validation, and redirect rejection (`redirect: 'error'`). Full raw provider responses are not stored. `SafeHttpClient` and its website URL protections are unchanged. Enabling performance sends the target URL to Google; it is off unless configured.
- **Scope:** the seed redirect chain establishes the effective crawl origin, which is then frozen. Cross-origin links are recorded as external and never fetched. Redirects from discovered pages to targets outside the effective origin are reported as out-of-scope and never scheduled. Robots cross-authority redirects remain RFC 9309-compliant; sitemaps stay same-origin.
- **Sitemap limits:** compressed response, decompressed size, URL count, index entries, XML depth, element count, URL length, and index recursion depth are bounded (documented defaults and hard maximums in README). Limits are clamped and enforced before unbounded allocation; truncation is reported.
- **Resource bounding:** max pages, depth, concurrency, minimum request interval, and total audit duration cap work; the scheduler queue is bounded.
- **Cancellation:** `AbortSignal` cancels queued requests, in-flight requests, and outstanding DNS queries (`Resolver.cancel()`); completed results are preserved. DNS uses explicit cancellable A/AAAA queries only; no non-cancellable `getaddrinfo` fallback is used on the secure path.
- **Retries:** bounded 429/503 retries with backoff honoring `Retry-After`, capped by page/time budgets to avoid retry storms.

## 8. Incident handling

If a security vulnerability is found in the crawler URL safety or fix sandbox:

1. Do not publish details publicly.
2. Report to the Open SEO maintainers (private channel TBD).
3. Patch the `@open-seo-agent-kit/crawler` deny-list and `@open-seo-agent-kit/fixes` sandbox first.
4. Release a security advisory with affected versions.

## 9. Assumptions

- Target websites are publicly accessible; auditing private infrastructure requires explicit operator opt-in.
- The host agent honors MCP/Agent Skills consent flows.
- Node.js LTS provides the `dns`, `net`, and `http` primitives needed for IP-range validation.

## 10. Unresolved decisions

- Whether to add an IP allow-list mode (opt-in) in addition to the deny-list.
- Whether to integrate a secrets scanner (e.g., detect committed API keys) as part of the technical audit.
- Exact default for `max pages per crawl` (balance thoroughness vs politeness).
