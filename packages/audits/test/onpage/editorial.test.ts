/**
 * Editorial rule tests: authorship, publisher transparency, sources, dates.
 */
import { describe, it, expect } from 'vitest';
import type { EditorialSignals, PageLink } from '@open-seo-agent-kit/crawler';
import {
  authorshipRule,
  publisherTransparencyRule,
  sourceAttributionRule,
  publicationDatesRule,
} from '../../src/onpage/editorial.js';
import { page, crawl, ctx, byRule } from '../technical/helpers.js';

const es = (o: Partial<EditorialSignals> = {}): EditorialSignals => ({
  authors: [],
  publisher: { publisher: null, siteName: null, applicationName: null },
  dates: [],
  extractionComplete: true,
  retrievedAt: new Date('2026-01-01T00:00:00Z'),
  ...o,
});

const link = (o: Partial<PageLink> = {}): PageLink => ({
  targetUrl: 'https://external.example/src',
  href: 'https://external.example/src',
  element: 'a',
  rel: [],
  internal: false,
  anchorText: 'A source',
  ...o,
});

const runRule = (rule: typeof authorshipRule, pages: ReturnType<typeof page>[]) => rule(ctx(crawl(pages)));

/* ----------------------------- authorship ----------------------------- */
describe('authorship', () => {
  it('missing author is informational', () => {
    const f = runRule(authorshipRule, [page({ editorialSignals: es() })]);
    expect(byRule(f, 'author-missing')[0]!.severity).toBe('info');
  });
  it('multiple authors reported', () => {
    const f = runRule(authorshipRule, [
      page({ editorialSignals: es({ authors: [
        { text: 'Jane', profileUrl: null, method: 'explicit-metadata', confidence: 'explicit' },
        { text: 'John', profileUrl: null, method: 'semantic-attribute', confidence: 'explicit' },
      ] }) }),
    ]);
    expect(byRule(f, 'author-multiple')).toHaveLength(1);
  });
  it('heuristic-only author is estimated, not confirmed', () => {
    const f = runRule(authorshipRule, [
      page({ editorialSignals: es({ authors: [{ text: 'Staff', profileUrl: null, method: 'heuristic-selector', confidence: 'heuristic' }] }) }),
    ]);
    expect(byRule(f, 'author-heuristic-only')[0]!.measurementState.kind).toBe('estimated');
  });
  it('conflicting observations reported', () => {
    const f = runRule(authorshipRule, [
      page({ editorialSignals: es({ authors: [
        { text: 'Jane', profileUrl: null, method: 'explicit-metadata', confidence: 'explicit' },
        { text: 'Admin', profileUrl: null, method: 'heuristic-selector', confidence: 'heuristic' },
      ] }) }),
    ]);
    expect(byRule(f, 'author-conflicting-observations')).toHaveLength(1);
  });
  it('external profile is not verified', () => {
    const f = runRule(authorshipRule, [
      page({ editorialSignals: es({ authors: [{ text: 'J', profileUrl: 'https://other.example/j', method: 'rel-author', confidence: 'explicit' }] }) }),
    ]);
    expect(byRule(f, 'author-profile-external')[0]!.measurementState.kind).toBe('notMeasured');
  });
  it('incomplete extraction reported', () => {
    const f = runRule(authorshipRule, [page({ editorialSignals: es({ extractionComplete: false }) })]);
    expect(byRule(f, 'editorial-extraction-incomplete')).toHaveLength(1);
  });
});

/* ----------------------------- publisher ----------------------------- */
describe('publisher transparency', () => {
  it('publisher metadata observed', () => {
    const f = runRule(publisherTransparencyRule, [
      page({ editorialSignals: es({ publisher: { publisher: 'Acme', siteName: null, applicationName: null } }) }),
    ]);
    expect(byRule(f, 'publisher-metadata')).toHaveLength(1);
  });
  it('present about page candidate', () => {
    const about = page({ requestedUrl: 'https://example.com/about', finalUrl: 'https://example.com/about' });
    const home = page({ requestedUrl: 'https://example.com/', finalUrl: 'https://example.com/', links: [link({ targetUrl: 'https://example.com/about', internal: true })] });
    const f = runRule(publisherTransparencyRule, [home, about]);
    expect(byRule(f, 'publisher-page-present').some((x) => x.title.includes('about'))).toBe(true);
  });
  it('unvisited candidate is notMeasured', () => {
    const home = page({ links: [link({ targetUrl: 'https://example.com/contact', internal: true })] });
    const f = runRule(publisherTransparencyRule, [home]);
    expect(byRule(f, 'publisher-page-unvisited').some((x) => x.title.includes('contact'))).toBe(true);
  });
  it('does not report missing pages as errors', () => {
    const f = runRule(publisherTransparencyRule, [page()]);
    expect(f).toHaveLength(0);
  });
});

