/**
 * Focused unit and single-crawl integration tests for AEO audit rules (Step 7B).
 */
import { describe, it, expect } from 'vitest';
import type { AuditContext, AuditTarget, Finding } from '@open-seo-agent-kit/core';
import type {
  ContentExtractionCompleteness,
  ContentSectionSummary,
  ContentSignals,
  DefinitionGroupObservation,
  DisclosureObservation,
  CrawlOptions,
  CrawlPageResult,
  CrawlResult,
  StructuredDataObservation,
  StructuredDataResult,
} from '@open-seo-agent-kit/crawler';
import {
  AEO_MODULE_ID,
  AEO_SITE_RULES,
  questionAnswerStructureRule,
  qaContentAlignmentRule,
  directAnswerStructureRule,
} from '../../src/aeo/index.js';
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

function makeRuleCtx(crawlResult: CrawlResult): RuleContext {
  const pageByUrl = new Map<string, CrawlPageResult>();
  for (const p of crawlResult.pages) {
    if (!pageByUrl.has(p.requestedUrl)) pageByUrl.set(p.requestedUrl, p);
    if (!pageByUrl.has(p.finalUrl)) pageByUrl.set(p.finalUrl, p);
  }
  return {
    crawl: crawlResult,
    target: { url: crawlResult.startUrl, domain: new URL(crawlResult.startUrl).hostname },
    signal: new AbortController().signal,
    pageByUrl,
    duplicateTitles: new Set(),
    duplicateDescriptions: new Set(),
  };
}

function section(o: Partial<ContentSectionSummary> = {}): ContentSectionSummary {
  const paragraphCount = o.paragraphCount ?? 1;
  const listCount = o.listCount ?? 0;
  const tableCount = o.tableCount ?? 0;
  return {
    order: 0,
    headingLevel: 2,
    headingText: 'Overview',
    paragraphCount,
    listCount,
    tableCount,
    wordCount: 20,
    leadParagraphSnippet: paragraphCount > 0 ? 'A concise answer.' : null,
    leadParagraphWordCount: paragraphCount > 0 ? 3 : 0,
    hasFollowingContent: o.hasFollowingContent ?? (paragraphCount > 0 || listCount > 0 || tableCount > 0),
    ...o,
  };
}

function flags(o: Partial<ContentExtractionCompleteness> = {}): ContentExtractionCompleteness {
  return {
    headings: true,
    paragraphs: true,
    sections: true,
    disclosures: true,
    definitionGroups: true,
    images: true,
    text: true,
    ...o,
  };
}

function disclosure(o: Partial<DisclosureObservation> = {}): DisclosureObservation {
  return {
    summaryText: null,
    answerSnippet: null,
    hasOpenAttribute: false,
    order: 0,
    ambiguous: false,
    ...o,
  };
}

function definitionGroup(o: Partial<DefinitionGroupObservation> = {}): DefinitionGroupObservation {
  return { terms: [], definitions: [], order: 0, ambiguous: false, ...o };
}

function cs(o: Partial<ContentSignals> = {}): ContentSignals {
  return {
    contentRegion: 'main',
    regionSelectionMethod: 'main',
    regionCount: 1,
    wordCount: 40,
    paragraphCount: 1,
    listCount: 0,
    listItemCount: 0,
    tableCount: 0,
    headings: [{ level: 2, text: 'Overview' }],
    images: [],
    paragraphs: [],
    sections: [section()],
    extractionComplete: true,
    retrievedAt: FIXED_DATE,
    ...o,
  };
}

function obs(o: Partial<StructuredDataObservation> = {}): StructuredDataObservation {
  return {
    id: 'obs-1',
    format: 'json-ld',
    sourcePageUrl: 'https://example.com/',
    sourceBlockIndex: 0,
    graphScope: 'default',
    types: ['FAQPage'],
    itemId: null,
    identityKind: 'generated-anonymous',
    context: 'https://schema.org',
    properties: [],
    propertyNames: [],
    relationships: [],
    extractionStatus: 'complete',
    extractionMethod: 'json-ld',
    ...o,
  };
}

function sd(
  observations: StructuredDataObservation[],
  limitsReached = false
): StructuredDataResult {
  return {
    observations,
    counts: { 'json-ld': observations.length, microdata: 0, rdfa: 0 },
    limitsReached,
    retrievedAt: FIXED_DATE,
  };
}

