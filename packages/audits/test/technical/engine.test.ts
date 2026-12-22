/**
 * TechnicalSeoAuditModule engine tests: one crawl per audit, aggregation,
 * rule error isolation, cancellation, partial preservation, dedupe, determinism.
 */
import { describe, it, expect } from 'vitest';
import type { AuditContext, AuditTarget } from '@open-seo-agent-kit/core';
import type { CrawlOptions, CrawlResult } from '@open-seo-agent-kit/crawler';
import {
  TechnicalSeoAuditModule,
  type CrawlProvider,
} from '../../src/technical/technical-audit.js';
import { makeFinding } from '../../src/technical/finding.js';
import type { TechnicalRule } from '../../src/technical/rule-context.js';
import { metadataRule } from '../../src/technical/rules/metadata.js';
import { page, signals, crawl } from './helpers.js';

const target: AuditTarget = { url: 'https://example.com/', domain: 'example.com' };

function context(signal: AbortSignal = new AbortController().signal): AuditContext {
  return { target, signal, startedAt: new Date() };
}

class FakeCrawler implements CrawlProvider {
  calls = 0;
  lastOptions: CrawlOptions | undefined;
  constructor(private readonly result: CrawlResult | (() => Promise<CrawlResult>)) {}
  async crawl(_target: string, options?: CrawlOptions): Promise<CrawlResult> {
    this.calls += 1;
    this.lastOptions = options;
    return typeof this.result === 'function' ? this.result() : this.result;
  }
}

describe('TechnicalSeoAuditModule', () => {
  it('runs exactly one crawl per audit and passes the signal', async () => {
    const controller = new AbortController();
    const fake = new FakeCrawler(crawl([page()]));
    const mod = new TechnicalSeoAuditModule(fake);

    await mod.execute(target, context(controller.signal));
    expect(fake.calls).toBe(1);
    expect(fake.lastOptions?.signal).toBe(controller.signal);
  });

  it('aggregates findings from multiple rules', async () => {
    const fake = new FakeCrawler(
      crawl([
        page({ requestedUrl: 'https://example.com/a', finalUrl: 'https://example.com/a', documentSignals: signals({ title: null }) }),
        page({ requestedUrl: 'https://example.com/b', finalUrl: 'https://example.com/b', httpStatus: 500, crawlStatus: 'failed' }),
      ])
    );
    const mod = new TechnicalSeoAuditModule(fake);
    const result = await mod.execute(target, context());

    expect(result.status).toBe('completed');
    const rules = new Set(result.findings.map((f) => f.rule));
    expect(rules.has('missing-title')).toBe(true);
    expect(rules.has('server-error')).toBe(true);
  });

  it('isolates a rule error and keeps other findings', async () => {
    const throwing: TechnicalRule = () => {
      throw new Error('boom');
    };
    const fake = new FakeCrawler(
      crawl([page({ documentSignals: signals({ title: null }) })])
    );
    const mod = new TechnicalSeoAuditModule(fake, { rules: [throwing, metadataRule] });
    const result = await mod.execute(target, context());

    expect(result.status).toBe('completed');
    expect(result.findings.some((f) => f.rule === 'missing-title')).toBe(true);
  });

  it('returns cancelled and preserves partial findings on cancellation', async () => {
    const controller = new AbortController();
    controller.abort();

    const fake = new FakeCrawler(
      crawl([page({ documentSignals: signals({ title: null }) })], { status: 'cancelled' })
    );
    const mod = new TechnicalSeoAuditModule(fake);
    const result = await mod.execute(target, context(controller.signal));

    expect(result.status).toBe('cancelled');
    expect(result.findings.length).toBeGreaterThan(0);
  });

  it('returns failed when the crawl throws and the signal is not aborted', async () => {
    const fake = new FakeCrawler(async () => {
      throw new Error('crawl exploded');
    });
    const mod = new TechnicalSeoAuditModule(fake);
    const result = await mod.execute(target, context());
    expect(result.status).toBe('failed');
    expect(result.error?.message).toBe('crawl exploded');
  });

  it('deduplicates identical findings', async () => {
    const dupRule: TechnicalRule = (p) => {
      const f = makeFinding({
        rule: 'dup',
        title: 'dup',
        description: 'dup',
        severity: 'low',
        impact: 'low',
        page: p,
        evidenceContent: 'x',
        recommendation: 'x',
      });
      return [f, f];
    };
    const fake = new FakeCrawler(crawl([page()]));
    const mod = new TechnicalSeoAuditModule(fake, { rules: [dupRule] });
    const result = await mod.execute(target, context());
    expect(result.findings.filter((f) => f.rule === 'dup')).toHaveLength(1);
  });

  it('produces deterministic output across runs', async () => {
    const build = () =>
      new FakeCrawler(
        crawl([
          page({ requestedUrl: 'https://example.com/a', finalUrl: 'https://example.com/a', documentSignals: signals({ title: null, h1Count: 0, h1Texts: [] }) }),
          page({ requestedUrl: 'https://example.com/b', finalUrl: 'https://example.com/b', documentSignals: signals({ metaRobots: ['noindex'] }) }),
        ])
      );

    const r1 = await new TechnicalSeoAuditModule(build()).execute(target, context());
    const r2 = await new TechnicalSeoAuditModule(build()).execute(target, context());
    expect(r1.findings.map((f) => f.id)).toEqual(r2.findings.map((f) => f.id));
  });
});
