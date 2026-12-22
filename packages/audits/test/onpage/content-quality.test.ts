/**
 * Content-quality rule tests: repetition, placeholders, structure, false
 * positives, and integration.
 */
import { describe, it, expect } from 'vitest';
import type { ContentSignals, CrawlResult, ParagraphObservation } from '@open-seo-agent-kit/crawler';
import type { AuditContext, AuditTarget } from '@open-seo-agent-kit/core';
import {
  contentIntegrityRule,
  contentRepetitionRule,
  contentParagraphStructureRule,
} from '../../src/onpage/content-quality.js';
import { TechnicalSeoAuditModule, type CrawlProvider } from '../../src/technical/technical-audit.js';
import { page, signals, crawl, ctx, byRule } from '../technical/helpers.js';

const cs = (o: Partial<ContentSignals> = {}): ContentSignals => ({
  contentRegion: 'main',
  regionSelectionMethod: 'main',
  regionCount: 1,
  wordCount: 200,
  paragraphCount: 2,
  listCount: 0,
  listItemCount: 0,
  tableCount: 0,
  headings: [{ level: 1, text: 'Title' }],
  images: [],
  paragraphs: [],
  extractionComplete: true,
  retrievedAt: new Date('2026-01-01T00:00:00Z'),
  ...o,
});

const para = (o: Partial<ParagraphObservation> = {}): ParagraphObservation => ({
  fingerprint: 'fp-default',
  snippet: 'x'.repeat(100),
  wordCount: 20,
  order: 0,
  extractionMethod: 'content-region',
  ...o,
});

let counter = 0;
const cPage = (paragraphs: ParagraphObservation[], o: { extractionComplete?: boolean; lang?: string } = {}) => {
  counter += 1;
  const url = `https://example.com/p${counter}`;
  return page({
    requestedUrl: url,
    finalUrl: url,
    documentSignals: signals({ ...(o.lang ? { lang: o.lang } : {}) }),
    contentSignals: cs({ paragraphs, ...(o.extractionComplete !== undefined ? { extractionComplete: o.extractionComplete } : {}) }),
  });
};

/* ------------------------------- repetition ------------------------------- */
describe('repeated content', () => {
  const long = 'This is a substantial paragraph with enough characters to be compared across pages safely.';

  it('flags the same paragraph across three pages', () => {
    const p = para({ fingerprint: 'same', snippet: long });
    const f = contentRepetitionRule(ctx(crawl([cPage([p]), cPage([p]), cPage([p])])));
    expect(byRule(f, 'repeated-paragraph-cluster')).toHaveLength(1);
  });
  it('does not flag across only two pages', () => {
    const p = para({ fingerprint: 'same', snippet: long });
    expect(byRule(contentRepetitionRule(ctx(crawl([cPage([p]), cPage([p])]))), 'repeated-paragraph-cluster')).toHaveLength(0);
  });
  it('ignores short fragments', () => {
    const p = para({ fingerprint: 'short', snippet: 'too short' });
    expect(byRule(contentRepetitionRule(ctx(crawl([cPage([p]), cPage([p]), cPage([p])]))), 'repeated-paragraph-cluster')).toHaveLength(0);
  });
  it('repeated legal text is informational only', () => {
    const legal = 'Copyright 2026 Example Inc. All rights reserved. This disclaimer is a standard legal notice repeated site-wide.';
    const p = para({ fingerprint: 'legal', snippet: legal });
    const f = byRule(contentRepetitionRule(ctx(crawl([cPage([p]), cPage([p]), cPage([p])]))), 'repeated-paragraph-cluster');
    expect(f[0]!.severity).toBe('info');
    expect(f[0]!.description).toMatch(/not a duplicate-content penalty/i);
  });
  it('groups by fingerprint (whitespace/case already normalized upstream)', () => {
    const tail = 'A'.repeat(100);
    const a = para({ fingerprint: 'norm', snippet: `Same   Text ${tail}` });
    const b = para({ fingerprint: 'norm', snippet: `same text ${tail}` });
    const f = contentRepetitionRule(ctx(crawl([cPage([a]), cPage([b]), cPage([a])])));
    expect(byRule(f, 'repeated-paragraph-cluster')).toHaveLength(1);
  });
  it('cluster ID embeds the versioned fingerprint', () => {
    const p = para({ fingerprint: 'sha256:v1:deadbeef', snippet: long });
    const f = byRule(contentRepetitionRule(ctx(crawl([cPage([p]), cPage([p]), cPage([p])]))), 'repeated-paragraph-cluster');
    expect(f[0]!.id).toContain('sha256:v1:deadbeef');
  });
  it('does not group different content', () => {
    const f = contentRepetitionRule(
      ctx(crawl([cPage([para({ fingerprint: 'a' })]), cPage([para({ fingerprint: 'b' })]), cPage([para({ fingerprint: 'c' })])]))
    );
    expect(byRule(f, 'repeated-paragraph-cluster')).toHaveLength(0);
  });
  it('reports incomplete extraction', () => {
    const p = para({ fingerprint: 'same', snippet: long });
    const f = contentRepetitionRule(ctx(crawl([cPage([p], { extractionComplete: false }), cPage([p]), cPage([p])])));
    expect(byRule(f, 'repetition-incomplete')).toHaveLength(1);
  });
  it('has deterministic cluster IDs', () => {
    const build = () => {
      const p = para({ fingerprint: 'same', snippet: long });
      const mk = (n: number) =>
        page({ requestedUrl: `https://example.com/f${n}`, finalUrl: `https://example.com/f${n}`, contentSignals: cs({ paragraphs: [p] }) });
      return contentRepetitionRule(ctx(crawl([mk(1), mk(2), mk(3)]))).map((f) => f.id);
    };
    expect(build()).toEqual(build());
  });
});