function bySuffix(findings: readonly Finding[], suffix: string): Finding | undefined {
  return findings.find((f) => f.id.endsWith(`:${suffix}`));
}

class CountingCrawler implements CrawlProvider {
  calls = 0;
  constructor(private readonly result: CrawlResult) {}
  async crawl(_t: string, _o?: CrawlOptions): Promise<CrawlResult> {
    this.calls += 1;
    return this.result;
  }
}

/* ------------------ aeo-question-answer-structure ------------------ */

describe('aeo-question-answer-structure', () => {
  it('measures explicit question headings with and without following content', () => {
    const p = page({
      contentSignals: cs({
        sections: [
          section({ order: 0, headingText: 'How does it work?', paragraphCount: 1 }),
          section({ order: 1, headingText: 'Why choose it?', paragraphCount: 0, hasFollowingContent: false }),
        ],
      }),
    });
    const f = questionAnswerStructureRule(makeRuleCtx(crawl([p])));
    const explicit = bySuffix(f, 'explicit-questions')!;
    expect(explicit.module).toBe(AEO_MODULE_ID);
    expect(explicit.rule).toBe('aeo-question-answer-structure');
    expect(explicit.measurementState.kind).toBe('measured');
    expect(explicit.evidence!.retrievedAt).toEqual(FIXED_DATE);
    expect(explicit.evidence!.content).toContain('explicitQuestions=2');
    expect(explicit.evidence!.content).toContain('withFollowingContent=1');
    expect(explicit.evidence!.content).toContain('withoutFollowingContent=1');
  });

  it('classifies English interrogative-prefix headings without ? as estimated', () => {
    const p = page({
      documentSignals: signals({ lang: 'en-US' }),
      contentSignals: cs({
        sections: [section({ headingText: 'How to configure caching' })],
      }),
    });
    const f = questionAnswerStructureRule(makeRuleCtx(crawl([p])));
    const heur = bySuffix(f, 'heuristic-questions')!;
    expect(heur.measurementState.kind).toBe('estimated');
    expect(heur.evidence).toBeNull();
    expect(heur.description).toContain('NOT confirmed question intent');
    expect(bySuffix(f, 'explicit-questions')).toBeUndefined();
  });

  it('skips English interrogative-prefix heuristic on non-English or unknown-lang pages', () => {
    const nonEn = page({
      requestedUrl: 'https://example.com/fr',
      finalUrl: 'https://example.com/fr',
      documentSignals: signals({ lang: 'fr' }),
      contentSignals: cs({
        sections: [section({ headingText: 'How to read this' })],
      }),
    });
    const unknown = page({
      requestedUrl: 'https://example.com/u',
      finalUrl: 'https://example.com/u',
      documentSignals: signals({ lang: null }),
      contentSignals: cs({
        sections: [section({ headingText: 'What is here' })],
      }),
    });

    const f = questionAnswerStructureRule(makeRuleCtx(crawl([nonEn, unknown])));
    expect(f.filter((x) => x.id.endsWith(':heuristic-questions'))).toHaveLength(0);
    expect(f.filter((x) => x.id.endsWith(':none'))).toHaveLength(2);
    expect(f[0]!.evidence!.content).toContain('englishPrefixChecked=false');
  });

  it('reports complete absence as measured and missing sections/incomplete extraction as notMeasured', () => {
    const nonePage = page({
      requestedUrl: 'https://example.com/none',
      finalUrl: 'https://example.com/none',
      contentSignals: cs({ sections: [section({ headingText: 'Features' })] }),
    });
    const missingSections = page({
      requestedUrl: 'https://example.com/nosec',
      finalUrl: 'https://example.com/nosec',
      contentSignals: cs({ sections: undefined }),
    });
    const incomplete = page({
      requestedUrl: 'https://example.com/inc',
      finalUrl: 'https://example.com/inc',
      contentSignals: cs({ extractionComplete: false }),
    });

    const f = questionAnswerStructureRule(makeRuleCtx(crawl([nonePage, missingSections, incomplete])));
    expect(f.find((x) => x.url.endsWith('/none'))!.measurementState.kind).toBe('measured');
    expect(f.find((x) => x.url.endsWith('/nosec'))!.measurementState.kind).toBe('notMeasured');
    expect(f.find((x) => x.url.endsWith('/inc'))!.measurementState.kind).toBe('notMeasured');
  });

  it('recognizes explicit question summaries and uses the associated answer snippet', () => {
    const p = page({
      contentSignals: cs({
        sections: [],
        disclosures: [
          disclosure({
            summaryText: 'What is Open SEO?',
            answerSnippet: 'An open-source SEO toolkit.',
            hasOpenAttribute: false,
          }),
        ],
      }),
    });
    const f = questionAnswerStructureRule(makeRuleCtx(crawl([p])));
    const found = bySuffix(f, 'disclosure-questions')!;
    expect(found.measurementState.kind).toBe('measured');
    expect(found.evidence!.content).toContain('disclosureQuestions=1');
    expect(found.evidence!.content).toContain('withAnswerSnippet=1');
    expect(found.evidence!.content).toContain('withoutOpenAttribute=1');
    expect(found.evidence!.content).toContain('What is Open SEO?');
    expect(found.evidence!.content).toContain('An open-source SEO toolkit.');
    expect(found.description).toContain('NOT represented as initially visible content');
    expect(bySuffix(f, 'none')).toBeUndefined();
  });

  it('never classifies arbitrary definition terms as questions', () => {
    const p = page({
      contentSignals: cs({
        sections: [],
        definitionGroups: [definitionGroup({ terms: ['What is it?'], definitions: ['A thing.'] })],
      }),
    });
    const f = questionAnswerStructureRule(makeRuleCtx(crawl([p])));
    expect(bySuffix(f, 'disclosure-questions')).toBeUndefined();
    expect(bySuffix(f, 'explicit-questions')).toBeUndefined();
    expect(bySuffix(f, 'none')!.measurementState.kind).toBe('measured');
  });

  it('marks ambiguous disclosure grouping as notMeasured', () => {
    const p = page({
      contentSignals: cs({
        sections: [],
        disclosures: [disclosure({ summaryText: 'What is it?', ambiguous: true })],
      }),
    });
    const f = questionAnswerStructureRule(makeRuleCtx(crawl([p])));
    expect(bySuffix(f, 'ambiguous-disclosure')!.measurementState.kind).toBe('notMeasured');
    expect(bySuffix(f, 'disclosure-questions')).toBeUndefined();
  });

  it('keeps disclosure questions measurable when only an unrelated image cap was reached', () => {
    const p = page({
      contentSignals: cs({
        sections: [],
        extractionComplete: false,
        extractionCompleteness: flags({ images: false }),
        disclosures: [disclosure({ summaryText: 'What is Open SEO?', answerSnippet: 'A toolkit.' })],
      }),
    });
    const f = questionAnswerStructureRule(makeRuleCtx(crawl([p])));
    expect(bySuffix(f, 'disclosure-questions')!.measurementState.kind).toBe('measured');
    expect(bySuffix(f, 'incomplete')).toBeUndefined();
    expect(bySuffix(f, 'disclosure-incomplete')).toBeUndefined();
  });

  it('measures heading questions independently from incomplete disclosure evidence', () => {
    const p = page({
      contentSignals: cs({
        sections: [section({ headingText: 'How does it work?' })],
        extractionComplete: false,
        extractionCompleteness: flags({ disclosures: false }),
        disclosures: [disclosure({ summaryText: 'What is Open SEO?' })],
      }),
    });
    const f = questionAnswerStructureRule(makeRuleCtx(crawl([p])));
    expect(bySuffix(f, 'disclosure-incomplete')!.measurementState.kind).toBe('notMeasured');
    expect(bySuffix(f, 'disclosure-questions')).toBeUndefined();
    expect(bySuffix(f, 'explicit-questions')!.measurementState.kind).toBe('measured');
  });

  it('marks heading-section evidence incomplete without suppressing complete disclosures', () => {
    const p = page({
      contentSignals: cs({
        sections: [section({ headingText: 'Overview' })],
        extractionComplete: false,
        extractionCompleteness: flags({ headings: false, sections: false }),
        disclosures: [disclosure({ summaryText: 'What is Open SEO?' })],
      }),
    });
    const f = questionAnswerStructureRule(makeRuleCtx(crawl([p])));
    expect(bySuffix(f, 'incomplete')!.measurementState.kind).toBe('notMeasured');
    expect(bySuffix(f, 'explicit-questions')).toBeUndefined();
    expect(bySuffix(f, 'disclosure-questions')!.measurementState.kind).toBe('measured');
  });
});