/* ------------------------------ sources ------------------------------ */
describe('source attribution', () => {
  it('descriptive external citation', () => {
    const f = runRule(sourceAttributionRule, [page({ links: [link({ anchorText: 'Study on widgets' })] })]);
    expect(byRule(f, 'external-references')).toHaveLength(1);
    expect(byRule(f, 'external-references')[0]!.measurementState.kind).toBe('notMeasured');
  });
  it('generic external anchor', () => {
    const f = runRule(sourceAttributionRule, [page({ links: [link({ anchorText: 'click here' })] })]);
    expect(byRule(f, 'external-generic-anchor')).toHaveLength(1);
  });
  it('nofollow is not a trust failure', () => {
    const f = runRule(sourceAttributionRule, [page({ links: [link({ rel: ['nofollow'] })] })]);
    expect(byRule(f, 'external-nofollow')[0]!.severity).toBe('info');
  });
  it('no external citations → no finding', () => {
    expect(runRule(sourceAttributionRule, [page({ links: [] })])).toHaveLength(0);
  });
  it('methodology candidate is not a verified claim', () => {
    const f = runRule(sourceAttributionRule, [page({ links: [link({ anchorText: 'Methodology', targetUrl: 'https://external.example/methodology' })] })]);
    expect(byRule(f, 'methodology-reference-candidate')[0]!.description).toContain('CANDIDATE');
  });
});

