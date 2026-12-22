/**
 * On-page rules (content structure, headings, images, links) + integration.
 */
import { describe, it, expect } from 'vitest';
import type { ContentSignals, CrawlResult, PageLink } from '@open-seo-agent-kit/crawler';
import type { AuditContext, AuditTarget } from '@open-seo-agent-kit/core';
import {
  contentStructureRule,
  headingQualityRule,
  imageAltRule,
  linkTextRule,
} from '../../src/onpage/index.js';
import { TechnicalSeoAuditModule, type CrawlProvider } from '../../src/technical/technical-audit.js';
import { page, signals, crawl, ctx, byRule } from '../technical/helpers.js';

const cs = (o: Partial<ContentSignals> = {}): ContentSignals => ({
  contentRegion: 'main',
  regionSelectionMethod: 'main',
  regionCount: 1,
  wordCount: 120,
  paragraphCount: 3,
  listCount: 1,
  listItemCount: 2,
  tableCount: 0,
  headings: [{ level: 1, text: 'Title' }],
  images: [],
  extractionComplete: true,
  retrievedAt: new Date('2026-01-01T00:00:00Z'),
  ...o,
});

const link = (o: Partial<PageLink> = {}): PageLink => ({
  targetUrl: 'https://example.com/x',
  href: '/x',
  element: 'a',
  rel: [],
  internal: true,
  anchorText: 'descriptive text',
  ...o,
});

/* ------------------------- content structure ------------------------- */
describe('content structure', () => {
  it('reports semantic region', () => {
    const f = contentStructureRule(ctx(crawl([page({ contentSignals: cs() })])));
    expect(byRule(f, 'content-region-semantic')).toHaveLength(1);
  });
  it('does not claim body fallback is confirmed main content', () => {
    const f = byRule(contentStructureRule(ctx(crawl([page({ contentSignals: cs({ regionSelectionMethod: 'body-fallback', contentRegion: 'body', regionCount: 0 }) })]))), 'content-region-body-fallback');
    expect(f).toHaveLength(1);
    expect(f[0]!.description).toContain('NOT confirmed');
  });
  it('reports multiple regions', () => {
    const f = byRule(contentStructureRule(ctx(crawl([page({ contentSignals: cs({ regionCount: 3 }) })]))), 'content-region-ambiguous');
    expect(f).toHaveLength(1);
  });
  it('word count is informational', () => {
    const f = byRule(contentStructureRule(ctx(crawl([page({ contentSignals: cs({ wordCount: 5 }) })]))), 'content-word-count');
    expect(f[0]!.severity).toBe('info');
  });
  it('incomplete extraction → notMeasured', () => {
    const f = byRule(contentStructureRule(ctx(crawl([page({ contentSignals: cs({ extractionComplete: false }) })]))), 'content-extraction-incomplete');
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
  });
});

/* ----------------------------- headings ----------------------------- */
describe('heading quality', () => {
  const evalH = (headings: Array<{ level: number; text: string }>) =>
    headingQualityRule(ctx(crawl([page({ contentSignals: cs({ headings }) })])));

  it('empty heading', () => {
    expect(byRule(evalH([{ level: 1, text: '' }]), 'heading-empty')).toHaveLength(1);
  });
  it('level jump is informational', () => {
    const f = byRule(evalH([{ level: 1, text: 'a' }, { level: 4, text: 'b' }]), 'heading-level-jump');
    expect(f[0]!.severity).toBe('info');
  });
  it('multiple H1 is not an SEO violation', () => {
    const f = byRule(evalH([{ level: 1, text: 'a' }, { level: 1, text: 'b' }]), 'heading-multiple-h1');
    expect(f[0]!.severity).toBe('info');
  });
});

/* ------------------------------ images ------------------------------ */
describe('image alt', () => {
  const evalI = (images: ContentSignals['images']) =>
    imageAltRule(ctx(crawl([page({ contentSignals: cs({ images }) })])));

  it('missing alt', () => {
    expect(byRule(evalI([{ src: 'a.png', altPresent: false, alt: '', width: null, height: null, loading: null, decoding: null }]), 'image-missing-alt')).toHaveLength(1);
  });
  it('empty alt is decorative (info), not missing', () => {
    const f = evalI([{ src: 'a.png', altPresent: true, alt: '', width: null, height: null, loading: 'lazy', decoding: null }]);
    expect(byRule(f, 'image-missing-alt')).toHaveLength(0);
    expect(byRule(f, 'image-empty-alt')[0]!.severity).toBe('info');
  });
  it('non-empty alt → no missing finding', () => {
    expect(byRule(evalI([{ src: 'a.png', altPresent: true, alt: 'A cat', width: '100', height: '50', loading: null, decoding: null }]), 'image-missing-alt')).toHaveLength(0);
  });
});

