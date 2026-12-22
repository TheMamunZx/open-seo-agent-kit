/**
 * GEO audit rules tests (Step 6C): robots accessibility, content extractability,
 * attribution signals, and single-crawl integration with TechnicalSeoAuditModule.
 */
import { describe, it, expect } from 'vitest';
import type { AuditContext, AuditTarget, Finding } from '@open-seo-agent-kit/core';
import type {
  ContentSignals,
  CrawlOptions,
  CrawlPageResult,
  CrawlResult,
  EditorialSignals,
} from '@open-seo-agent-kit/crawler';
import {
  GEO_MODULE_ID,
  GEO_SITE_RULES,
  robotsAccessibilityRule,
  contentExtractabilityRule,
  attributionSignalsRule,
} from '../../src/geo/index.js';
import {
  TechnicalSeoAuditModule,
  type CrawlProvider,
} from '../../src/technical/technical-audit.js';
import type { RuleContext, SiteRule } from '../../src/technical/rule-context.js';
import { page, signals, crawl, byRule } from '../technical/helpers.js';

const FIXED_DATE = new Date('2026-01-15T12:00:00Z');
const target: AuditTarget = { url: 'https://example.com/', domain: 'example.com' };

function makeContext(signal: AbortSignal = new AbortController().signal): AuditContext {
  return { target, signal, startedAt: FIXED_DATE };
}

function makeRuleCtx(
  crawlResult: CrawlResult,
  signal: AbortSignal = new AbortController().signal
): RuleContext {
  const pageByUrl = new Map<string, CrawlPageResult>();
  for (const p of crawlResult.pages) {
    if (!pageByUrl.has(p.requestedUrl)) pageByUrl.set(p.requestedUrl, p);
    if (!pageByUrl.has(p.finalUrl)) pageByUrl.set(p.finalUrl, p);
  }
  return {
    crawl: crawlResult,
    target: { url: crawlResult.startUrl, domain: new URL(crawlResult.startUrl).hostname },
    signal,
    pageByUrl,
    duplicateTitles: new Set(),
    duplicateDescriptions: new Set(),
  };
}

function cs(o: Partial<ContentSignals> = {}): ContentSignals {
  return {
    contentRegion: 'main',
    regionSelectionMethod: 'main',
    regionCount: 1,
    wordCount: 250,
    paragraphCount: 4,
    listCount: 1,
    listItemCount: 3,
    tableCount: 0,
    headings: [
      { level: 1, text: 'Main Heading' },
      { level: 2, text: 'Section A' },
    ],
    images: [],
    paragraphs: [],
    extractionComplete: true,
    retrievedAt: FIXED_DATE,
    ...o,
  };
}

function es(o: Partial<EditorialSignals> = {}): EditorialSignals {
  return {
    authors: [],
    publisher: { publisher: null, siteName: null, applicationName: null },
    dates: [],
    extractionComplete: true,
    retrievedAt: FIXED_DATE,
    ...o,
  };
}

function bySuffix(findings: readonly Finding[], suffix: string): Finding[] {
  return findings.filter((f) => f.id.endsWith(`:${suffix}`));
}

class CountingCrawler implements CrawlProvider {
  calls = 0;
  lastOptions: CrawlOptions | undefined;
  constructor(private readonly result: CrawlResult) {}
  async crawl(_target: string, options?: CrawlOptions): Promise<CrawlResult> {
    this.calls += 1;
    this.lastOptions = options;
    return this.result;
  }
}

/* --------------------- geo-robots-accessibility --------------------- */