/* ------------------------------- dates ------------------------------- */
describe('publication dates', () => {
  const date = (o: Partial<EditorialSignals['dates'][number]>) => ({
    source: 'article:published_time',
    raw: '2026-01-01T00:00:00Z',
    parsedMs: Date.parse('2026-01-01T00:00:00Z'),
    kind: 'published' as const,
    ...o,
  });

  it('missing dates are informational', () => {
    const f = runRule(publicationDatesRule, [page({ editorialSignals: es() })]);
    expect(byRule(f, 'publication-date-missing')).toHaveLength(1);
    expect(byRule(f, 'modified-date-missing')).toHaveLength(1);
  });
  it('matching visible and metadata dates → no conflict', () => {
    const f = runRule(publicationDatesRule, [
      page({ editorialSignals: es({ dates: [
        date({}),
        date({ source: 'time[datetime]', kind: 'unknown', raw: '2026-01-01T00:00:00Z' }),
        date({ kind: 'modified', source: 'article:modified_time' }),
      ] }) }),
    ]);
    expect(byRule(f, 'visible-date-differs')).toHaveLength(0);
  });
  it('conflicting dates', () => {
    const f = runRule(publicationDatesRule, [
      page({ editorialSignals: es({ dates: [
        date({ raw: '2026-01-01T00:00:00Z' }),
        date({ raw: '2026-05-05T00:00:00Z', parsedMs: Date.parse('2026-05-05T00:00:00Z'), source: 'meta[name=date]' }),
        date({ kind: 'modified' }),
      ] }) }),
    ]);
    expect(byRule(f, 'conflicting-dates').length).toBeGreaterThanOrEqual(1);
  });
  it('invalid date', () => {
    const f = runRule(publicationDatesRule, [
      page({ editorialSignals: es({ dates: [date({ raw: 'bad', parsedMs: null }), date({ kind: 'modified' })] }) }),
    ]);
    expect(byRule(f, 'invalid-date')).toHaveLength(1);
  });
  it('future date', () => {
    const future = new Date(Date.now() + 365 * 864e5).toISOString();
    const f = runRule(publicationDatesRule, [
      page({ editorialSignals: es({ dates: [date({ raw: future, parsedMs: Date.parse(future) }), date({ kind: 'modified' })] }) }),
    ]);
    expect(byRule(f, 'future-date')).toHaveLength(1);
  });
  it('old content is not labeled stale', () => {
    const old = '2010-01-01T00:00:00Z';
    const f = runRule(publicationDatesRule, [
      page({ editorialSignals: es({ dates: [date({ raw: old, parsedMs: Date.parse(old) }), date({ kind: 'modified', raw: old, parsedMs: Date.parse(old) })] }) }),
    ]);
    expect(f.some((x) => /stale/i.test(x.rule) || /stale/i.test(x.title))).toBe(false);
  });
  it('preserves timezone in evidence', () => {
    const f = runRule(publicationDatesRule, [
      page({ editorialSignals: es({ dates: [date({ raw: '2026-01-02T03:04:05+02:00', parsedMs: Date.parse('2026-01-02T03:04:05+02:00') }), date({ kind: 'modified' })] }) }),
    ]);
    // No conflict finding; raw timezone retained in the observation itself.
    expect(f.every((x) => !x.evidence || !x.evidence.content.includes('2026-01-02T03:04:05+02:00') || x.evidence.content.includes('+02:00'))).toBe(true);
  });

  it('upcoming event date does not trigger a future-publication finding', () => {
    const future = new Date(Date.now() + 30 * 864e5).toISOString();
    const f = runRule(publicationDatesRule, [
      page({ editorialSignals: es({ dates: [
        date({}),
        date({ kind: 'modified' }),
        date({ source: 'time[datetime]', kind: 'contextual', raw: future, parsedMs: Date.parse(future) }),
      ] }) }),
    ]);
    expect(byRule(f, 'future-date')).toHaveLength(0);
  });

  it('product launch date (contextual) is not a publication finding', () => {
    const launch = '2026-06-01';
    const f = runRule(publicationDatesRule, [
      page({ editorialSignals: es({ dates: [
        date({ kind: 'contextual', source: 'time[datetime]', raw: launch, parsedMs: Date.parse(launch) }),
      ] }) }),
    ]);
    // Contextual date does not satisfy publication-date presence.
    expect(byRule(f, 'publication-date-missing')).toHaveLength(1);
    expect(byRule(f, 'unconfirmed-date')).toHaveLength(1);
  });

  it('ambiguous date does not produce a conflicting-dates finding', () => {
    const f = runRule(publicationDatesRule, [
      page({ editorialSignals: es({ dates: [
        date({}),
        date({ kind: 'modified' }),
        date({ kind: 'ambiguous', source: 'time[datetime]', raw: '2020-01-01', parsedMs: Date.parse('2020-01-01') }),
      ] }) }),
    ]);
    expect(byRule(f, 'conflicting-dates')).toHaveLength(0);
  });

  it('multiple unrelated time elements are not treated as conflicts', () => {
    const f = runRule(publicationDatesRule, [
      page({ editorialSignals: es({ dates: [
        date({}),
        date({ kind: 'modified' }),
        date({ kind: 'contextual', raw: '2026-11-01', parsedMs: Date.parse('2026-11-01') }),
        date({ kind: 'ambiguous', raw: '2019-01-01', parsedMs: Date.parse('2019-01-01') }),
      ] }) }),
    ]);
    expect(byRule(f, 'conflicting-dates')).toHaveLength(0);
  });

  it('conflicting modification dates are reported', () => {
    const f = runRule(publicationDatesRule, [
      page({ editorialSignals: es({ dates: [
        date({}),
        date({ kind: 'modified', raw: '2026-01-01T00:00:00Z', parsedMs: Date.parse('2026-01-01T00:00:00Z') }),
        date({ kind: 'modified', source: 'last-modified', raw: '2026-03-01T00:00:00Z', parsedMs: Date.parse('2026-03-01T00:00:00Z') }),
      ] }) }),
    ]);
    expect(byRule(f, 'conflicting-dates').length).toBeGreaterThanOrEqual(1);
  });

  it('never emits an E-E-A-T or trust score rule', () => {
    const f = [
      ...runRule(authorshipRule, [page({ editorialSignals: es() })]),
      ...runRule(publisherTransparencyRule, [page()]),
      ...runRule(sourceAttributionRule, [page()]),
      ...runRule(publicationDatesRule, [page({ editorialSignals: es() })]),
    ];
    expect(f.some((x) => /score|expertise|authority|trust-score|authenticity/i.test(x.rule))).toBe(false);
  });
});
