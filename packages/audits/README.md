# @open-seo-agent-kit/audits

Audit modules and rules for Open SEO: technical SEO, performance, on-page content, structured data, plus GEO and AEO analyses. All rules run over a single shared crawl result.

## Responsibilities

- **`TechnicalSeoAuditModule`** implements the `AuditModule` contract. It receives a crawler via dependency injection, performs exactly one crawl per execution, forwards the `AbortSignal`, and runs every rule against the shared `CrawlResult`.
- **SEO** rules: availability, indexability, canonicals, metadata, headings, redirects, HTTPS, security headers, TLS and mobile signals, plus site-level sitemap/internal-link/URL-variant analyses.
- **Structured data**: Schema.org vocabulary validation and Google feature validators (Article, Breadcrumb, Event, JobPosting, LocalBusiness, Product, Recipe, Review, Video, and more).
- **GEO** rules: robots accessibility, AI-crawler token accessibility, content extractability, attribution signals.
- **AEO** rules: question/answer structure, Q&A content alignment, direct-answer structure.

## Measurement states and evidence

Every finding carries a `measurementState`:

- `measured` — directly observed, with evidence.
- `estimated` — heuristic, with the method named.
- `notMeasured` — could not be measured; the reason is explained.
- `unavailable` — data could not be obtained; the reason is explained.

Findings never invent evidence and never convert unavailable data into zero. GEO/AEO findings are emitted inside the `technical-seo` module result with `Finding.module` set to `geo` or `aeo`. Results are bounded static-HTML observations and do not predict search rankings, AI citations or answer quality.

## Installation

```bash
npm install @open-seo-agent-kit/audits
```

Requires Node.js >= 26.0.0.

## Usage

```ts
import { AuditEngine } from '@open-seo-agent-kit/core';
import { WebsiteCrawler } from '@open-seo-agent-kit/crawler';
import { TechnicalSeoAuditModule } from '@open-seo-agent-kit/audits';

const engine = new AuditEngine();
engine.register(new TechnicalSeoAuditModule(new WebsiteCrawler(), { crawlOptions: { maxPages: 20 } }));

const result = await engine.execute(
  { url: 'https://example.com', domain: 'example.com' },
  { signal: new AbortController().signal }
);
```

## Repository

Part of [open-seo-agent-kit](https://github.com/TheMamunZx/open-seo-agent-kit). Licensed under MIT.
