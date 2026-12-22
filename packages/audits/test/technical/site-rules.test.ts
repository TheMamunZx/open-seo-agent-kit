/**
 * Site-level rule tests: sitemap consistency, internal link health, URL variants.
 */
import { describe, it, expect } from 'vitest';
import type { CrawlPageResult, PageLink } from '@open-seo-agent-kit/crawler';
import { sitemapConsistencyRule } from '../../src/technical/site-rules/sitemap-consistency.js';
import { internalLinkHealthRule } from '../../src/technical/site-rules/internal-links.js';
import { urlVariantRule } from '../../src/technical/site-rules/url-variants.js';
import { page, signals, crawl, ctx, byRule } from './helpers.js';

const link = (targetUrl: string, internal = true): PageLink => ({
  targetUrl,
  href: targetUrl,
  element: 'a',
  rel: [],
  internal,
});

const runSite = (rule: (c: ReturnType<typeof ctx>) => unknown[], c: ReturnType<typeof crawl>) =>
  rule(ctx(c)) as ReturnType<typeof sitemapConsistencyRule>;

/* ----------------------------- Sitemap ----------------------------- */
describe('sitemap consistency', () => {
  const withSitemap = (urls: string[], pages: CrawlPageResult[], truncated = false) =>
    crawl(pages, { sitemap: { discoveredUrls: urls, urlsFound: urls.length, truncated, errors: [] } });

  it('valid sitemap URL → no error', () => {
    const p = page({ requestedUrl: 'https://example.com/a', finalUrl: 'https://example.com/a' });
    const f = runSite(sitemapConsistencyRule, withSitemap(['https://example.com/a'], [p]));
    expect(byRule(f, 'sitemap-url-client-error')).toHaveLength(0);
    expect(byRule(f, 'sitemap-url-server-error')).toHaveLength(0);
  });
  it('404 sitemap URL', () => {
    const p = page({ requestedUrl: 'https://example.com/a', finalUrl: 'https://example.com/a', httpStatus: 404, crawlStatus: 'failed' });
    expect(byRule(runSite(sitemapConsistencyRule, withSitemap(['https://example.com/a'], [p])), 'sitemap-url-client-error')).toHaveLength(1);
  });
  it('500 sitemap URL', () => {
    const p = page({ requestedUrl: 'https://example.com/a', finalUrl: 'https://example.com/a', httpStatus: 500, crawlStatus: 'failed' });
    expect(byRule(runSite(sitemapConsistencyRule, withSitemap(['https://example.com/a'], [p])), 'sitemap-url-server-error')).toHaveLength(1);
  });
  it('redirecting sitemap URL', () => {
    const p = page({ requestedUrl: 'https://example.com/old', finalUrl: 'https://example.com/new' });
    expect(byRule(runSite(sitemapConsistencyRule, withSitemap(['https://example.com/old'], [p])), 'sitemap-url-redirects')).toHaveLength(1);
  });
  it('noindex sitemap URL', () => {
    const p = page({ requestedUrl: 'https://example.com/a', finalUrl: 'https://example.com/a', documentSignals: signals({ metaRobots: ['noindex'] }) });
    expect(byRule(runSite(sitemapConsistencyRule, withSitemap(['https://example.com/a'], [p])), 'sitemap-url-noindex')).toHaveLength(1);
  });
  it('canonical mismatch', () => {
    const p = page({ requestedUrl: 'https://example.com/a', finalUrl: 'https://example.com/a', documentSignals: signals({ canonical: [{ raw: '/b', resolved: 'https://example.com/b' }] }) });
    expect(byRule(runSite(sitemapConsistencyRule, withSitemap(['https://example.com/a'], [p])), 'sitemap-canonical-mismatch')).toHaveLength(1);
  });
  it('duplicate sitemap entry', () => {
    const p = page({ requestedUrl: 'https://example.com/a', finalUrl: 'https://example.com/a' });
    expect(byRule(runSite(sitemapConsistencyRule, withSitemap(['https://example.com/a', 'https://example.com/a'], [p])), 'sitemap-duplicate-entry')).toHaveLength(1);
  });
  it('preserved duplicate evidence reaches the rule as measured', () => {
    const p = page({ requestedUrl: 'https://example.com/a', finalUrl: 'https://example.com/a' });
    const c = crawl([p], {
      sitemap: {
        discoveredUrls: ['https://example.com/a'],
        urlsFound: 1,
        truncated: false,
        errors: [],
        duplicates: [{ url: 'https://example.com/a', count: 3, sourceSitemapUrl: 'https://example.com/sitemap.xml' }],
      },
    });
    const f = byRule(runSite(sitemapConsistencyRule, c), 'sitemap-duplicate-entry');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('measured');
    expect(f[0]!.evidence!.content).toContain('3 times');
    expect(f[0]!.evidence!.content).toContain('sitemap.xml');
  });
  it('unvisited sitemap URL is not broken', () => {
    const f = runSite(sitemapConsistencyRule, withSitemap(['https://example.com/missing'], []));
    expect(byRule(f, 'sitemap-url-unvisited')).toHaveLength(1);
    expect(byRule(f, 'sitemap-url-client-error')).toHaveLength(0);
    expect(byRule(f, 'sitemap-url-unvisited')[0]!.measurementState.kind).toBe('notMeasured');
  });
  it('robots-blocked sitemap URL', () => {
    const p = page({ requestedUrl: 'https://example.com/a', finalUrl: 'https://example.com/a', crawlStatus: 'blocked', httpStatus: null });
    expect(byRule(runSite(sitemapConsistencyRule, withSitemap(['https://example.com/a'], [p])), 'sitemap-url-robots-blocked')).toHaveLength(1);
  });
  it('truncated sitemap is reported', () => {
    const f = runSite(sitemapConsistencyRule, withSitemap(['https://example.com/a'], [page({ requestedUrl: 'https://example.com/a', finalUrl: 'https://example.com/a' })], true));
    expect(byRule(f, 'sitemap-truncated')).toHaveLength(1);
  });
  it('missing sitemap → no false-positive error', () => {
    const f = runSite(sitemapConsistencyRule, crawl([page()], { sitemap: { discoveredUrls: [], urlsFound: 0, truncated: false, errors: [] } }));
    expect(f).toHaveLength(0);
  });
});

