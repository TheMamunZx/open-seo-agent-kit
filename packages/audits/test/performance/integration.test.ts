/**
 * Performance integration: one crawl, shared CrawlResult seed URL, provider
 * isolation, missing-key behavior, determinism.
 */
import { describe, it, expect } from 'vitest';
import type { AuditContext, AuditTarget } from '@open-seo-agent-kit/core';
import type { CrawlOptions, CrawlResult } from '@open-seo-agent-kit/crawler';
import { TechnicalSeoAuditModule, type CrawlProvider } from '../../src/technical/technical-audit.js';
import { createPerformanceSiteRules } from '../../src/performance/rules/performance-rules.js';
import type { ProviderTransport } from '../../src/performance/performance-provider.js';
import { page, crawl } from '../technical/helpers.js';

const target: AuditTarget = { url: 'https://example.com/', domain: 'example.com' };
const context = (signal: AbortSignal = new AbortController().signal): AuditContext => ({ target, signal, startedAt: new Date() });

class CountingCrawler implements CrawlProvider {
  calls = 0;
  constructor(private readonly result: CrawlResult) {}
  async crawl(_t: string, _o?: CrawlOptions): Promise<CrawlResult> {
    this.calls += 1;
    return this.result;
  }
}

const cruxRecord = JSON.stringify({
  record: {
    key: { origin: 'https://example.com', formFactor: 'PHONE' },
    metrics: {
      largest_contentful_paint: { percentile: 3000 },
      cumulative_layout_shift: { percentile: '0.12' },
    },
    collectionPeriod: { firstDate: { year: 2026, month: 1, day: 1 }, lastDate: { year: 2026, month: 1, day: 28 } },
  },
});

const psiBody = JSON.stringify({
  lighthouseResult: {
    finalUrl: 'https://example.com/',
    lighthouseVersion: '12.0.0',
    categories: { performance: { score: 0.8 } },
    audits: {
      'largest-contentful-paint': { numericValue: 2400 },
      'cumulative-layout-shift': { numericValue: 0.05 },
      'total-blocking-time': { numericValue: 90 },
    },
  },
});

function transport(opts: { crux?: 'ok' | 'throw'; psi?: 'ok' | 'throw' } = {}): ProviderTransport {
  return async (url) => {
    if (url.includes('chromeuxreport')) {
      if (opts.crux === 'throw') throw new Error('crux boom');
      return { status: 200, body: cruxRecord };
    }
    if (url.includes('pagespeedonline')) {
      if (opts.psi === 'throw') throw new Error('psi boom');
      return { status: 200, body: psiBody };
    }
    throw new Error('unexpected provider origin');
  };
}

const fixedCrawl = () => crawl([page({ requestedUrl: 'https://example.com/', finalUrl: 'https://example.com/' })]);

describe('performance integration', () => {
  it('runs exactly one crawl and produces both field and lab findings', async () => {
    const fake = new CountingCrawler(fixedCrawl());
    const mod = new TechnicalSeoAuditModule(fake, {
      siteRules: createPerformanceSiteRules({ transport: transport(), cruxApiKey: 'k', psiEnabled: true }),
    });
    const result = await mod.execute(target, context());

    expect(fake.calls).toBe(1);
    const rules = new Set(result.findings.map((f) => f.rule));
    expect([...rules].some((r) => r.startsWith('field-lcp'))).toBe(true);
    expect([...rules].some((r) => r.startsWith('lab-'))).toBe(true);
  });

  it('a CrUX failure does not erase lab results', async () => {
    const fake = new CountingCrawler(fixedCrawl());
    const mod = new TechnicalSeoAuditModule(fake, {
      siteRules: createPerformanceSiteRules({ transport: transport({ crux: 'throw' }), cruxApiKey: 'k', psiEnabled: true }),
    });
    const result = await mod.execute(target, context());
    expect(result.findings.some((f) => f.rule.startsWith('lab-'))).toBe(true);
  });

  it('a PSI failure does not erase field results', async () => {
    const fake = new CountingCrawler(fixedCrawl());
    const mod = new TechnicalSeoAuditModule(fake, {
      siteRules: createPerformanceSiteRules({ transport: transport({ psi: 'throw' }), cruxApiKey: 'k', psiEnabled: true }),
    });
    const result = await mod.execute(target, context());
    expect(result.findings.some((f) => f.rule.startsWith('field-lcp'))).toBe(true);
  });

  it('missing CrUX key does not stop PSI lab analysis', async () => {
    const fake = new CountingCrawler(fixedCrawl());
    const mod = new TechnicalSeoAuditModule(fake, {
      siteRules: createPerformanceSiteRules({ transport: transport(), psiEnabled: true }),
    });
    const result = await mod.execute(target, context());
    // CrUX reports notMeasured (missing key) but lab still runs.
    expect(result.findings.some((f) => f.rule === 'field-data-unavailable')).toBe(true);
    expect(result.findings.some((f) => f.rule.startsWith('lab-'))).toBe(true);
  });

  it('produces deterministic output', async () => {
    const build = () =>
      new TechnicalSeoAuditModule(new CountingCrawler(fixedCrawl()), {
        siteRules: createPerformanceSiteRules({ transport: transport(), cruxApiKey: 'k', psiEnabled: true }),
      });
    const r1 = await build().execute(target, context());
    const r2 = await build().execute(target, context());
    expect(r1.findings.map((f) => f.id)).toEqual(r2.findings.map((f) => f.id));
  });
});