describe('geo-robots-accessibility', () => {
  it('handles parsed status with explicit deterministic evidence and no AI-crawler overclaim', () => {
    const c = crawl([page()], {
      robots: {
        status: 'parsed',
        allowed: true,
        crawlDelayMs: 1000,
        sitemaps: ['https://example.com/declared-sitemap.xml'],
      },
      sitemap: {
        discoveredUrls: ['https://example.com/a', 'https://example.com/b'],
        urlsFound: 2,
        truncated: false,
        errors: [],
      },
      finishedAt: FIXED_DATE,
    });

    const f = robotsAccessibilityRule(makeRuleCtx(c));
    const status = bySuffix(f, 'robots-status')[0]!;
    expect(status.module).toBe(GEO_MODULE_ID);
    expect(status.rule).toBe('geo-robots-accessibility');
    expect(status.measurementState.kind).toBe('measured');
    expect(status.evidence).not.toBeNull();
    expect(status.evidence!.sourceUrl).toBe('https://example.com/robots.txt');
    expect(status.evidence!.retrievedAt).toEqual(FIXED_DATE);
    expect(status.evidence!.content).toContain('status=parsed');
    expect(status.evidence!.content).toContain('crawlDelayMs=1000');
    expect(status.description).toContain('does NOT prove every URL path is allowed');
    expect(status.description).toContain('not retained or evaluated');
  });

  it('maps unavailable, failClosed, rateLimited to unavailable and notFetched to notMeasured', () => {
    const cases: Array<{
      status: CrawlResult['robots']['status'];
      expectedKind: Finding['measurementState']['kind'];
    }> = [
      { status: 'unavailable', expectedKind: 'unavailable' },
      { status: 'failClosed', expectedKind: 'unavailable' },
      { status: 'rateLimited', expectedKind: 'unavailable' },
      { status: 'notFetched', expectedKind: 'notMeasured' },
    ];

    for (const tc of cases) {
      const c = crawl([page()], {
        robots: {
          status: tc.status,
          allowed: tc.status !== 'failClosed',
          sitemaps: [],
        },
        finishedAt: FIXED_DATE,
      });
      const f = robotsAccessibilityRule(makeRuleCtx(c));
      const status = bySuffix(f, 'robots-status')[0]!;
      expect(status.measurementState.kind).toBe(tc.expectedKind);
      expect(status.evidence).toBeNull();
      if (status.measurementState.kind === 'unavailable' || status.measurementState.kind === 'notMeasured') {
        expect(status.measurementState.reason.length).toBeGreaterThan(0);
      }
      // Sitemap directive finding must not be emitted when robots.txt was not parsed.
      expect(bySuffix(f, 'robots-sitemaps')).toHaveLength(0);
    }
  });

  it('distinguishes robots.txt Sitemap directives from independently discovered sitemap URLs', () => {
    const c = crawl([page()], {
      robots: {
        status: 'parsed',
        allowed: true,
        sitemaps: ['https://example.com/robots-declared.xml'],
      },
      sitemap: {
        discoveredUrls: [
          'https://example.com/page-1',
          'https://example.com/page-2',
          'https://example.com/page-3',
        ],
        urlsFound: 3,
        truncated: false,
        errors: [],
      },
      finishedAt: FIXED_DATE,
    });

    const f = robotsAccessibilityRule(makeRuleCtx(c));
    const directives = bySuffix(f, 'robots-sitemaps')[0]!;
    const discovered = bySuffix(f, 'discovered-sitemaps')[0]!;

    expect(directives.measurementState.kind).toBe('measured');
    expect(directives.evidence!.content).toContain('robotsSitemapDirectives=1');
    expect(directives.evidence!.content).toContain('robots-declared.xml');

    expect(discovered.measurementState.kind).toBe('measured');
    expect(discovered.evidence!.content).toContain('discoveredSitemapUrls=3');
    expect(discovered.description).toContain('distinct from Sitemap directives');
  });

  it('marks truncated sitemap discovery as notMeasured', () => {
    const c = crawl([page()], {
      robots: { status: 'parsed', allowed: true, sitemaps: [] },
      sitemap: {
        discoveredUrls: ['https://example.com/a'],
        urlsFound: 1,
        truncated: true,
        errors: ['limit reached'],
      },
      finishedAt: FIXED_DATE,
    });

    const f = robotsAccessibilityRule(makeRuleCtx(c));
    const discovered = bySuffix(f, 'discovered-sitemaps')[0]!;
    expect(discovered.measurementState.kind).toBe('notMeasured');
    expect(discovered.evidence).toBeNull();
    expect(discovered.description).toContain('lower bound');
  });

  it('reports blocked discovered pages and does not claim the seed page was blocked', () => {
    const seed = page({
      requestedUrl: 'https://example.com/',
      finalUrl: 'https://example.com/',
      depth: 0,
      discoverySource: 'start',
      crawlStatus: 'blocked',
      error: 'disallowed by robots.txt',
    });
    const blockedChild = page({
      requestedUrl: 'https://example.com/private',
      finalUrl: 'https://example.com/private',
      depth: 1,
      discoverySource: 'link',
      httpStatus: null,
      contentType: null,
      crawlStatus: 'blocked',
      error: 'disallowed by robots.txt',
    });
    const c = crawl([seed, blockedChild], { finishedAt: FIXED_DATE });

    const f = robotsAccessibilityRule(makeRuleCtx(c));
    const blockedFindings = bySuffix(f, 'blocked-page');
    expect(blockedFindings).toHaveLength(1);
    expect(blockedFindings[0]!.url).toBe('https://example.com/private');
    expect(blockedFindings[0]!.measurementState.kind).toBe('measured');
    expect(blockedFindings[0]!.evidence!.content).toContain('crawlStatus=blocked');
    expect(blockedFindings[0]!.description).toContain('not a noindex directive');
    expect(blockedFindings[0]!.description).toContain('does not indicate how AI-specific crawlers');
  });
});

