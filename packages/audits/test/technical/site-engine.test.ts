/**
 * Integration: one crawl per audit, all site rules share CrawlResult,
 * error isolation, cancellation, and determinism.
 */
import { describe, it, expect } from 'vitest';
import type { AuditContext, AuditTarget, Finding } from '@open-seo-agent-kit/core';
import type { CrawlOptions, CrawlResult, PageLink } from '@open-seo-agent-kit/crawler';
import { TechnicalSeoAuditModule, type CrawlProvider } from '../../src/technical/technical-audit.js';
import { sitemapConsistencyRule } from '../../src/technical/site-rules/sitemap-consistency.js';
import type { SiteRule } from '../../src/technical/rule-context.js';
import { page, signals, crawl } from './helpers.js';

const target: AuditTarget = { url: 'https://example.com/', domain: 'example.com' };
const context = (signal: AbortSignal = new AbortController().signal): AuditContext => ({ target, signal, startedAt: new Date() });

const link = (targetUrl: string): PageLink => ({ targetUrl, href: targetUrl, element: 'a', rel: [], internal: true });

class CountingCrawler implements CrawlProvider {
  calls = 0;
  constructor(private readonly result: CrawlResult) {}
  async crawl(_t: string, _o?: CrawlOptions): Promise<CrawlResult> {
    this.calls += 1;
    return this.result;
  }
}

function richCrawl(): CrawlResult {
  const p1 = page({ requestedUrl: 'https://example.com/', finalUrl: 'https://example.com/', links: [link('https://example.com/broken')] });
  const broken = page({ requestedUrl: 'https://example.com/broken', finalUrl: 'https://example.com/broken', httpStatus: 404, crawlStatus: 'failed' });
  const b = page({ requestedUrl: 'https://example.com/b', finalUrl: 'https://example.com/x' });
  const c = page({ requestedUrl: 'https://example.com/c', finalUrl: 'https://example.com/x' });
  return crawl([p1, broken, b, c], {
    sitemap: { discoveredUrls: ['https://example.com/broken', 'https://example.com/broken'], urlsFound: 2, truncated: false, errors: [] },
  });
}

describe('TechnicalSeoAuditModule site-rule integration', () => {
  it('runs exactly one crawl and applies all three site rules to the same result', async () => {
    const fake = new CountingCrawler(richCrawl());
    const mod = new TechnicalSeoAuditModule(fake);
    const result = await mod.execute(target, context());

    expect(fake.calls).toBe(1);
    const rules = new Set(result.findings.map((f) => f.rule));
    expect(rules.has('sitemap-url-client-error')).toBe(true); // sitemap rule
    expect(rules.has('internal-link-broken')).toBe(true); // internal link rule
    expect(rules.has('observed-url-equivalence')).toBe(true); // url variant rule
  });

  it('isolates a site-rule error and keeps other site findings', async () => {
    const throwing: SiteRule = () => {
      throw new Error('site boom');
    };
    const fake = new CountingCrawler(richCrawl());
    const mod = new TechnicalSeoAuditModule(fake, { siteRules: [throwing, sitemapConsistencyRule] });
    const result = await mod.execute(target, context());

    expect(result.status).toBe('completed');
    expect(result.findings.some((f) => f.rule === 'sitemap-url-client-error')).toBe(true);
  });

  it('preserves completed findings on cancellation', async () => {
    const controller = new AbortController();
    controller.abort();
    const fake = new CountingCrawler(crawl([page({ requestedUrl: 'https://example.com/', finalUrl: 'https://example.com/', documentSignals: signals({ title: null }) })], { status: 'cancelled' }));
    const mod = new TechnicalSeoAuditModule(fake);
    const result = await mod.execute(target, context(controller.signal));

    expect(result.status).toBe('cancelled');
    expect(result.findings.length).toBeGreaterThan(0);
  });

  it('incomplete link extraction does not create false broken-link findings', async () => {
    const src = page({ requestedUrl: 'https://example.com/', finalUrl: 'https://example.com/', links: [link('https://example.com/x')], linksComplete: false });
    const fake = new CountingCrawler(crawl([src]));
    const mod = new TechnicalSeoAuditModule(fake);
    const result = await mod.execute(target, context());

    expect(result.findings.some((f) => f.rule === 'internal-link-broken')).toBe(false);
    expect(result.findings.some((f) => f.rule === 'link-extraction-incomplete')).toBe(true);
  });

  it('produces deterministic output across runs', async () => {
    const build = () => new TechnicalSeoAuditModule(new CountingCrawler(richCrawl()));
    const r1 = await build().execute(target, context());
    const r2 = await build().execute(target, context());
    const ids = (r: { findings: readonly Finding[] }) => r.findings.map((f) => f.id);
    expect(ids(r1)).toEqual(ids(r2));
  });
});
