/**
 * Structured data diagnostics tests + integration.
 */
import { describe, it, expect } from 'vitest';
import type { StructuredDataObservation, StructuredDataResult, CrawlResult } from '@open-seo-agent-kit/crawler';
import type { AuditContext, AuditTarget } from '@open-seo-agent-kit/core';
import {
  structuredDataInventoryRule,
  jsonLdSyntaxRule,
  entityStructureRule,
  duplicateIdentityRule,
  legacyVocabularyRule,
} from '../../src/structured-data/index.js';
import { TechnicalSeoAuditModule, type CrawlProvider } from '../../src/technical/technical-audit.js';
import { page, signals, crawl, ctx, byRule } from '../technical/helpers.js';

const obs = (o: Partial<StructuredDataObservation> = {}): StructuredDataObservation => ({
  id: 'o1',
  format: 'json-ld',
  sourcePageUrl: 'https://example.com/',
  sourceBlockIndex: 0,
  graphScope: 'block0',
  types: ['Article'],
  itemId: null,
  identityKind: 'generated-anonymous',
  context: 'https://schema.org',
  properties: [],
  propertyNames: [],
  relationships: [],
  extractionStatus: 'complete',
  extractionMethod: 'json-ld-json-parse',
  ...o,
});

const sd = (observations: StructuredDataObservation[], o: Partial<StructuredDataResult> = {}): StructuredDataResult => {
  const counts = { 'json-ld': 0, microdata: 0, rdfa: 0 };
  for (const x of observations) counts[x.format] += 1;
  return { observations, counts, limitsReached: false, retrievedAt: new Date('2026-01-01'), ...o };
};

const p = (observations: StructuredDataObservation[], o: Partial<StructuredDataResult> = {}) =>
  page({ structuredData: sd(observations, o) });