/* --------------------- geo-content-extractability --------------------- */

describe('geo-content-extractability', () => {
  it('measures semantic region, heading count, H1 count, word count, and paragraph count', () => {
    const p = page({
      contentSignals: cs({
        contentRegion: 'article',
        regionSelectionMethod: 'article',
        regionCount: 2,
        wordCount: 412,
        paragraphCount: 6,
        headings: [
          { level: 1, text: 'Title' },
          { level: 2, text: 'Sub 1' },
          { level: 3, text: 'Sub 2' },
        ],
      }),
    });

    const f = contentExtractabilityRule(makeRuleCtx(crawl([p])));
    expect(f).toHaveLength(1);
    const finding = f[0]!;
    expect(finding.module).toBe(GEO_MODULE_ID);
    expect(finding.rule).toBe('geo-content-extractability');
    expect(finding.id).toBe('geo-content-extractability:https://example.com/:semantic-region');
    expect(finding.measurementState.kind).toBe('measured');
    expect(finding.evidence!.retrievedAt).toEqual(FIXED_DATE);
    expect(finding.evidence!.content).toBe(
      'contentRegion=article; regionSelectionMethod=article; regionCount=2; headings=3; h1Count=1; wordCount=412; paragraphCount=6'
    );
    expect(finding.description).toContain('do NOT predict AI citations');
  });

  it('treats body-fallback as body extraction rather than confirmed semantic main content', () => {
    const p = page({
      contentSignals: cs({
        contentRegion: 'body',
        regionSelectionMethod: 'body-fallback',
        regionCount: 0,
      }),
    });

    const f = contentExtractabilityRule(makeRuleCtx(crawl([p])));
    expect(f).toHaveLength(1);
    const finding = f[0]!;
    expect(finding.id).toBe('geo-content-extractability:https://example.com/:body-fallback');
    expect(finding.measurementState.kind).toBe('measured');
    expect(finding.description).toContain('NOT confirmed semantic main content');
    expect(finding.evidence!.content).toContain('regionSelectionMethod=body-fallback');
  });

  it('reports incomplete extraction as notMeasured with lower-bound explanation', () => {
    const p = page({
      contentSignals: cs({ extractionComplete: false, wordCount: 5000, paragraphCount: 120 }),
    });

    const f = contentExtractabilityRule(makeRuleCtx(crawl([p])));
    expect(f).toHaveLength(1);
    const finding = f[0]!;
    expect(finding.measurementState.kind).toBe('notMeasured');
    expect(finding.evidence).toBeNull();
    expect(finding.description).toContain('lower bounds');
    expect(finding.description).toContain('wordCount=5000');
  });

  it('stays measured when only an unrelated image cap was reached', () => {
    const p = page({
      contentSignals: cs({
        extractionComplete: false,
        extractionCompleteness: {
          headings: true,
          paragraphs: true,
          sections: true,
          disclosures: true,
          definitionGroups: true,
          images: false,
          text: true,
        },
      }),
    });
    const f = contentExtractabilityRule(makeRuleCtx(crawl([p])));
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('measured');
    expect(f[0]!.measurementState).toHaveProperty('evidence');
  });

  it('is notMeasured when the heading, paragraph, or text evidence it consumes is incomplete', () => {
    const base = {
      headings: true,
      paragraphs: true,
      sections: true,
      disclosures: false,
      definitionGroups: false,
      images: true,
      text: true,
    };
    const pages = ['headings', 'paragraphs', 'text'].map((signal) =>
      page({
        requestedUrl: `https://example.com/${signal}`,
        finalUrl: `https://example.com/${signal}`,
        contentSignals: cs({
          extractionComplete: false,
          extractionCompleteness: { ...base, [signal]: false },
        }),
      })
    );
    const f = contentExtractabilityRule(makeRuleCtx(crawl(pages)));
    expect(f).toHaveLength(3);
    for (const item of f) {
      expect(item.measurementState.kind).toBe('notMeasured');
      expect(item.evidence).toBeNull();
    }
  });

  it('reports missing signals and unfetched pages as notMeasured with actual reasons', () => {
    const fetchedNoSignals = page({
      requestedUrl: 'https://example.com/pdf',
      finalUrl: 'https://example.com/pdf',
      contentType: 'application/pdf',
      contentSignals: undefined,
    });
    const failed = page({
      requestedUrl: 'https://example.com/err',
      finalUrl: 'https://example.com/err',
      crawlStatus: 'failed',
      httpStatus: 500,
      contentSignals: undefined,
    });

    const f = contentExtractabilityRule(makeRuleCtx(crawl([fetchedNoSignals, failed])));
    expect(f).toHaveLength(2);

    const missingFinding = f.find((x) => x.url === 'https://example.com/pdf')!;
    expect(missingFinding.measurementState.kind).toBe('notMeasured');
    expect(missingFinding.id).toContain(':signals-missing');
    expect(missingFinding.evidence).toBeNull();

    const unfetchedFinding = f.find((x) => x.url === 'https://example.com/err')!;
    expect(unfetchedFinding.measurementState.kind).toBe('notMeasured');
    expect(unfetchedFinding.id).toContain(':unfetched');
    expect(unfetchedFinding.measurementState.kind === 'notMeasured' && unfetchedFinding.measurementState.reason).toContain(
      'crawlStatus: failed'
    );
  });
});

