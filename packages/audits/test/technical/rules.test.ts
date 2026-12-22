/**
 * Technical rule tests: availability, indexability, canonical, metadata,
 * headings, redirects, HTTPS, plus false-positive regressions.
 */
import { describe, it, expect } from 'vitest';
import type { CrawlPageResult } from '@open-seo-agent-kit/crawler';
import { availabilityRule } from '../../src/technical/rules/availability.js';
import { indexabilityRule } from '../../src/technical/rules/indexability.js';
import { canonicalRule } from '../../src/technical/rules/canonical.js';
import { metadataRule } from '../../src/technical/rules/metadata.js';
import { headingsRule } from '../../src/technical/rules/headings.js';
import { redirectsRule } from '../../src/technical/rules/redirects.js';
import { httpsRule } from '../../src/technical/rules/https.js';
import { page, signals, crawl, ctx, run, byRule } from './helpers.js';

/* ------------------------------ Availability ------------------------------ */
describe('availability', () => {
  const evaluate = (p: CrawlPageResult) => run(availabilityRule, p, ctx(crawl([p])));

  it('200 page → no findings', () => {
    expect(evaluate(page())).toHaveLength(0);
  });
  it('404 → broken-internal-page', () => {
    expect(byRule(evaluate(page({ httpStatus: 404, crawlStatus: 'failed' })), 'broken-internal-page')).toHaveLength(1);
  });
  it('410 → broken-internal-page', () => {
    expect(byRule(evaluate(page({ httpStatus: 410, crawlStatus: 'failed' })), 'broken-internal-page')).toHaveLength(1);
  });
  it('500 → server-error (high)', () => {
    const f = byRule(evaluate(page({ httpStatus: 500, crawlStatus: 'failed' })), 'server-error');
    expect(f[0]!.severity).toBe('high');
  });
  it('403 → auth-restricted-page', () => {
    expect(byRule(evaluate(page({ httpStatus: 403, crawlStatus: 'failed' })), 'auth-restricted-page')).toHaveLength(1);
  });
  it('network failure (no status) → unfetchable-page', () => {
    expect(byRule(evaluate(page({ httpStatus: null, crawlStatus: 'failed', error: 'ECONNREFUSED' })), 'unfetchable-page')).toHaveLength(1);
  });
  it('robots-blocked is NOT a broken page', () => {
    const f = evaluate(page({ crawlStatus: 'blocked', httpStatus: null }));
    expect(byRule(f, 'broken-internal-page')).toHaveLength(0);
    expect(byRule(f, 'robots-blocked')[0]!.severity).toBe('info');
  });
  it('skipped URL is not broken', () => {
    expect(evaluate(page({ crawlStatus: 'skipped', httpStatus: 200 }))).toHaveLength(0);
  });
});

/* ------------------------------ Indexability ------------------------------ */
describe('indexability', () => {
  const evaluate = (p: CrawlPageResult) => run(indexabilityRule, p, ctx(crawl([p])));

  it('meta noindex → high', () => {
    const f = byRule(evaluate(page({ documentSignals: signals({ metaRobots: ['noindex'] }) })), 'meta-noindex');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('high');
    expect(f[0]!.measurementState.kind).toBe('measured');
  });
  it('meta nofollow', () => {
    expect(byRule(evaluate(page({ documentSignals: signals({ metaRobots: ['nofollow'] }) })), 'meta-nofollow')).toHaveLength(1);
  });
  it('none directive → noindex + nofollow', () => {
    const f = evaluate(page({ documentSignals: signals({ metaRobots: ['none'] }) }));
    expect(byRule(f, 'meta-noindex')).toHaveLength(1);
    expect(byRule(f, 'meta-nofollow')).toHaveLength(1);
  });
  it('googlebot-specific noindex → separate finding', () => {
    const f = evaluate(page({ documentSignals: signals({ metaGooglebot: ['noindex'] }) }));
    expect(byRule(f, 'googlebot-noindex')).toHaveLength(1);
  });
  it('X-Robots-Tag noindex', () => {
    const f = evaluate(page({ headers: { 'x-robots-tag': 'noindex' } }));
    expect(byRule(f, 'meta-noindex')).toHaveLength(1);
  });
  it('X-Robots-Tag googlebot noindex', () => {
    const f = evaluate(page({ headers: { 'x-robots-tag': 'googlebot: noindex' } }));
    expect(byRule(f, 'googlebot-noindex')).toHaveLength(1);
  });
  it('conflicting directives', () => {
    const f = evaluate(
      page({ documentSignals: signals({ metaRobots: ['noindex'], metaGooglebot: ['index'] }) })
    );
    expect(byRule(f, 'conflicting-indexation-directives')).toHaveLength(1);
  });
  it('robots.txt Disallow is NOT reported as noindex', () => {
    const f = evaluate(page({ crawlStatus: 'blocked', httpStatus: null }));
    expect(byRule(f, 'meta-noindex')).toHaveLength(0);
    expect(byRule(f, 'googlebot-noindex')).toHaveLength(0);
  });
  it('missing information → notMeasured', () => {
    const f = evaluate(page({ documentSignals: undefined, contentType: 'application/pdf' }));
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
  });
});