/* --------------------- aeo-qa-content-alignment --------------------- */

describe('aeo-qa-content-alignment', () => {
  function faqFixture(): StructuredDataObservation[] {
    return [
      obs({
        id: 'faq',
        types: ['FAQPage'],
        properties: [{ name: 'mainEntity', valueKind: 'nested', boundedValue: null, nestedEntityId: 'q1', occurrenceCount: 1 }],
      }),
      obs({
        id: 'q1',
        types: ['Question'],
        properties: [
          { name: 'name', valueKind: 'string', boundedValue: 'What is Open SEO?', occurrenceCount: 1 },
          { name: 'acceptedAnswer', valueKind: 'nested', boundedValue: null, nestedEntityId: 'a1', occurrenceCount: 1 },
        ],
      }),
      obs({
        id: 'a1',
        types: ['Answer'],
        properties: [{ name: 'text', valueKind: 'string', boundedValue: 'An open-source SEO toolkit.', occurrenceCount: 1 }],
      }),
    ];
  }

  it('emits no finding when no FAQPage or QAPage structured data is present', () => {
    const p = page({
      structuredData: sd([obs({ id: 'art', types: ['Article'] })]),
      contentSignals: cs(),
    });
    expect(qaContentAlignmentRule(makeRuleCtx(crawl([p])))).toHaveLength(0);
  });

  it('measures matching FAQPage question and answer in extracted static HTML', () => {
    const p = page({
      structuredData: sd(faqFixture()),
      contentSignals: cs({
        headings: [{ level: 2, text: 'What is Open SEO?' }],
        paragraphs: [
          { fingerprint: 'fp1', snippet: 'An open-source   SEO toolkit.', wordCount: 4, order: 0, extractionMethod: 'content-region' },
        ],
      }),
    });

    const f = qaContentAlignmentRule(makeRuleCtx(crawl([p])));
    expect(f).toHaveLength(1);
    expect(f[0]!.module).toBe(AEO_MODULE_ID);
    expect(f[0]!.measurementState.kind).toBe('measured');
    expect(f[0]!.evidence!.content).toContain('checked=2; matched=2; unmatched=0; unresolved=0');
  });

  it('matches QAPage acceptedAnswer and suggestedAnswer', () => {
    const observations: StructuredDataObservation[] = [
      obs({
        id: 'qa',
        types: ['QAPage'],
        properties: [{ name: 'mainEntity', valueKind: 'nested', boundedValue: null, nestedEntityId: 'q1', occurrenceCount: 1 }],
      }),
      obs({
        id: 'q1',
        types: ['Question'],
        properties: [
          { name: 'name', valueKind: 'string', boundedValue: 'How to install?', occurrenceCount: 1 },
          { name: 'acceptedAnswer', valueKind: 'nested', boundedValue: null, nestedEntityId: 'a1', occurrenceCount: 1 },
          { name: 'suggestedAnswer', valueKind: 'nested', boundedValue: null, nestedEntityId: 'a2', occurrenceCount: 1 },
        ],
      }),
      obs({
        id: 'a1',
        types: ['Answer'],
        properties: [{ name: 'text', valueKind: 'string', boundedValue: 'Run npm install.', occurrenceCount: 1 }],
      }),
      obs({
        id: 'a2',
        types: ['Answer'],
        properties: [{ name: 'text', valueKind: 'string', boundedValue: 'Use pnpm add.', occurrenceCount: 1 }],
      }),
    ];
    const p = page({
      structuredData: sd(observations),
      contentSignals: cs({
        sections: [
          section({ headingText: 'How to install?', leadParagraphSnippet: 'Run npm install. Or Use pnpm add.' }),
        ],
      }),
    });

    const f = qaContentAlignmentRule(makeRuleCtx(crawl([p])));
    expect(f[0]!.measurementState.kind).toBe('measured');
    expect(f[0]!.evidence!.content).toContain('checked=3; matched=3');
  });

  it('isolates across format and graphScope and never calls mismatches spam or hidden content', () => {
    const crossScope = faqFixture().map((o) =>
      o.id === 'a1' ? { ...o, graphScope: 'other-scope' } : o
    );
    const crossFormat = faqFixture().map((o) =>
      o.id === 'q1' ? { ...o, format: 'microdata' as const } : o
    );
    const p1 = page({
      requestedUrl: 'https://example.com/scope',
      finalUrl: 'https://example.com/scope',
      structuredData: sd(crossScope),
      contentSignals: cs({
        headings: [{ level: 2, text: 'What is Open SEO?' }],
        paragraphs: [{ fingerprint: 'fp', snippet: 'An open-source SEO toolkit.', wordCount: 4, order: 0, extractionMethod: 'content-region' }],
      }),
    });
    const p2 = page({
      requestedUrl: 'https://example.com/format',
      finalUrl: 'https://example.com/format',
      structuredData: sd(crossFormat),
      contentSignals: cs(),
    });

    const f = qaContentAlignmentRule(makeRuleCtx(crawl([p1, p2])));
    for (const item of f) {
      expect(item.measurementState.kind).toBe('notMeasured');
      expect(item.evidence).toBeNull();
      expect(item.description).toContain('does NOT prove hidden, spam, or deceptive markup');
    }
  });

  it('marks unmatched, truncated SD, incomplete content, and >512-char values as notMeasured', () => {
    const longAnswer = 'word '.repeat(120).trim(); // > 512 chars
    const longFixture = faqFixture().map((o) =>
      o.id === 'a1'
        ? { ...o, properties: [{ name: 'text', valueKind: 'string' as const, boundedValue: longAnswer, nestedEntityId: null, occurrenceCount: 1 }] }
        : o
    );

    const pUnmatched = page({
      requestedUrl: 'https://example.com/unmatched',
      finalUrl: 'https://example.com/unmatched',
      structuredData: sd(faqFixture()),
      contentSignals: cs({ headings: [{ level: 2, text: 'Different' }], paragraphs: [] }),
    });
    const pSdLimit = page({
      requestedUrl: 'https://example.com/sdlimit',
      finalUrl: 'https://example.com/sdlimit',
      structuredData: sd(faqFixture(), true),
      contentSignals: cs({
        headings: [{ level: 2, text: 'What is Open SEO?' }],
        paragraphs: [{ fingerprint: 'fp', snippet: 'An open-source SEO toolkit.', wordCount: 4, order: 0, extractionMethod: 'content-region' }],
      }),
    });
    const pContentInc = page({
      requestedUrl: 'https://example.com/cinc',
      finalUrl: 'https://example.com/cinc',
      structuredData: sd(faqFixture()),
      contentSignals: cs({
        extractionComplete: false,
        headings: [{ level: 2, text: 'What is Open SEO?' }],
        paragraphs: [{ fingerprint: 'fp', snippet: 'An open-source SEO toolkit.', wordCount: 4, order: 0, extractionMethod: 'content-region' }],
      }),
    });
    const pLong = page({
      requestedUrl: 'https://example.com/long',
      finalUrl: 'https://example.com/long',
      structuredData: sd(longFixture),
      contentSignals: cs({
        headings: [{ level: 2, text: 'What is Open SEO?' }],
        paragraphs: [{ fingerprint: 'fp', snippet: longAnswer.slice(0, 512), wordCount: 100, order: 0, extractionMethod: 'content-region' }],
      }),
    });

    const f = qaContentAlignmentRule(makeRuleCtx(crawl([pUnmatched, pSdLimit, pContentInc, pLong])));
    expect(f).toHaveLength(4);
    for (const item of f) {
      expect(item.measurementState.kind).toBe('notMeasured');
      expect(item.evidence).toBeNull();
    }
    expect(f.find((x) => x.url.endsWith('/long'))!.description).toContain('512-character snippet limit');
  });

  it('matches FAQPage question and answer through <details>/<summary> content', () => {
    const p = page({
      structuredData: sd(faqFixture()),
      contentSignals: cs({
        headings: [],
        paragraphs: [],
        sections: [],
        disclosures: [
          disclosure({
            summaryText: 'What is Open SEO?',
            answerSnippet: 'An open-source SEO toolkit.',
          }),
        ],
      }),
    });
    const f = qaContentAlignmentRule(makeRuleCtx(crawl([p])));
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('measured');
    expect(f[0]!.evidence!.content).toContain('checked=2; matched=2; unmatched=0; unresolved=0');
  });

  it('matches structured data against definition terms and associated definitions', () => {
    const p = page({
      structuredData: sd(faqFixture()),
      contentSignals: cs({
        headings: [],
        paragraphs: [],
        sections: [],
        definitionGroups: [
          definitionGroup({
            terms: ['What is Open SEO?'],
            definitions: ['An open-source SEO toolkit.'],
          }),
        ],
      }),
    });
    const f = qaContentAlignmentRule(makeRuleCtx(crawl([p])));
    expect(f[0]!.measurementState.kind).toBe('measured');
    expect(f[0]!.evidence!.content).toContain('checked=2; matched=2');
  });

  it('reports unmatched bounded disclosure/definition content as notMeasured without spam claims', () => {
    const p = page({
      structuredData: sd(faqFixture()),
      contentSignals: cs({
        headings: [],
        paragraphs: [],
        sections: [],
        disclosures: [disclosure({ summaryText: 'Something else?', answerSnippet: 'Unrelated.' })],
        definitionGroups: [definitionGroup({ terms: ['Other'], definitions: ['Different.'] })],
      }),
    });
    const f = qaContentAlignmentRule(makeRuleCtx(crawl([p])));
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
    expect(f[0]!.evidence).toBeNull();
    expect(f[0]!.description).toContain('does NOT prove hidden, spam, or deceptive markup');
  });

  it('reports ambiguous extraction as notMeasured even when text would otherwise match', () => {
    const p = page({
      structuredData: sd(faqFixture()),
      contentSignals: cs({
        headings: [{ level: 2, text: 'What is Open SEO?' }],
        paragraphs: [
          { fingerprint: 'fp', snippet: 'An open-source SEO toolkit.', wordCount: 4, order: 0, extractionMethod: 'content-region' },
        ],
        definitionGroups: [definitionGroup({ terms: ['Unpaired'], ambiguous: true })],
      }),
    });
    const f = qaContentAlignmentRule(makeRuleCtx(crawl([p])));
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
    expect(f[0]!.evidence).toBeNull();
    expect(f[0]!.measurementState).toMatchObject({
      kind: 'notMeasured',
      reason: expect.stringContaining('ambiguous definition group'),
    });
  });

  it('reports a confirmed match from available evidence when only images were capped', () => {
    const p = page({
      structuredData: sd(faqFixture()),
      contentSignals: cs({
        headings: [{ level: 2, text: 'What is Open SEO?' }],
        paragraphs: [
          { fingerprint: 'fp', snippet: 'An open-source SEO toolkit.', wordCount: 4, order: 0, extractionMethod: 'content-region' },
        ],
        sections: [],
        extractionComplete: false,
        extractionCompleteness: flags({ images: false }),
      }),
    });
    const f = qaContentAlignmentRule(makeRuleCtx(crawl([p])));
    expect(f[0]!.measurementState.kind).toBe('measured');
    expect(f[0]!.evidence!.content).toContain('checked=2; matched=2; unmatched=0; unresolved=0');
    expect(f[0]!.evidence!.content).toContain('corpusIncomplete=none');
  });

  it('keeps an unmatched result notMeasured when relevant corpus evidence is incomplete', () => {
    const p = page({
      structuredData: sd(faqFixture()),
      contentSignals: cs({
        headings: [],
        paragraphs: [],
        sections: [],
        extractionComplete: false,
        extractionCompleteness: flags({ disclosures: false }),
        disclosures: [disclosure({ summaryText: 'Unrelated question?' })],
      }),
    });
    const f = qaContentAlignmentRule(makeRuleCtx(crawl([p])));
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
    expect(f[0]!.measurementState).toMatchObject({
      kind: 'notMeasured',
      reason: expect.stringContaining('corpus source(s) were incomplete: disclosures'),
    });
  });

  it('retains conservative behavior for legacy signals without scoped flags', () => {
    const p = page({
      structuredData: sd(faqFixture()),
      contentSignals: cs({
        headings: [{ level: 2, text: 'What is Open SEO?' }],
        paragraphs: [
          { fingerprint: 'fp', snippet: 'An open-source SEO toolkit.', wordCount: 4, order: 0, extractionMethod: 'content-region' },
        ],
        extractionComplete: false,
      }),
    });
    const f = qaContentAlignmentRule(makeRuleCtx(crawl([p])));
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
  });
});