/* --------------------- geo-attribution-signals --------------------- */

describe('geo-attribution-signals', () => {
  it('separates explicit author methods and notes unverified profile URLs', () => {
    const p = page({
      editorialSignals: es({
        authors: [
          { text: 'Alice', profileUrl: null, method: 'explicit-metadata', confidence: 'explicit' },
          { text: '', profileUrl: 'https://external.example/alice', method: 'rel-author', confidence: 'explicit' },
          { text: 'Alice S.', profileUrl: null, method: 'semantic-attribute', confidence: 'explicit' },
        ],
      }),
    });

    const f = attributionSignalsRule(makeRuleCtx(crawl([p])));
    const authorFinding = bySuffix(f, 'authors-direct')[0]!;
    expect(authorFinding.module).toBe(GEO_MODULE_ID);
    expect(authorFinding.rule).toBe('geo-attribution-signals');
    expect(authorFinding.measurementState.kind).toBe('measured');
    expect(authorFinding.evidence!.retrievedAt).toEqual(FIXED_DATE);
    expect(authorFinding.evidence!.content).toContain('explicit-metadata=1');
    expect(authorFinding.evidence!.content).toContain('rel-author=1');
    expect(authorFinding.evidence!.content).toContain('semantic-attribute=1');
    expect(authorFinding.description).toContain('not fetched or verified');
    expect(authorFinding.description).toContain('does not verify identity or compute an E-E-A-T');
  });

  it('classifies heuristic-only author observation as estimated with null evidence', () => {
    const p = page({
      editorialSignals: es({
        authors: [
          { text: 'Staff Writer', profileUrl: null, method: 'heuristic-selector', confidence: 'heuristic' },
        ],
      }),
    });

    const f = attributionSignalsRule(makeRuleCtx(crawl([p])));
    const heuristicFinding = bySuffix(f, 'authors-heuristic')[0]!;
    expect(heuristicFinding.measurementState.kind).toBe('estimated');
    expect(heuristicFinding.evidence).toBeNull();
    if (heuristicFinding.measurementState.kind === 'estimated') {
      expect(heuristicFinding.measurementState.method).toContain('heuristic class/id selector');
    }
    expect(heuristicFinding.description).toContain('Staff Writer');
    expect(heuristicFinding.description).toContain('NOT confirmed authorship');
    expect(bySuffix(f, 'authors-direct')).toHaveLength(0);
    expect(bySuffix(f, 'authors-none')).toHaveLength(0);
  });

  it('distinguishes publisher from siteName and applicationName without legal-entity claims', () => {
    const p = page({
      editorialSignals: es({
        publisher: { publisher: null, siteName: 'Example Blog', applicationName: 'ExampleApp' },
      }),
    });

    const f = attributionSignalsRule(makeRuleCtx(crawl([p])));
    const pubFinding = bySuffix(f, 'publisher')[0]!;
    expect(pubFinding.measurementState.kind).toBe('measured');
    expect(pubFinding.evidence!.content).toBe(
      'publisher=none; siteName=Example Blog; applicationName=ExampleApp'
    );
    expect(pubFinding.description).toContain('NOT proof of a legal publisher entity');
  });

  it('separates published/modified dates (measured) from contextual/ambiguous dates (estimated)', () => {
    const p = page({
      editorialSignals: es({
        dates: [
          { source: 'article:published_time', raw: '2026-01-01', parsedMs: Date.parse('2026-01-01'), kind: 'published' },
          { source: 'article:modified_time', raw: '2026-01-10', parsedMs: Date.parse('2026-01-10'), kind: 'modified' },
          { source: 'time[datetime]', raw: '2026-06-01', parsedMs: Date.parse('2026-06-01'), kind: 'contextual' },
          { source: 'date', raw: '2026-02-01', parsedMs: Date.parse('2026-02-01'), kind: 'ambiguous' },
        ],
      }),
    });

    const f = attributionSignalsRule(makeRuleCtx(crawl([p])));
    const direct = bySuffix(f, 'dates-direct')[0]!;
    const unconfirmed = bySuffix(f, 'dates-unconfirmed')[0]!;

    expect(direct.measurementState.kind).toBe('measured');
    expect(direct.evidence!.content).toContain('published=1; modified=1');

    expect(unconfirmed.measurementState.kind).toBe('estimated');
    expect(unconfirmed.evidence).toBeNull();
    expect(unconfirmed.description).toContain('NOT confirmed publication or modification dates');
    expect(unconfirmed.description).toContain('contextual:time[datetime]=2026-06-01');
    expect(unconfirmed.description).toContain('ambiguous:date=2026-02-01');
  });

  it('reports complete absence as measured and incomplete extraction as notMeasured', () => {
    const completeEmpty = page({
      requestedUrl: 'https://example.com/empty',
      finalUrl: 'https://example.com/empty',
      editorialSignals: es(),
    });
    const incomplete = page({
      requestedUrl: 'https://example.com/partial',
      finalUrl: 'https://example.com/partial',
      editorialSignals: es({ extractionComplete: false }),
    });

    const f = attributionSignalsRule(makeRuleCtx(crawl([completeEmpty, incomplete])));
    const emptyFindings = f.filter((x) => x.url === 'https://example.com/empty');
    expect(emptyFindings).toHaveLength(3);
    for (const item of emptyFindings) {
      expect(item.measurementState.kind).toBe('measured');
      expect(item.description).toContain('inspected static HTML');
      expect(item.description).toContain('does not compute an E-E-A-T or credibility score');
    }

    const partialFindings = f.filter((x) => x.url === 'https://example.com/partial');
    expect(partialFindings).toHaveLength(1);
    expect(partialFindings[0]!.measurementState.kind).toBe('notMeasured');
    expect(partialFindings[0]!.evidence).toBeNull();
    expect(partialFindings[0]!.description).toContain('Absence cannot be confirmed');
  });
});