/* ------------------------------- links ------------------------------ */
describe('link text', () => {
  const evalL = (links: PageLink[], linksComplete = true) =>
    linkTextRule(ctx(crawl([page({ links, linksComplete })])));

  it('descriptive anchor → no finding', () => {
    const f = evalL([link({ anchorText: 'Pricing plans' })]);
    expect(byRule(f, 'link-empty-text')).toHaveLength(0);
    expect(byRule(f, 'link-generic-text')).toHaveLength(0);
  });
  it('empty anchor → empty-text', () => {
    expect(byRule(evalL([link({ anchorText: '' })]), 'link-empty-text')).toHaveLength(1);
  });
  it('aria-label provides accessible name', () => {
    expect(byRule(evalL([link({ anchorText: '', ariaLabel: 'Search' })]), 'link-empty-text')).toHaveLength(0);
  });
  it('image-derived accessible name', () => {
    expect(byRule(evalL([link({ anchorText: '', imageAlt: 'Home' })]), 'link-empty-text')).toHaveLength(0);
  });
  it('generic text', () => {
    expect(byRule(evalL([link({ anchorText: 'click here' })]), 'link-generic-text')).toHaveLength(1);
  });
  it('repeated generic links are aggregated', () => {
    const f = byRule(evalL([link({ anchorText: 'read more' }), link({ anchorText: 'read more', targetUrl: 'https://example.com/y' })]), 'link-generic-text');
    expect(f).toHaveLength(1);
    expect(f[0]!.title).toContain('2');
  });
  it('extraction truncation reported', () => {
    expect(byRule(evalL([link()], false), 'link-text-incomplete')).toHaveLength(1);
  });
  it('does not flag nofollow links as problems', () => {
    const f = evalL([link({ rel: ['nofollow'], anchorText: 'Good text' })]);
    expect(f).toHaveLength(0);
  });
});

/* --------------------------- false positives ------------------------ */
describe('false positives', () => {
  it('short but legitimate content is not a quality verdict', () => {
    const f = contentStructureRule(ctx(crawl([page({ contentSignals: cs({ wordCount: 15 }) })])));
    expect(f.every((x) => x.severity === 'info')).toBe(true);
  });
  it('no keyword-density or originality rules exist', () => {
    const f = [
      ...contentStructureRule(ctx(crawl([page({ contentSignals: cs() })]))),
      ...headingQualityRule(ctx(crawl([page({ contentSignals: cs() })]))),
    ];
    expect(f.some((x) => /keyword|density|original|plagiar/i.test(x.rule))).toBe(false);
  });
});

/* ------------------------------ integration ------------------------- */
class CountingCrawler implements CrawlProvider {
  calls = 0;
  constructor(private readonly result: CrawlResult) {}
  async crawl(): Promise<CrawlResult> {
    this.calls += 1;
    return this.result;
  }
}

const target: AuditTarget = { url: 'https://example.com/', domain: 'example.com' };
const context = (signal: AbortSignal = new AbortController().signal): AuditContext => ({ target, signal, startedAt: new Date() });

describe('integration', () => {
  it('runs one crawl and aggregates technical + on-page findings without duplicates', async () => {
    const fake = new CountingCrawler(
      crawl([page({ requestedUrl: 'https://example.com/', finalUrl: 'https://example.com/', documentSignals: signals({ title: null }), contentSignals: cs({ headings: [{ level: 1, text: '' }] }) })])
    );
    const mod = new TechnicalSeoAuditModule(fake);
    const result = await mod.execute(target, context());

    expect(fake.calls).toBe(1);
    const rules = result.findings.map((f) => f.rule);
    expect(rules).toContain('missing-title'); // existing technical rule preserved
    expect(rules.some((r) => r.startsWith('content-'))).toBe(true); // on-page aggregated
    const ids = result.findings.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length); // no duplicates
  });

  it('preserves completed findings on cancellation', async () => {
    const controller = new AbortController();
    controller.abort();
    const fake = new CountingCrawler(crawl([page({ contentSignals: cs() })], { status: 'cancelled' }));
    const mod = new TechnicalSeoAuditModule(fake);
    const result = await mod.execute(target, context(controller.signal));
    expect(result.status).toBe('cancelled');
    expect(result.findings.length).toBeGreaterThan(0);
  });

  it('is deterministic', async () => {
    const build = () => new TechnicalSeoAuditModule(new CountingCrawler(crawl([page({ contentSignals: cs() })])));
    const r1 = await build().execute(target, context());
    const r2 = await build().execute(target, context());
    expect(r1.findings.map((f) => f.id)).toEqual(r2.findings.map((f) => f.id));
  });
});