/* -------------------------------- Canonical ------------------------------- */
describe('canonical', () => {
  const evalWith = (p: CrawlPageResult, pages: CrawlPageResult[] = [p]) =>
    run(canonicalRule, p, ctx(crawl(pages)));

  it('valid canonical → no error', () => {
    const p = page({ documentSignals: signals({ canonical: [{ raw: '/self', resolved: 'https://example.com/self' }] }) });
    const f = evalWith(p);
    expect(byRule(f, 'invalid-canonical')).toHaveLength(0);
    expect(byRule(f, 'conflicting-canonical')).toHaveLength(0);
  });
  it('no canonical → no automatic error', () => {
    expect(evalWith(page({ documentSignals: signals({ canonical: [] }) }))).toHaveLength(0);
  });
  it('multiple canonical (same target)', () => {
    const p = page({ documentSignals: signals({ canonical: [
      { raw: '/a', resolved: 'https://example.com/a' },
      { raw: '/a', resolved: 'https://example.com/a' },
    ] }) });
    expect(byRule(evalWith(p), 'multiple-canonical')).toHaveLength(1);
  });
  it('conflicting canonical declarations', () => {
    const p = page({ documentSignals: signals({ canonical: [
      { raw: '/a', resolved: 'https://example.com/a' },
      { raw: '/b', resolved: 'https://example.com/b' },
    ] }) });
    expect(byRule(evalWith(p), 'conflicting-canonical')).toHaveLength(1);
  });
  it('invalid canonical URL', () => {
    const p = page({ documentSignals: signals({ canonical: [{ raw: 'javascript:void(0)', resolved: null }] }) });
    expect(byRule(evalWith(p), 'invalid-canonical')).toHaveLength(1);
  });
  it('canonical target returns 404', () => {
    const p = page({ requestedUrl: 'https://example.com/a', finalUrl: 'https://example.com/a', documentSignals: signals({ canonical: [{ raw: '/missing', resolved: 'https://example.com/missing' }] }) });
    const target = page({ requestedUrl: 'https://example.com/missing', finalUrl: 'https://example.com/missing', httpStatus: 404, crawlStatus: 'failed' });
    expect(byRule(evalWith(p, [p, target]), 'canonical-target-error')).toHaveLength(1);
  });
  it('canonical target is noindex', () => {
    const p = page({ requestedUrl: 'https://example.com/a', finalUrl: 'https://example.com/a', documentSignals: signals({ canonical: [{ raw: '/ni', resolved: 'https://example.com/ni' }] }) });
    const target = page({ requestedUrl: 'https://example.com/ni', finalUrl: 'https://example.com/ni', documentSignals: signals({ metaRobots: ['noindex'] }) });
    expect(byRule(evalWith(p, [p, target]), 'canonical-target-noindex')).toHaveLength(1);
  });
  it('cross-origin canonical is informational, NOT invalid', () => {
    const p = page({ documentSignals: signals({ canonical: [{ raw: 'https://other.com/x', resolved: 'https://other.com/x' }] }) });
    const f = evalWith(p);
    expect(byRule(f, 'cross-origin-canonical')).toHaveLength(1);
    expect(byRule(f, 'invalid-canonical')).toHaveLength(0);
    expect(byRule(f, 'cross-origin-canonical')[0]!.severity).toBe('info');
  });
});

/* -------------------------------- Metadata -------------------------------- */
describe('metadata', () => {
  const evalWith = (p: CrawlPageResult, pages: CrawlPageResult[] = [p]) =>
    run(metadataRule, p, ctx(crawl(pages)));

  it('missing title → medium', () => {
    const f = byRule(evalWith(page({ documentSignals: signals({ title: null }) })), 'missing-title');
    expect(f[0]!.severity).toBe('medium');
  });
  it('empty title', () => {
    expect(byRule(evalWith(page({ documentSignals: signals({ title: '' }) })), 'empty-title')).toHaveLength(1);
  });
  it('duplicate title', () => {
    const p1 = page({ requestedUrl: 'https://example.com/1', finalUrl: 'https://example.com/1', documentSignals: signals({ title: 'Same' }) });
    const p2 = page({ requestedUrl: 'https://example.com/2', finalUrl: 'https://example.com/2', documentSignals: signals({ title: 'Same' }) });
    expect(byRule(evalWith(p1, [p1, p2]), 'duplicate-title')).toHaveLength(1);
  });
  it('missing description → low (not ranking penalty)', () => {
    const f = byRule(evalWith(page({ documentSignals: signals({ metaDescription: null }) })), 'missing-description');
    expect(f[0]!.severity).toBe('low');
  });
  it('duplicate description', () => {
    const p1 = page({ requestedUrl: 'https://example.com/1', finalUrl: 'https://example.com/1', documentSignals: signals({ metaDescription: 'Same' }) });
    const p2 = page({ requestedUrl: 'https://example.com/2', finalUrl: 'https://example.com/2', documentSignals: signals({ metaDescription: 'Same' }) });
    expect(byRule(evalWith(p1, [p1, p2]), 'duplicate-description')).toHaveLength(1);
  });
  it('long title is informational, not a hard-limit error', () => {
    const long = 'x'.repeat(120);
    const f = evalWith(page({ documentSignals: signals({ title: long }) }));
    expect(f.every((x) => x.severity === 'info')).toBe(true);
    expect(byRule(f, 'title-length-appearance')).toHaveLength(1);
  });
});