/* --------------------------- Internal links ------------------------ */
describe('internal link health', () => {
  it('working internal link → no broken finding', () => {
    const src = page({ requestedUrl: 'https://example.com/', finalUrl: 'https://example.com/', links: [link('https://example.com/ok')] });
    const dest = page({ requestedUrl: 'https://example.com/ok', finalUrl: 'https://example.com/ok' });
    const f = internalLinkHealthRule(ctx(crawl([src, dest])));
    expect(byRule(f, 'internal-link-broken')).toHaveLength(0);
  });
  it('404 destination', () => {
    const src = page({ links: [link('https://example.com/x')] });
    const dest = page({ requestedUrl: 'https://example.com/x', finalUrl: 'https://example.com/x', httpStatus: 404, crawlStatus: 'failed' });
    expect(byRule(internalLinkHealthRule(ctx(crawl([src, dest]))), 'internal-link-broken')).toHaveLength(1);
  });
  it('410 destination', () => {
    const src = page({ links: [link('https://example.com/x')] });
    const dest = page({ requestedUrl: 'https://example.com/x', finalUrl: 'https://example.com/x', httpStatus: 410, crawlStatus: 'failed' });
    expect(byRule(internalLinkHealthRule(ctx(crawl([src, dest]))), 'internal-link-broken')).toHaveLength(1);
  });
  it('500 destination', () => {
    const src = page({ links: [link('https://example.com/x')] });
    const dest = page({ requestedUrl: 'https://example.com/x', finalUrl: 'https://example.com/x', httpStatus: 500, crawlStatus: 'failed' });
    expect(byRule(internalLinkHealthRule(ctx(crawl([src, dest]))), 'internal-link-server-error')).toHaveLength(1);
  });
  it('single redirect destination', () => {
    const src = page({ links: [link('https://example.com/old')] });
    const dest = page({ requestedUrl: 'https://example.com/old', finalUrl: 'https://example.com/new', redirectChain: ['https://example.com/old', 'https://example.com/new'] });
    expect(byRule(internalLinkHealthRule(ctx(crawl([src, dest]))), 'internal-link-redirects')).toHaveLength(1);
  });
  it('redirect chain', () => {
    const src = page({ links: [link('https://example.com/a')] });
    const dest = page({ requestedUrl: 'https://example.com/a', finalUrl: 'https://example.com/c', redirectChain: ['https://example.com/a', 'https://example.com/b', 'https://example.com/c'] });
    expect(byRule(internalLinkHealthRule(ctx(crawl([src, dest]))), 'internal-link-redirect-chain')).toHaveLength(1);
  });
  it('redirect loop', () => {
    const src = page({ links: [link('https://example.com/loop')] });
    const dest = page({ requestedUrl: 'https://example.com/loop', finalUrl: 'https://example.com/loop', crawlStatus: 'failed', httpStatus: null, error: 'Redirect loop detected at https://example.com/loop.' });
    expect(byRule(internalLinkHealthRule(ctx(crawl([src, dest]))), 'internal-link-redirect-loop')).toHaveLength(1);
  });
  it('robots-blocked destination is not broken', () => {
    const src = page({ links: [link('https://example.com/x')] });
    const dest = page({ requestedUrl: 'https://example.com/x', finalUrl: 'https://example.com/x', crawlStatus: 'blocked', httpStatus: null });
    const f = internalLinkHealthRule(ctx(crawl([src, dest])));
    expect(byRule(f, 'internal-link-broken')).toHaveLength(0);
    expect(byRule(f, 'internal-link-robots-blocked')).toHaveLength(1);
  });
  it('unvisited destination is not broken', () => {
    const src = page({ links: [link('https://example.com/not-crawled')] });
    const f = internalLinkHealthRule(ctx(crawl([src])));
    expect(byRule(f, 'internal-link-broken')).toHaveLength(0);
    expect(byRule(f, 'internal-link-unverified')[0]!.measurementState.kind).toBe('notMeasured');
  });
  it('multiple sources → broken link cluster', () => {
    const s1 = page({ requestedUrl: 'https://example.com/1', finalUrl: 'https://example.com/1', links: [link('https://example.com/x')] });
    const s2 = page({ requestedUrl: 'https://example.com/2', finalUrl: 'https://example.com/2', links: [link('https://example.com/x')] });
    const dest = page({ requestedUrl: 'https://example.com/x', finalUrl: 'https://example.com/x', httpStatus: 404, crawlStatus: 'failed' });
    const f = internalLinkHealthRule(ctx(crawl([s1, s2, dest])));
    expect(byRule(f, 'broken-link-cluster')).toHaveLength(1);
  });
  it('incomplete link extraction is reported', () => {
    const src = page({ links: [link('https://example.com/a')], linksComplete: false });
    const dest = page({ requestedUrl: 'https://example.com/a', finalUrl: 'https://example.com/a' });
    const f = internalLinkHealthRule(ctx(crawl([src, dest])));
    expect(byRule(f, 'link-extraction-incomplete')).toHaveLength(1);
  });
});