/* --------------------------- integration --------------------------- */

describe('TechnicalSeoAuditModule GEO integration', () => {
  function geoCrawl(): CrawlResult {
    const p1 = page({
      requestedUrl: 'https://example.com/',
      finalUrl: 'https://example.com/',
      documentSignals: signals({ title: null }),
      contentSignals: cs(),
      editorialSignals: es({
        authors: [{ text: 'Jane Doe', profileUrl: null, method: 'explicit-metadata', confidence: 'explicit' }],
      }),
    });
    const blocked = page({
      requestedUrl: 'https://example.com/secret',
      finalUrl: 'https://example.com/secret',
      depth: 1,
      discoverySource: 'link',
      httpStatus: null,
      contentType: null,
      crawlStatus: 'blocked',
      error: 'disallowed by robots.txt',
    });
    return crawl([p1, blocked], {
      robots: {
        status: 'parsed',
        allowed: true,
        sitemaps: ['https://example.com/sitemap.xml'],
      },
      sitemap: {
        discoveredUrls: ['https://example.com/'],
        urlsFound: 1,
        truncated: false,
        errors: [],
      },
      finishedAt: FIXED_DATE,
    });
  }

  it('runs exactly one crawl, preserves technical findings, emits geo module findings with unique IDs', async () => {
    const fake = new CountingCrawler(geoCrawl());
    const mod = new TechnicalSeoAuditModule(fake);
    const result = await mod.execute(target, makeContext());

    expect(fake.calls).toBe(1);
    expect(result.module).toBe('technical-seo');
    expect(result.status).toBe('completed');

    // Existing technical SEO findings remain intact.
    expect(byRule(result.findings, 'missing-title')).toHaveLength(1);

    // All three GEO rules ran and use module: 'geo'.
    const geoFindings = result.findings.filter((f) => f.module === GEO_MODULE_ID);
    expect(geoFindings.length).toBeGreaterThan(0);
    const geoRules = new Set(geoFindings.map((f) => f.rule));
    expect(geoRules.has('geo-robots-accessibility')).toBe(true);
    expect(geoRules.has('geo-content-extractability')).toBe(true);
    expect(geoRules.has('geo-attribution-signals')).toBe(true);

    // No duplicate finding IDs across the entire audit result.
    const ids = result.findings.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('is deterministic across repeated runs', async () => {
    const build = () => new TechnicalSeoAuditModule(new CountingCrawler(geoCrawl()));
    const r1 = await build().execute(target, makeContext());
    const r2 = await build().execute(target, makeContext());

    expect(r1.findings.map((f) => f.id)).toEqual(r2.findings.map((f) => f.id));
    expect(r1.findings.map((f) => f.measurementState)).toEqual(
      r2.findings.map((f) => f.measurementState)
    );
  });

  it('preserves rule-error isolation when a rule throws alongside GEO rules', async () => {
    const throwing: SiteRule = () => {
      throw new Error('site rule failure');
    };
    const fake = new CountingCrawler(geoCrawl());
    const mod = new TechnicalSeoAuditModule(fake, {
      siteRules: [throwing, ...GEO_SITE_RULES],
    });
    const result = await mod.execute(target, makeContext());

    expect(fake.calls).toBe(1);
    expect(result.status).toBe('completed');
    expect(result.findings.some((f) => f.rule === 'geo-robots-accessibility')).toBe(true);
    expect(result.findings.some((f) => f.rule === 'geo-content-extractability')).toBe(true);
    expect(result.findings.some((f) => f.rule === 'geo-attribution-signals')).toBe(true);
  });

  it('preserves completed findings when cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const fake = new CountingCrawler(crawl([page({ contentSignals: cs(), editorialSignals: es() })], {
      status: 'cancelled',
      finishedAt: FIXED_DATE,
    }));
    const mod = new TechnicalSeoAuditModule(fake);
    const result = await mod.execute(target, makeContext(controller.signal));

    expect(fake.calls).toBe(1);
    expect(result.status).toBe('cancelled');
    expect(result.findings.some((f) => f.module === GEO_MODULE_ID)).toBe(true);
  });
});