/* ------------------- aeo-direct-answer-structure ------------------- */

describe('aeo-direct-answer-structure', () => {
  it('measures semantic sections, lead paragraphs, lists, tables, and heading-only sections', () => {
    const p = page({
      contentSignals: cs({
        contentRegion: 'article',
        regionSelectionMethod: 'article',
        paragraphCount: 3,
        listCount: 2,
        tableCount: 1,
        sections: [
          section({ order: 0, headingText: 'Intro', paragraphCount: 2, listCount: 1 }),
          section({ order: 1, headingText: 'Data', paragraphCount: 0, tableCount: 1, leadParagraphSnippet: null }),
          section({ order: 2, headingText: 'Divider', paragraphCount: 0, hasFollowingContent: false }),
        ],
      }),
    });

    const f = directAnswerStructureRule(makeRuleCtx(crawl([p])));
    const summary = bySuffix(f, 'summary')!;
    const headingOnly = bySuffix(f, 'heading-only-sections')!;

    expect(summary.module).toBe(AEO_MODULE_ID);
    expect(summary.measurementState.kind).toBe('measured');
    expect(summary.evidence!.content).toContain('sections=3; withFollowingContent=2; headingOnly=1');
    expect(summary.evidence!.content).toContain('withLeadParagraph=1; sectionsWithLists=1; sectionsWithTables=1');
    expect(summary.description).toContain('No universal word-count threshold applies');
    expect(summary.description).toContain('do NOT predict featured snippets');

    expect(headingOnly.measurementState.kind).toBe('measured');
    expect(headingOnly.severity).toBe('info');
    expect(headingOnly.description).toContain('NOT a confirmed content defect');
  });

  it('flags body-fallback clearly and marks missing/incomplete sections as notMeasured', () => {
    const bodyFallback = page({
      requestedUrl: 'https://example.com/bf',
      finalUrl: 'https://example.com/bf',
      contentSignals: cs({ contentRegion: 'body', regionSelectionMethod: 'body-fallback', regionCount: 0 }),
    });
    const missingSec = page({
      requestedUrl: 'https://example.com/ms',
      finalUrl: 'https://example.com/ms',
      contentSignals: cs({ sections: undefined }),
    });
    const incomplete = page({
      requestedUrl: 'https://example.com/inc',
      finalUrl: 'https://example.com/inc',
      contentSignals: cs({ extractionComplete: false }),
    });

    const f = directAnswerStructureRule(makeRuleCtx(crawl([bodyFallback, missingSec, incomplete])));
    expect(f.find((x) => x.url.endsWith('/bf'))!.description).toContain('NOT confirmed semantic main content');
    expect(f.find((x) => x.url.endsWith('/ms'))!.measurementState.kind).toBe('notMeasured');
    expect(f.find((x) => x.url.endsWith('/inc'))!.measurementState.kind).toBe('notMeasured');
  });

  it('reports disclosure and definition answer formats without visibility or quality claims', () => {
    const p = page({
      contentSignals: cs({
        disclosures: [
          disclosure({
            summaryText: 'What is Open SEO?',
            answerSnippet: 'An open-source SEO toolkit.',
            hasOpenAttribute: false,
          }),
        ],
        definitionGroups: [definitionGroup({ terms: ['Open SEO'], definitions: ['A toolkit.'] })],
      }),
    });
    const f = directAnswerStructureRule(makeRuleCtx(crawl([p])));
    const formats = bySuffix(f, 'disclosure-definition-formats')!;
    expect(formats.measurementState.kind).toBe('measured');
    expect(formats.evidence!.content).toContain('disclosures=1; collapsed=1; definitionGroups=1');
    expect(formats.description).toContain('NOT represented as initially visible content');
    expect(formats.description).toContain('no subjective answer-quality scores');
    const summary = bySuffix(f, 'summary')!;
    expect(summary.evidence!.content).toContain('definitionGroups=1');
  });

  it('keeps both measurements when only an unrelated image cap was reached', () => {
    const p = page({
      contentSignals: cs({
        extractionComplete: false,
        extractionCompleteness: flags({ images: false }),
        disclosures: [disclosure({ summaryText: 'Q?' })],
        definitionGroups: [definitionGroup({ terms: ['T'], definitions: ['D'] })],
      }),
    });
    const f = directAnswerStructureRule(makeRuleCtx(crawl([p])));
    expect(bySuffix(f, 'summary')!.measurementState.kind).toBe('measured');
    expect(bySuffix(f, 'disclosure-definition-formats')!.measurementState.kind).toBe('measured');
  });

  it('suppresses only the section measurement when section evidence is incomplete', () => {
    const p = page({
      contentSignals: cs({
        extractionComplete: false,
        extractionCompleteness: flags({ headings: false, sections: false }),
        disclosures: [disclosure({ summaryText: 'Q?' })],
        definitionGroups: [definitionGroup({ terms: ['T'], definitions: ['D'] })],
      }),
    });
    const f = directAnswerStructureRule(makeRuleCtx(crawl([p])));
    expect(bySuffix(f, 'incomplete')!.measurementState.kind).toBe('notMeasured');
    expect(bySuffix(f, 'summary')).toBeUndefined();
    expect(bySuffix(f, 'disclosure-definition-formats')!.measurementState.kind).toBe('measured');
  });

  it('suppresses only the format measurement when disclosure/definition evidence is incomplete', () => {
    const p = page({
      contentSignals: cs({
        extractionComplete: false,
        extractionCompleteness: flags({ disclosures: false }),
        disclosures: [disclosure({ summaryText: 'Q?' })],
        definitionGroups: [definitionGroup({ terms: ['T'], definitions: ['D'] })],
      }),
    });
    const f = directAnswerStructureRule(makeRuleCtx(crawl([p])));
    expect(bySuffix(f, 'formats-incomplete')!.measurementState.kind).toBe('notMeasured');
    expect(bySuffix(f, 'disclosure-definition-formats')).toBeUndefined();
    expect(bySuffix(f, 'summary')!.measurementState.kind).toBe('measured');
    expect(bySuffix(f, 'summary')!.evidence!.content).toContain('formats=notMeasured');
  });
});

