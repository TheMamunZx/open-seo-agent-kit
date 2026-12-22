# @open-seo-agent-kit/crawler

Secure web crawling and HTTP transport for Open SEO: SSRF-hardened fetching, DNS pinning, robots.txt (RFC 9309), sitemap parsing, and bounded HTML signal extraction.

## Responsibilities

- **`SafeHttpClient`** — GET-only client with deny-by-default SSRF protection, DNS-rebinding-safe pinned lookups, preserved TLS verification/SNI, manual redirect validation, streaming size limits and `AbortSignal` support.
- **`WebsiteCrawler`** — deterministic breadth-first crawling over a frozen effective origin, honoring robots.txt and sitemaps with rate limiting and cancellation.
- Bounded extractors for links, document signals, structured data, editorial signals and content signals, plus IP classification and URL validation.

## Safety boundaries

- Deny-by-default against private, loopback, link-local, metadata and other IANA special-purpose addresses.
- A/AAAA resolution and validation happen inside the socket lookup, pinning the connection to the validated IP.
- Private-target access is only possible via exact hostname + address authorization (intended for tests/controlled use).
- No JavaScript execution; static HTML parsing only.

## Installation

```bash
npm install @open-seo-agent-kit/crawler
```

Requires Node.js >= 26.0.0.

## Usage

```ts
import { WebsiteCrawler, SafeHttpClient, validateUrl } from '@open-seo-agent-kit/crawler';

const target = validateUrl('https://example.com');

const crawler = new WebsiteCrawler();
const result = await crawler.crawl(target.href, { maxPages: 20, maxDepth: 2 });
console.log(result.status, result.pages.length);

const client = new SafeHttpClient();
const response = await client.get('https://example.com/robots.txt');
console.log(response.status, response.body.length);
```

## Repository

Part of [open-seo-agent-kit](https://github.com/TheMamunZx/open-seo-agent-kit). Licensed under MIT.