describe('structured data diagnostics', () => {
  it('inventory reports formats and types', () => {
    const f = structuredDataInventoryRule(ctx(crawl([p([obs(), obs({ format: 'microdata', types: ['https://schema.org/Product'] })])])));
    expect(byRule(f, 'structured-data-inventory')[0]!.evidence!.content).toContain('json-ld=1');
  });
  it('missing structured data is informational, not an error', () => {
    const f = byRule(structuredDataInventoryRule(ctx(crawl([p([])]))), 'no-structured-data');
    expect(f[0]!.severity).toBe('info');
  });
  it('invalid JSON-LD block', () => {
    const f = byRule(jsonLdSyntaxRule(ctx(crawl([p([obs({ extractionStatus: 'invalid', truncationReason: 'invalid-json' })])]))), 'invalid-json-ld');
    expect(f).toHaveLength(1);
  });
  it('missing type', () => {
    expect(byRule(entityStructureRule(ctx(crawl([p([obs({ types: [] })])]))), 'missing-type')).toHaveLength(1);
  });
  it('unfamiliar type is not labeled invalid', () => {
    const f = entityStructureRule(ctx(crawl([p([obs({ types: ['https://custom.example/Thing'] })])]))); 
    expect(byRule(f, 'missing-type')).toHaveLength(0);
  });
  const prop = (name: string, value: string) => ({ name, valueKind: 'string' as const, boundedValue: value, nestedEntityId: null, occurrenceCount: 1 });

  it('repeated identical @id declarations are merged (not invalid)', () => {
    const a = obs({ itemId: '#x', propertyNames: ['name'], properties: [prop('name', 'A')] });
    const b = obs({ id: 'o2', itemId: '#x', propertyNames: ['name'], properties: [prop('name', 'A')] });
    const f = byRule(duplicateIdentityRule(ctx(crawl([p([a, b])]))), 'merged-node-descriptions');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });

  it('same @id split across descriptions combines properties (no conflict)', () => {
    const a = obs({ itemId: '#x', propertyNames: ['name'], properties: [prop('name', 'A')] });
    const b = obs({ id: 'o2', itemId: '#x', propertyNames: ['url'], properties: [prop('url', 'https://x/')] });
    const c = ctx(crawl([p([a, b])]));
    const f = duplicateIdentityRule(c);
    expect(byRule(f, 'conflicting-entity-definition')).toHaveLength(0);
    const merged = byRule(f, 'merged-node-descriptions')[0]!;
    expect(merged.evidence!.content).toContain('name');
    expect(merged.evidence!.content).toContain('url');
  });

  it('@id-only reference followed by a full description merges', () => {
    const a = obs({ itemId: '#x' });
    const b = obs({ id: 'o2', itemId: '#x', propertyNames: ['name'], properties: [prop('name', 'A')] });
    expect(byRule(duplicateIdentityRule(ctx(crawl([p([a, b])]))), 'merged-node-descriptions')).toHaveLength(1);
  });

  it('multiple values for one property are preserved across descriptions', () => {
    const a = obs({ itemId: '#x', propertyNames: ['image'], properties: [prop('image', 'a.png')] });
    const b = obs({ id: 'o2', itemId: '#x', propertyNames: ['image'], properties: [prop('image', 'b.png')] });
    const c = ctx(crawl([p([a, b])]));
    const merged = byRule(duplicateIdentityRule(c), 'merged-node-descriptions')[0]!;
    expect(merged.evidence!.content).toContain('image');
  });

  it('repeated references without a description are informational', () => {
    const a = obs({ itemId: '#x' });
    const b = obs({ id: 'o2', itemId: '#x' });
    expect(byRule(duplicateIdentityRule(ctx(crawl([p([a, b])]))), 'node-reference')).toHaveLength(1);
  });

  it('descriptions across separate graph scopes are not merged', () => {
    const a = obs({ itemId: '#x', graphScope: 'block0', propertyNames: ['name'], properties: [prop('name', 'A')] });
    const b = obs({ id: 'o2', itemId: '#x', graphScope: 'block1', propertyNames: ['name'], properties: [prop('name', 'B')] });
    const f = duplicateIdentityRule(ctx(crawl([p([a, b])])));
    expect(byRule(f, 'merged-node-descriptions')).toHaveLength(0);
    expect(byRule(f, 'cross-scope-entity-reference')).toHaveLength(1);
  });

  it('merges descriptions in the default graph', () => {
    const a = obs({ itemId: '#x', graphScope: 'block0:default', propertyNames: ['name'], properties: [prop('name', 'A')] });
    const b = obs({ id: 'o2', itemId: '#x', graphScope: 'block0:default', propertyNames: ['url'], properties: [prop('url', 'u')] });
    expect(byRule(duplicateIdentityRule(ctx(crawl([p([a, b])]))), 'merged-node-descriptions')).toHaveLength(1);
  });

  it('merges descriptions in the same named graph', () => {
    const a = obs({ itemId: '#x', graphScope: 'block0:graph:G', propertyNames: ['name'], properties: [prop('name', 'A')] });
    const b = obs({ id: 'o2', itemId: '#x', graphScope: 'block0:graph:G', propertyNames: ['url'], properties: [prop('url', 'u')] });
    expect(byRule(duplicateIdentityRule(ctx(crawl([p([a, b])]))), 'merged-node-descriptions')).toHaveLength(1);
  });

  it('does not merge the same @id across two named graphs', () => {
    const a = obs({ itemId: '#x', graphScope: 'block0:graph:G1', propertyNames: ['name'], properties: [prop('name', 'A')] });
    const b = obs({ id: 'o2', itemId: '#x', graphScope: 'block0:graph:G2', propertyNames: ['name'], properties: [prop('name', 'B')] });
    const f = duplicateIdentityRule(ctx(crawl([p([a, b])])));
    expect(byRule(f, 'merged-node-descriptions')).toHaveLength(0);
    expect(byRule(f, 'cross-scope-entity-reference')).toHaveLength(1);
  });

  it('unresolved compact identifiers are marked notMeasured', () => {
    const a = obs({ itemId: '#x', context: 'https://custom.example/', propertyNames: ['ex:name'], properties: [prop('ex:name', 'A')] });
    const b = obs({ id: 'o2', itemId: '#x', context: 'https://custom.example/', propertyNames: ['ex:url'], properties: [prop('ex:url', 'B')] });
    const merged = byRule(duplicateIdentityRule(ctx(crawl([p([a, b])]))), 'merged-node-descriptions')[0]!;
    expect(merged.measurementState.kind).toBe('notMeasured');
  });

  it('keeps JSON-LD, Microdata and RDFa separate', () => {
    const a = obs({ format: 'json-ld', itemId: '#x', propertyNames: ['name'], properties: [prop('name', 'A')] });
    const b = obs({ id: 'o2', format: 'microdata', graphScope: 'document', itemId: '#x', propertyNames: ['name'], properties: [prop('name', 'B')] });
    const f = duplicateIdentityRule(ctx(crawl([p([a, b])])));
    expect(byRule(f, 'merged-node-descriptions')).toHaveLength(0);
    expect(byRule(f, 'cross-scope-entity-reference')).toHaveLength(0);
  });
  it('legacy data-vocabulary.org is reported as legacy (not invalid)', () => {
    const f = byRule(legacyVocabularyRule(ctx(crawl([p([obs({ format: 'microdata', types: ['https://data-vocabulary.org/Breadcrumb'] })])]))), 'legacy-data-vocabulary');
    expect(f).toHaveLength(1);
    expect(f[0]!.description).toMatch(/no longer eligible/i);
  });
  it('custom vocabulary is identified, not invalid', () => {
    expect(byRule(legacyVocabularyRule(ctx(crawl([p([obs({ types: ['https://custom.example/Foo'] })])]))), 'custom-vocabulary')).toHaveLength(1);
  });
  it('partial extraction is notMeasured', () => {
    const f = byRule(entityStructureRule(ctx(crawl([p([obs({ extractionStatus: 'partial', truncationReason: 'depth' })])]))), 'extraction-partial');
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
  });
});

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
  it('one crawl, preserves technical findings, deterministic, no duplicate ids', async () => {
    const result = crawl([page({ requestedUrl: 'https://example.com/', finalUrl: 'https://example.com/', documentSignals: signals({ title: null }), structuredData: sd([obs()]) })]);
    const fake = new CountingCrawler(result);
    const mod = new TechnicalSeoAuditModule(fake);
    const r = await mod.execute(target, context());

    expect(fake.calls).toBe(1);
    const rules = r.findings.map((f) => f.rule);
    expect(rules).toContain('missing-title');
    expect(rules).toContain('structured-data-inventory');
    const ids = r.findings.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('is deterministic', async () => {
    const build = () =>
      new TechnicalSeoAuditModule(
        new CountingCrawler(crawl([page({ requestedUrl: 'https://example.com/', finalUrl: 'https://example.com/', structuredData: sd([obs()]) })]))
      );
    const a = await build().execute(target, context());
    const b = await build().execute(target, context());
    expect(a.findings.map((f) => f.id)).toEqual(b.findings.map((f) => f.id));
  });
});