/* --------------------------- integration --------------------------- */

describe('TechnicalSeoAuditModule AEO integration', () => {
  it('runs one crawl, keeps Technical SEO and GEO intact, emits unique deterministic AEO findings', async () => {
    const rich = crawl(
      [
        page({
          documentSignals: signals({ title: null, lang: 'en' }),
          contentSignals: cs({
            headings: [{ level: 2, text: 'How does it work?' }],
            sections: [section({ headingText: 'How does it work?', listCount: 1 })],
            disclosures: [
              disclosure({ summaryText: 'What is Open SEO?', answerSnippet: 'An open-source SEO toolkit.' }),
            ],
            definitionGroups: [definitionGroup({ terms: ['Open SEO'], definitions: ['A toolkit.'] })],
          }),
        }),
      ],
      { finishedAt: FIXED_DATE }
    );
    const fake = new CountingCrawler(rich);
    const mod = new TechnicalSeoAuditModule(fake);
    const result = await mod.execute(target, makeContext());

    expect(fake.calls).toBe(1);
    expect(result.module).toBe('technical-seo');
    expect(result.status).toBe('completed');

    expect(byRule(result.findings, 'missing-title')).toHaveLength(1);
    expect(result.findings.some((f) => f.module === 'geo')).toBe(true);

    const aeo = result.findings.filter((f) => f.module === AEO_MODULE_ID);
    expect(aeo.length).toBeGreaterThan(0);
    expect(aeo.some((f) => f.rule === 'aeo-question-answer-structure')).toBe(true);
    expect(aeo.some((f) => f.rule === 'aeo-direct-answer-structure')).toBe(true);
    expect(aeo.some((f) => f.id.endsWith(':disclosure-questions'))).toBe(true);
    expect(aeo.some((f) => f.id.endsWith(':disclosure-definition-formats'))).toBe(true);

    const ids = result.findings.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('preserves rule-error isolation and cancellation behavior', async () => {
    const throwing: SiteRule = () => {
      throw new Error('aeo sibling boom');
    };
    const controller = new AbortController();
    controller.abort();
    const fake = new CountingCrawler(
      crawl([page({ contentSignals: cs() })], { status: 'cancelled', finishedAt: FIXED_DATE })
    );
    const mod = new TechnicalSeoAuditModule(fake, {
      siteRules: [throwing, ...AEO_SITE_RULES],
    });
    const result = await mod.execute(target, makeContext(controller.signal));

    expect(fake.calls).toBe(1);
    expect(result.status).toBe('cancelled');
    expect(result.findings.some((f) => f.module === AEO_MODULE_ID)).toBe(true);
  });
});