/* ---------------------------- URL variants ------------------------- */
describe('URL variants and canonical clusters', () => {
  it('two URLs redirecting to one final URL', () => {
    const p1 = page({ requestedUrl: 'https://example.com/a', finalUrl: 'https://example.com/x' });
    const p2 = page({ requestedUrl: 'https://example.com/b', finalUrl: 'https://example.com/x' });
    expect(byRule(urlVariantRule(ctx(crawl([p1, p2]))), 'observed-url-equivalence')).toHaveLength(1);
  });
  it('multiple canonical declarations targeting one URL', () => {
    const p1 = page({ requestedUrl: 'https://example.com/1', finalUrl: 'https://example.com/1', documentSignals: signals({ canonical: [{ raw: '/t', resolved: 'https://example.com/t' }] }) });
    const p2 = page({ requestedUrl: 'https://example.com/2', finalUrl: 'https://example.com/2', documentSignals: signals({ canonical: [{ raw: '/t', resolved: 'https://example.com/t' }] }) });
    const f = byRule(urlVariantRule(ctx(crawl([p1, p2]))), 'canonical-cluster');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('estimated');
  });
  it('sitemap/canonical conflict', () => {
    const p = page({ requestedUrl: 'https://example.com/a', finalUrl: 'https://example.com/a', documentSignals: signals({ canonical: [{ raw: '/b', resolved: 'https://example.com/b' }] }) });
    const c = crawl([p], { sitemap: { discoveredUrls: ['https://example.com/a'], urlsFound: 1, truncated: false, errors: [] } });
    expect(byRule(urlVariantRule(ctx(c)), 'url-variant-sitemap-canonical')).toHaveLength(1);
  });
  it('query parameters preserved (not clustered)', () => {
    const p1 = page({ requestedUrl: 'https://example.com/p?x=1', finalUrl: 'https://example.com/p?x=1' });
    const p2 = page({ requestedUrl: 'https://example.com/p?x=2', finalUrl: 'https://example.com/p?x=2' });
    expect(byRule(urlVariantRule(ctx(crawl([p1, p2]))), 'observed-url-equivalence')).toHaveLength(0);
  });
  it('case-sensitive paths preserved (not clustered)', () => {
    const p1 = page({ requestedUrl: 'https://example.com/A', finalUrl: 'https://example.com/A' });
    const p2 = page({ requestedUrl: 'https://example.com/a', finalUrl: 'https://example.com/a' });
    expect(byRule(urlVariantRule(ctx(crawl([p1, p2]))), 'observed-url-equivalence')).toHaveLength(0);
  });
  it('regional variants handled safely (not clustered)', () => {
    const p1 = page({ requestedUrl: 'https://example.com/en/', finalUrl: 'https://example.com/en/' });
    const p2 = page({ requestedUrl: 'https://example.com/fr/', finalUrl: 'https://example.com/fr/' });
    expect(byRule(urlVariantRule(ctx(crawl([p1, p2]))), 'observed-url-equivalence')).toHaveLength(0);
  });
  it('similar titles are NOT treated as duplicate content', () => {
    const p1 = page({ requestedUrl: 'https://example.com/1', finalUrl: 'https://example.com/1', documentSignals: signals({ title: 'Same' }) });
    const p2 = page({ requestedUrl: 'https://example.com/2', finalUrl: 'https://example.com/2', documentSignals: signals({ title: 'Same' }) });
    expect(urlVariantRule(ctx(crawl([p1, p2])))).toHaveLength(0);
  });
  it('deterministic cluster identifiers', () => {
    const build = () => {
      const p1 = page({ requestedUrl: 'https://example.com/a', finalUrl: 'https://example.com/x' });
      const p2 = page({ requestedUrl: 'https://example.com/b', finalUrl: 'https://example.com/x' });
      return urlVariantRule(ctx(crawl([p1, p2]))).map((f) => f.id);
    };
    expect(build()).toEqual(build());
  });
});
