/**
 * Test helpers: construct CrawlPageResult / CrawlResult fixtures and
 * RuleContext without any network.
 */
import type { CrawlPageResult, CrawlResult, DocumentSignals } from '@open-seo-agent-kit/crawler';
import type { AuditTarget } from '@open-seo-agent-kit/core';
import type { RuleContext, TechnicalRule } from '../../src/technical/rule-context.js';
import type { Finding } from '@open-seo-agent-kit/core';

export function signals(o: Partial<DocumentSignals> = {}): DocumentSignals {
  return {
    title: 'Example Title',
    metaDescription: 'A description.',
    metaRobots: [],
    metaGooglebot: [],
    canonical: [],
    h1Count: 1,
    h1Texts: ['Example'],
    lang: 'en',
    viewport: [],
    retrievedAt: new Date('2026-01-01T00:00:00Z'),
    parseError: null,
    complete: true,
    ...o,
  };
}

export function page(o: Partial<CrawlPageResult> = {}): CrawlPageResult {
  const requestedUrl = o.requestedUrl ?? 'https://example.com/';
  const finalUrl = o.finalUrl ?? requestedUrl;
  return {
    requestedUrl,
    finalUrl,
    httpStatus: 200,
    contentType: 'text/html',
    depth: 0,
    parentUrl: null,
    discoverySource: 'start',
    headers: {},
    crawlStatus: 'fetched',
    documentSignals: signals(),
    ...o,
  };
}

export function crawl(pages: CrawlPageResult[], o: Partial<CrawlResult> = {}): CrawlResult {
  const startUrl = o.startUrl ?? pages[0]?.requestedUrl ?? 'https://example.com/';
  return {
    startUrl,
    seedRequestedUrl: startUrl,
    seedFinalUrl: pages[0]?.finalUrl ?? startUrl,
    effectiveOrigin: new URL(startUrl).origin,
    pages,
    pagesVisited: pages.length,
    pagesSkipped: 0,
    pagesFailed: 0,
    internalUrls: pages.map((p) => p.finalUrl),
    externalLinks: [],
    sitemap: { discoveredUrls: [], urlsFound: 0, truncated: false, errors: [] },
    robots: { status: 'parsed', allowed: true, sitemaps: [] },
    stats: {
      requestsMade: pages.length,
      pagesFetched: pages.length,
      pagesSucceeded: pages.length,
      pagesFailed: 0,
      pagesSkipped: 0,
      pagesBlocked: 0,
      externalLinks: 0,
      durationMs: 0,
    },
    status: 'completed',
    startedAt: new Date('2026-01-01T00:00:00Z'),
    finishedAt: new Date('2026-01-01T00:00:01Z'),
    durationMs: 1000,
    ...o,
  };
}

function duplicates(values: readonly string[]): Set<string> {
  const counts = new Map<string, number>();
  for (const v of values) {
    if (v === '') continue;
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  return new Set([...counts].filter(([, c]) => c > 1).map(([v]) => v));
}

export function ctx(
  crawlResult: CrawlResult,
  target: AuditTarget = { url: crawlResult.startUrl, domain: new URL(crawlResult.startUrl).hostname }
): RuleContext {
  const pageByUrl = new Map<string, CrawlPageResult>();
  for (const p of crawlResult.pages) {
    if (!pageByUrl.has(p.requestedUrl)) pageByUrl.set(p.requestedUrl, p);
    if (!pageByUrl.has(p.finalUrl)) pageByUrl.set(p.finalUrl, p);
  }
  return {
    crawl: crawlResult,
    target,
    pageByUrl,
    duplicateTitles: duplicates(
      crawlResult.pages.map((p) => p.documentSignals?.title ?? '').filter((t) => t !== '')
    ),
    duplicateDescriptions: duplicates(
      crawlResult.pages.map((p) => p.documentSignals?.metaDescription ?? '').filter((d) => d !== '')
    ),
  };
}

export function run(rule: TechnicalRule, p: CrawlPageResult, c: RuleContext): Finding[] {
  return rule(p, c);
}

export function byRule(findings: readonly Finding[], rule: string): Finding[] {
  return findings.filter((f) => f.rule === rule);
}