/* ------------------------------- placeholders ------------------------------ */
describe('placeholder detection', () => {
  const evalP = (text: string) => contentIntegrityRule(ctx(crawl([cPage([para({ snippet: text })])])));

  it('detects Lorem ipsum', () => expect(byRule(evalP('Lorem ipsum dolor sit amet'), 'placeholder-lorem-ipsum')).toHaveLength(1));
  it('detects TODO', () => expect(byRule(evalP('TODO: write this section'), 'placeholder-todo')).toHaveLength(1));
  it('detects TBD', () => expect(byRule(evalP('Price TBD'), 'placeholder-tbd')).toHaveLength(1));
  it('detects insert text here', () => expect(byRule(evalP('Insert text here'), 'placeholder-insert-text')).toHaveLength(1));
  it('detects replace this text', () => expect(byRule(evalP('Replace this text with your bio'), 'placeholder-replace-text')).toHaveLength(1));
  it('is case-insensitive', () => {
    expect(byRule(evalP('LOREM IPSUM'), 'placeholder-lorem-ipsum')).toHaveLength(1);
    expect(byRule(evalP('todo'), 'placeholder-todo')).toHaveLength(1);
  });
  it('quoted Lorem ipsum is informational, not actionable', () => {
    const f = byRule(evalP('Lorem ipsum'), 'placeholder-lorem-ipsum');
    expect(f[0]!.severity).toBe('info');
    expect(f[0]!.description).toMatch(/tutorial example/i);
  });
  it('legitimate sample content is not flagged', () => {
    expect(evalP('Our product helps teams ship faster.').filter((x) => x.rule.startsWith('placeholder-'))).toHaveLength(0);
  });
  it('does not claim multilingual detection', () => {
    // A non-English placeholder is not recognized (English-centric patterns).
    expect(byRule(evalP('Poner texto aquí'), 'placeholder-insert-text')).toHaveLength(0);
  });
});