/* -------------------------------- Headings -------------------------------- */
describe('headings', () => {
  const evaluate = (p: CrawlPageResult) => run(headingsRule, p, ctx(crawl([p])));

  it('missing H1 → low', () => {
    const f = byRule(evaluate(page({ documentSignals: signals({ h1Count: 0, h1Texts: [] }) })), 'missing-h1');
    expect(f[0]!.severity).toBe('low');
  });
  it('multiple H1 → informational, not a violation', () => {
    const f = byRule(evaluate(page({ documentSignals: signals({ h1Count: 3, h1Texts: ['a', 'b', 'c'] }) })), 'multiple-h1');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });
});

/* -------------------------------- Redirects ------------------------------- */
describe('redirects', () => {
  const evaluate = (p: CrawlPageResult) => run(redirectsRule, p, ctx(crawl([p])));

  it('single redirect → info', () => {
    const f = byRule(evaluate(page({ requestedUrl: 'https://example.com/old', finalUrl: 'https://example.com/new', redirectChain: ['https://example.com/old', 'https://example.com/new'] })), 'single-redirect');
    expect(f[0]!.severity).toBe('info');
  });
  it('multiple hops → redirect-chain (medium)', () => {
    const f = byRule(evaluate(page({ requestedUrl: 'https://example.com/a', finalUrl: 'https://example.com/c', redirectChain: ['https://example.com/a', 'https://example.com/b', 'https://example.com/c'] })), 'redirect-chain');
    expect(f[0]!.severity).toBe('medium');
  });
  it('permanent vs temporary is documented as not captured', () => {
    const f = byRule(evaluate(page({ requestedUrl: 'https://example.com/old', finalUrl: 'https://example.com/new', redirectChain: ['https://example.com/old', 'https://example.com/new'] })), 'single-redirect');
    expect(f[0]!.description).toMatch(/Permanent vs temporary/i);
  });
  it('internal link pointing to a redirecting URL', () => {
    const f = byRule(evaluate(page({ requestedUrl: 'https://example.com/old', finalUrl: 'https://example.com/new', discoverySource: 'link', redirectChain: ['https://example.com/old', 'https://example.com/new'] })), 'internal-link-redirects');
    expect(f).toHaveLength(1);
  });
  it('redirect loop detected', () => {
    const f = byRule(evaluate(page({ crawlStatus: 'failed', httpStatus: null, error: 'Redirect loop detected at https://example.com/a.' })), 'redirect-loop');
    expect(f).toHaveLength(1);
  });
});

/* ---------------------------------- HTTPS --------------------------------- */
describe('https', () => {
  const evalWith = (p: CrawlPageResult, pages: CrawlPageResult[] = [p]) =>
    run(httpsRule, p, ctx(crawl(pages)));

  it('HTTPS page → no finding', () => {
    expect(evalWith(page({ requestedUrl: 'https://example.com/', finalUrl: 'https://example.com/' }))).toHaveLength(0);
  });
  it('HTTP page → served-over-http', () => {
    expect(byRule(evalWith(page({ requestedUrl: 'http://example.com/', finalUrl: 'http://example.com/' })), 'served-over-http')).toHaveLength(1);
  });
  it('HTTP→HTTPS redirect (final HTTPS) → no problem', () => {
    const p = page({ requestedUrl: 'http://example.com/', finalUrl: 'https://example.com/' });
    expect(byRule(evalWith(p), 'served-over-http')).toHaveLength(0);
  });
  it('mixed HTTP/HTTPS internal URLs → low', () => {
    const p = page({ requestedUrl: 'https://example.com/', finalUrl: 'https://example.com/' });
    const c = crawl([p], { internalUrls: ['http://example.com/a', 'https://example.com/b'] });
    const f = run(httpsRule, p, ctx(c));
    expect(byRule(f, 'mixed-http-https')).toHaveLength(1);
  });
});
