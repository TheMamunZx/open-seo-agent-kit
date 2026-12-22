/**
 * Indexability directive accuracy tests (Phase 3A.1).
 */
import { describe, it, expect } from 'vitest';
import type { CrawlPageResult } from '@open-seo-agent-kit/crawler';
import { indexabilityRule } from '../../src/technical/rules/indexability.js';
import { page, signals, crawl, ctx, run, byRule } from './helpers.js';

const evaluate = (p: CrawlPageResult) => run(indexabilityRule, p, ctx(crawl([p])));

describe('indexability — effective combination', () => {
  it('generic noindex + Googlebot index → still noindex', () => {
    const f = evaluate(
      page({ documentSignals: signals({ metaRobots: ['noindex'], metaGooglebot: ['index'] }) })
    );
    expect(byRule(f, 'meta-noindex')).toHaveLength(1);
    expect(byRule(f, 'googlebot-noindex')).toHaveLength(0);
  });

  it('generic nofollow + Googlebot noindex → both reported', () => {
    const f = evaluate(
      page({ documentSignals: signals({ metaRobots: ['nofollow'], metaGooglebot: ['noindex'] }) })
    );
    expect(byRule(f, 'meta-nofollow')).toHaveLength(1);
    expect(byRule(f, 'googlebot-noindex')).toHaveLength(1);
  });

  it('generic index + Googlebot noindex → noindex (index does not override)', () => {
    const f = evaluate(
      page({ documentSignals: signals({ metaRobots: ['index'], metaGooglebot: ['noindex'] }) })
    );
    expect(byRule(f, 'googlebot-noindex')).toHaveLength(1);
  });

  it('none is equivalent to noindex + nofollow', () => {
    const f = evaluate(page({ documentSignals: signals({ metaRobots: ['none'] }) }));
    expect(byRule(f, 'meta-noindex')).toHaveLength(1);
    expect(byRule(f, 'meta-nofollow')).toHaveLength(1);
  });

  it('all does not override a restrictive directive', () => {
    const f = evaluate(
      page({ documentSignals: signals({ metaRobots: ['noindex'], metaGooglebot: ['all'] }) })
    );
    expect(byRule(f, 'meta-noindex')).toHaveLength(1);
  });
});

describe('indexability — X-Robots-Tag parsing', () => {
  it('multiple X-Robots-Tag headers (joined) are combined', () => {
    // Node joins multiple headers with ", ".
    const f = evaluate(page({ headers: { 'x-robots-tag': 'noindex, googlebot: noindex' } }));
    expect(byRule(f, 'meta-noindex')).toHaveLength(1);
    expect(byRule(f, 'googlebot-noindex')).toHaveLength(1);
  });

  it('comma-separated directives are each applied', () => {
    const f = evaluate(page({ headers: { 'x-robots-tag': 'noindex, nofollow' } }));
    expect(byRule(f, 'meta-noindex')).toHaveLength(1);
    expect(byRule(f, 'meta-nofollow')).toHaveLength(1);
  });

  it('Googlebot-prefixed X-Robots-Tag is scoped to Googlebot', () => {
    const f = evaluate(page({ headers: { 'x-robots-tag': 'googlebot: noindex' } }));
    expect(byRule(f, 'googlebot-noindex')).toHaveLength(1);
    expect(byRule(f, 'meta-noindex')).toHaveLength(0);
  });

  it('directive parsing is case-insensitive', () => {
    const f = evaluate(page({ headers: { 'x-robots-tag': 'GoogleBot:  NOINDEX ' } }));
    expect(byRule(f, 'googlebot-noindex')).toHaveLength(1);
  });

  it('whitespace variations are tolerated', () => {
    const f = evaluate(page({ headers: { 'x-robots-tag': '  googlebot :   noindex , nofollow ' } }));
    expect(byRule(f, 'googlebot-noindex')).toHaveLength(1);
    expect(byRule(f, 'meta-nofollow')).toHaveLength(1);
  });

  it('evidence preserves source, user-agent and effective directive', () => {
    const f = byRule(evaluate(page({ headers: { 'x-robots-tag': 'googlebot: noindex' } })), 'googlebot-noindex')[0]!;
    expect(f.measurementState.kind).toBe('measured');
    const evidence = f.evidence!;
    expect(evidence.content).toContain('X-Robots-Tag');
    expect(evidence.content).toContain('googlebot');
    expect(evidence.content).toContain('noindex');
  });
});

describe('indexability — robots accessibility distinction', () => {
  it('robots-blocked page → notMeasured (not noindex, not indexable)', () => {
    const f = evaluate(page({ crawlStatus: 'blocked', httpStatus: null, documentSignals: undefined }));
    expect(byRule(f, 'meta-noindex')).toHaveLength(0);
    expect(byRule(f, 'googlebot-noindex')).toHaveLength(0);
    const unavailable = byRule(f, 'indexability-unavailable');
    expect(unavailable).toHaveLength(1);
    expect(unavailable[0]!.measurementState.kind).toBe('notMeasured');
    expect(unavailable[0]!.description).not.toMatch(/cannot be indexed/i);
  });
});

describe('indexability — Googlebot-news isolation', () => {
  it('googlebot-news directives are not treated as Googlebot web search', () => {
    const f = evaluate(page({ headers: { 'x-robots-tag': 'googlebot-news: noindex' } }));
    expect(byRule(f, 'googlebot-noindex')).toHaveLength(0);
    expect(byRule(f, 'meta-noindex')).toHaveLength(0);
    // Surfaced as informational only.
    expect(byRule(f, 'other-bot-directive')).toHaveLength(1);
  });
});