/* -------------------------------- structure ------------------------------- */
describe('content structure', () => {
  it('short legitimate page is not labeled thin', () => {
    const f = contentParagraphStructureRule(ctx(crawl([cPage([para({ wordCount: 5, snippet: 'Short but fine.' })])])));
    expect(byRule(f, 'content-paragraph-stats')).toHaveLength(1);
    expect(f.some((x) => /thin/i.test(x.rule))).toBe(false);
  });
  it('empty region is reported', () => {
    const p = page({ contentSignals: cs({ wordCount: 0, paragraphs: [para({ snippet: '' })] }) });
    expect(byRule(contentIntegrityRule(ctx(crawl([p]))), 'content-region-empty')).toHaveLength(1);
  });
  it('long paragraph is informational', () => {
    const f = byRule(contentParagraphStructureRule(ctx(crawl([cPage([para({ wordCount: 200 })])]))), 'content-long-paragraph');
    expect(f[0]!.severity).toBe('info');
  });
  const sentenceFindings = (pages: ReturnType<typeof cPage>[]) =>
    byRule(contentParagraphStructureRule(ctx(crawl(pages))), 'content-sentence-count');

  it('sentence count for supported language is estimated', () => {
    const pages = [cPage([para({ snippet: 'One. Two. Three.' })], { lang: 'en' })];
    expect(sentenceFindings(pages)[0]!.measurementState.kind).toBe('estimated');
  });
  it('sentence count for unsupported language is notMeasured', () => {
    const pages = [cPage([para({ snippet: 'Un. Deux.' })], { lang: 'fr' })];
    expect(sentenceFindings(pages)[0]!.measurementState.kind).toBe('notMeasured');
  });
  it('sentence count is notMeasured when extraction is truncated', () => {
    const pages = [cPage([para()], { extractionComplete: false, lang: 'en' })];
    expect(sentenceFindings(pages)[0]!.measurementState.kind).toBe('notMeasured');
  });
});

/* ------------------------------- integration ------------------------------ */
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
  it('runs one crawl, preserves existing findings, and adds repetition findings without duplicates', async () => {
    const long = 'A substantially long repeated paragraph that appears on several pages for the cluster test.';
    const p = para({ fingerprint: 'rep', snippet: long });
    const pages = [
      page({ requestedUrl: 'https://example.com/1', finalUrl: 'https://example.com/1', documentSignals: signals({ title: null }), contentSignals: cs({ paragraphs: [p] }) }),
      page({ requestedUrl: 'https://example.com/2', finalUrl: 'https://example.com/2', contentSignals: cs({ paragraphs: [p] }) }),
      page({ requestedUrl: 'https://example.com/3', finalUrl: 'https://example.com/3', contentSignals: cs({ paragraphs: [p] }) }),
    ];
    const fake = new CountingCrawler(crawl(pages));
    const mod = new TechnicalSeoAuditModule(fake);
    const result = await mod.execute(target, context());

    expect(fake.calls).toBe(1);
    const rules = result.findings.map((f) => f.rule);
    expect(rules).toContain('missing-title'); // existing technical finding preserved
    expect(rules).toContain('repeated-paragraph-cluster'); // new content-quality finding
    const ids = result.findings.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('is deterministic', async () => {
    const build = () =>
      new TechnicalSeoAuditModule(
        new CountingCrawler(crawl([page({ requestedUrl: 'https://example.com/', finalUrl: 'https://example.com/', contentSignals: cs({ paragraphs: [para()] }) })]))
      );
    const r1 = await build().execute(target, context());
    const r2 = await build().execute(target, context());
    expect(r1.findings.map((f) => f.id)).toEqual(r2.findings.map((f) => f.id));
  });

  it('isolates a throwing rule', async () => {
    const fake = new CountingCrawler(crawl([page({ contentSignals: cs() })]));
    const mod = new TechnicalSeoAuditModule(fake, {
      siteRules: [
        () => {
          throw new Error('boom');
        },
        contentRepetitionRule,
      ],
    });
    const result = await mod.execute(target, context());
    expect(result.status).toBe('completed');
  });

  it('preserves partial findings on cancellation', async () => {
    const controller = new AbortController();
    controller.abort();
    const fake = new CountingCrawler(crawl([page({ contentSignals: cs() })], { status: 'cancelled' }));
    const mod = new TechnicalSeoAuditModule(fake);
    const result = await mod.execute(target, context(controller.signal));
    expect(result.status).toBe('cancelled');
    expect(result.findings.length).toBeGreaterThan(0);
  });

  it('makes no external originality claim', async () => {
    const long = 'A substantially long repeated paragraph that appears on several pages for the cluster test.';
    const p = para({ fingerprint: 'rep2', snippet: long });
    const f = contentRepetitionRule(ctx(crawl([cPage([p]), cPage([p]), cPage([p])])));
    const cluster = byRule(f, 'repeated-paragraph-cluster')[0]!;
    expect(/originality is not verified/i.test(cluster.description)).toBe(true);
  });
});
