/**
 * Schema.org vocabulary validation tests (offline pinned registry).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import type { StructuredDataObservation, StructuredDataResult, CrawlResult } from '@open-seo-agent-kit/crawler';
import type { AuditContext, AuditTarget } from '@open-seo-agent-kit/core';
import registryDataJson from '../../src/structured-data/vocabulary/registry-data.json';
import registryMetadataJson from '../../src/structured-data/vocabulary/registry-metadata.json';
import {
  VocabularyRegistry,
  VocabularyRegistryError,
  validateRegistryData,
  DEFAULT_REGISTRY,
} from '../../src/structured-data/vocabulary/registry.js';
import type { RegistryData, RegistryFile } from '../../src/structured-data/vocabulary/vocabulary-types.js';
import {
  resolveTerm,
  contextIsSchemaOrg,
} from '../../src/structured-data/vocabulary/vocabulary-types.js';
import { validateSchemaVocabulary } from '../../src/structured-data/vocabulary/schema-validator.js';
import { schemaVocabularyRule } from '../../src/structured-data/index.js';
import { TechnicalSeoAuditModule, type CrawlProvider } from '../../src/technical/technical-audit.js';
import { page, signals, crawl, ctx, byRule } from '../technical/helpers.js';

const prop = (
  name: string,
  value: string | null = 'v',
  o: Partial<StructuredDataObservation['properties'][number]> = {}
) => ({
  name,
  valueKind: 'string' as const,
  boundedValue: value,
  nestedEntityId: null,
  occurrenceCount: 1,
  ...o,
});

const obs = (o: Partial<StructuredDataObservation> = {}): StructuredDataObservation => ({
  id: 'o1',
  format: 'json-ld',
  sourcePageUrl: 'https://example.com/',
  sourceBlockIndex: 0,
  graphScope: 'block0:default',
  types: ['Article'],
  itemId: null,
  context: 'https://schema.org',
  properties: [],
  propertyNames: [],
  relationships: [],
  extractionStatus: 'complete',
  extractionMethod: 'json-ld-json-parse',
  ...o,
});

const sd = (observations: StructuredDataObservation[]): StructuredDataResult => {
  const counts = { 'json-ld': 0, microdata: 0, rdfa: 0 };
  for (const x of observations) counts[x.format] += 1;
  return { observations, counts, limitsReached: false, retrievedAt: new Date('2026-01-01') };
};

const p = (observations: StructuredDataObservation[]) => page({ structuredData: sd(observations) });

const emptyData: RegistryData = {
  types: {},
  properties: {},
  enumerations: {},
  retiredTypes: [],
  retiredProperties: [],
};

const makeRegistry = (o: Partial<RegistryData> = {}): VocabularyRegistry =>
  VocabularyRegistry.fromJson({
    ...emptyData,
    ...o,
    metadata: DEFAULT_REGISTRY.metadata,
  } as RegistryFile);

describe('registry metadata', () => {
  it('pins the vocabulary version, release, license and attribution', () => {
    expect(DEFAULT_REGISTRY.metadata.version).toBe('30.1');
    expect(DEFAULT_REGISTRY.metadata.releaseDate).toBe('2026-09-16');
    expect(DEFAULT_REGISTRY.metadata.license).toBe('CC BY-SA 3.0');
    expect(DEFAULT_REGISTRY.metadata.attribution).toMatch(/Schema\.org/);
    expect(DEFAULT_REGISTRY.metadata.coverage).toBe('full');
  });

  it('records source checksums and computed counts', () => {
    expect(DEFAULT_REGISTRY.metadata.sourceChecksums?.current).toMatch(/^[0-9A-F]{64}$/);
    expect(DEFAULT_REGISTRY.metadata.sourceChecksums?.all).toMatch(/^[0-9A-F]{64}$/);
    expect(DEFAULT_REGISTRY.metadata.totalCurrentTypes).toBeGreaterThan(1000);
    expect(DEFAULT_REGISTRY.metadata.totalCurrentProperties).toBeGreaterThan(1500);
    expect(DEFAULT_REGISTRY.metadata.totalEnumerationTypes).toBeGreaterThan(50);
    expect(DEFAULT_REGISTRY.metadata.totalEnumerationValues).toBeGreaterThan(400);
    expect(DEFAULT_REGISTRY.metadata.unsupportedSourceTerms).toBe(0);
  });

  it('rejects malformed registry data', () => {
    expect(() => validateRegistryData({})).toThrow(VocabularyRegistryError);
    expect(() =>
      VocabularyRegistry.fromJson({ ...emptyData, metadata: {}, types: {} })
    ).toThrow(/metadata/i);
    expect(() =>
      VocabularyRegistry.fromJson({
        ...emptyData,
        metadata: DEFAULT_REGISTRY.metadata,
        types: { Broken: {} },
      })
    ).toThrow(/malformed/i);
  });

  it('distinguishes current, retired and unknown terms', () => {
    expect(DEFAULT_REGISTRY.lookupType('Article').status).toBe('active');
    expect(DEFAULT_REGISTRY.lookupType('StupidType').status).toBe('retired');
    expect(DEFAULT_REGISTRY.lookupType('NoSuchTerm').status).toBe('unknown');
    expect(DEFAULT_REGISTRY.lookupProperty('name').status).toBe('active');
    expect(DEFAULT_REGISTRY.lookupProperty('stupidProperty').status).toBe('retired');
    expect(DEFAULT_REGISTRY.lookupProperty('nope')).toMatchObject({ status: 'unknown' });
  });

  it('exposes enumeration values (including as valid types)', () => {
    expect(DEFAULT_REGISTRY.getEnumerationValues('ItemAvailability')).toContain('InStock');
    expect(DEFAULT_REGISTRY.lookupType('InStock').status).toBe('active');
    expect(DEFAULT_REGISTRY.isSubtypeOf('InStock', 'ItemAvailability')).toBe(true);
    expect(DEFAULT_REGISTRY.isSubtypeOf('InStock', 'Enumeration')).toBe(true);
  });
});

describe('complete official vocabulary', () => {
  const types = [
    'Thing', 'Person', 'Organization', 'LocalBusiness', 'Product', 'Article',
    'NewsArticle', 'WebPage', 'WebSite', 'BreadcrumbList', 'FAQPage', 'Event',
    'Recipe', 'Review', 'Offer',
  ];
  const properties = [
    'name', 'url', 'image', 'author', 'publisher', 'datePublished', 'dateModified',
    'headline', 'description', 'mainEntity', 'itemListElement', 'offers',
  ];

  it('resolves all representative official types', () => {
    for (const t of types) expect(DEFAULT_REGISTRY.lookupType(t).status).toBe('active');
  });

  it('resolves all representative official properties', () => {
    for (const p of properties) expect(DEFAULT_REGISTRY.lookupProperty(p).status).toBe('active');
  });

  it('preserves multiple inheritance (LocalBusiness -> Organization + Place)', () => {
    const def = DEFAULT_REGISTRY.lookupType('LocalBusiness');
    expect(def.status).toBe('active');
    if (def.status === 'active') {
      expect(def.def.parents).toEqual(expect.arrayContaining(['Organization', 'Place']));
    }
    expect(DEFAULT_REGISTRY.isSubtypeOf('LocalBusiness', 'Organization')).toBe(true);
    expect(DEFAULT_REGISTRY.isSubtypeOf('LocalBusiness', 'Place')).toBe(true);
  });

  it('preserves full domainIncludes and rangeIncludes', () => {
    const author = DEFAULT_REGISTRY.lookupProperty('author');
    expect(author.status).toBe('active');
    if (author.status === 'active') {
      expect(author.def.domainIncludes).toEqual(expect.arrayContaining(['CreativeWork', 'Rating']));
      expect(author.def.rangeIncludes).toEqual(expect.arrayContaining(['Organization', 'Person']));
    }
    const offers = DEFAULT_REGISTRY.lookupProperty('offers');
    if (offers.status === 'active') {
      expect(offers.def.domainIncludes).toEqual(expect.arrayContaining(['Product', 'Event', 'CreativeWork']));
      expect(offers.def.rangeIncludes).toEqual(expect.arrayContaining(['Demand', 'Offer']));
    }
  });

  it('records official replacement relationships', () => {
    const season = DEFAULT_REGISTRY.lookupType('Season');
    expect(season.status).toBe('active');
    if (season.status === 'active') expect(season.def.supersededBy).toBe('CreativeWorkSeason');
  });
});

describe('inheritance', () => {
  it('resolves single and multiple inheritance', () => {
    expect([...DEFAULT_REGISTRY.ancestors('NewsArticle').ancestors]).toEqual(
      expect.arrayContaining(['Article', 'CreativeWork', 'Thing'])
    );
    const reg = makeRegistry({
      types: {
        Thing: { parents: [] },
        A: { parents: ['Thing'] },
        B: { parents: ['Thing'] },
        C: { parents: ['A', 'B'] },
      },
    });
    expect(reg.isSubtypeOf('C', 'A')).toBe(true);
    expect(reg.isSubtypeOf('C', 'B')).toBe(true);
    expect(reg.isSubtypeOf('A', 'B')).toBe(false);
  });

  it('detects cycles without looping', () => {
    const reg = makeRegistry({
      types: { A: { parents: ['B'] }, B: { parents: ['A'] }, Thing: { parents: [] } },
    });
    const r = reg.ancestors('A');
    expect(r.cycle).toBe(true);
    expect(reg.isSubtypeOf('A', 'Thing')).toBeNull();
  });

  it('reports unknown parents and keeps the relationship unresolved', () => {
    const reg = makeRegistry({ types: { Thing: { parents: [] }, Child: { parents: ['Missing'] } } });
    expect(reg.ancestors('Child').unknownParents).toEqual(['Missing']);
    expect(reg.isSubtypeOf('Child', 'Thing')).toBeNull();
  });
});

describe('term resolution', () => {
  it('accepts equivalent Schema.org URI forms', () => {
    expect(resolveTerm('http://schema.org/Person', false)).toMatchObject({ status: 'schema-org', term: 'Person' });
    expect(resolveTerm('https://schema.org/Person', false)).toMatchObject({ status: 'schema-org', term: 'Person' });
    expect(resolveTerm('http://schema.org/', false)).toMatchObject({ status: 'schema-org', term: null });
    expect(resolveTerm('schema:Person', false)).toMatchObject({ status: 'schema-org', term: 'Person' });
  });

  it('resolves compact terms only with an unambiguous Schema.org context', () => {
    expect(resolveTerm('Person', true)).toMatchObject({ status: 'schema-org', term: 'Person' });
    expect(resolveTerm('Person', false)).toMatchObject({ status: 'unresolved' });
    expect(contextIsSchemaOrg('https://schema.org')).toBe(true);
    expect(contextIsSchemaOrg('https://custom.example/')).toBe(false);
    expect(contextIsSchemaOrg(null)).toBe(false);
  });

  it('keeps custom and unknown namespaces distinct', () => {
    expect(resolveTerm('ex:Thing', true)).toMatchObject({ status: 'custom' });
    expect(resolveTerm('https://custom.example/Thing', true)).toMatchObject({ status: 'custom' });
  });
});

describe('type validation', () => {
  const run = (observations: StructuredDataObservation[]) => validateSchemaVocabulary(p(observations));

  it('accepts active types and enumeration types', () => {
    const r = run([obs({ types: ['Article', 'ItemAvailability'] })]);
    expect(byRule(r.findings, 'unknown-schema-type')).toHaveLength(0);
    expect(r.entitiesChecked).toBe(1);
  });

  it('does not report unknown for multiple active type values', () => {
    const r = run([obs({ types: ['Article', 'Product', 'Organization'] })]);
    expect(byRule(r.findings, 'unknown-schema-type')).toHaveLength(0);
  });

  it('reports retired types distinctly', () => {
    const f = byRule(run([obs({ types: ['StupidType'] })]).findings, 'retired-schema-type');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });

  it('reports unknown pinned-release types accurately', () => {
    const f = byRule(run([obs({ types: ['FutureThing'] })]).findings, 'unknown-schema-type');
    expect(f).toHaveLength(1);
    expect(f[0]!.description).toContain('pinned Schema.org 30.1 vocabulary');
    expect(f[0]!.severity).toBe('low');
  });

  it('does not treat external custom types as invalid', () => {
    const r = run([obs({ types: ['https://custom.example/Widget'], context: 'https://custom.example/' })]);
    expect(byRule(r.findings, 'unknown-schema-type')).toHaveLength(0);
  });

  it('marks unresolved compact types as notMeasured', () => {
    const r = run([obs({ types: ['Widget'], context: null })]);
    const f = byRule(r.findings, 'unresolved-context')[0]!;
    expect(f.measurementState.kind).toBe('notMeasured');
    expect(r.validationStatus).toBe('partial');
  });
});

describe('property validation', () => {
  const run = (observations: StructuredDataObservation[]) => validateSchemaVocabulary(p(observations));

  it('accepts known properties', () => {
    const r = run([obs({ propertyNames: ['name'], properties: [prop('name')] })]);
    expect(byRule(r.findings, 'unknown-schema-property')).toHaveLength(0);
  });

  it('reports retired properties distinctly', () => {
    const f = byRule(
      run([obs({ propertyNames: ['stupidProperty'], properties: [prop('stupidProperty')] })]).findings,
      'retired-schema-property'
    );
    expect(f).toHaveLength(1);
  });

  it('reports unknown properties only under confirmed Schema.org context', () => {
    const known = run([obs({ propertyNames: ['zzz'], properties: [prop('zzz')] })]);
    expect(byRule(known.findings, 'unknown-schema-property')).toHaveLength(1);
    const custom = run([obs({ propertyNames: ['zzz'], properties: [prop('zzz')], context: null })]);
    expect(byRule(custom.findings, 'unknown-schema-property')).toHaveLength(0);
  });

  it('does not reject custom properties', () => {
    const r = run([obs({ propertyNames: ['ex:foo'], properties: [prop('ex:foo')] })]);
    expect(byRule(r.findings, 'unknown-schema-property')).toHaveLength(0);
  });

  it('preserves multiple property values without duplicate findings', () => {
    const r = run([
      obs({
        propertyNames: ['image'],
        properties: [prop('image', 'a.png'), prop('image', 'b.png', { occurrenceCount: 2 })],
      }),
    ]);
    expect(byRule(r.findings, 'unknown-schema-property')).toHaveLength(0);
    const ids = r.findings.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('domainIncludes compatibility', () => {
  const run = (observations: StructuredDataObservation[]) => validateSchemaVocabulary(p(observations));

  it('accepts a property through multiple declared domains', () => {
    const r = run([obs({ types: ['Product'], propertyNames: ['offers'], properties: [prop('offers', 'https://x/offer')] })]);
    expect(byRule(r.findings, 'domain-includes-mismatch')).toHaveLength(0);
  });

  it('accepts subclass compatibility', () => {
    const r = run([obs({ types: ['NewsArticle'], propertyNames: ['headline'], properties: [prop('headline')] })]);
    expect(byRule(r.findings, 'domain-includes-mismatch')).toHaveLength(0);
  });

  it('reports a domain mismatch as advisory, not invalid', () => {
    const f = byRule(
      run([obs({ types: ['Article'], propertyNames: ['startDate'], properties: [prop('startDate')] })]).findings,
      'domain-includes-mismatch'
    );
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(f[0]!.description).toMatch(/not a strict validity constraint/i);
  });
});

describe('rangeIncludes compatibility', () => {
  const run = (observations: StructuredDataObservation[]) => validateSchemaVocabulary(p(observations));

  it('accepts multiple ranges and compatible nested entities', () => {
    const nested = obs({ id: 'author1', types: ['Person'], propertyNames: [], properties: [] });
    const parent = obs({
      types: ['Article'],
      propertyNames: ['author'],
      properties: [prop('author', null, { valueKind: 'nested', nestedEntityId: 'author1' })],
    });
    const r = run([parent, nested]);
    expect(byRule(r.findings, 'range-includes-mismatch')).toHaveLength(0);
  });

  it('reports an incompatible nested entity as advisory', () => {
    const nested = obs({ id: 'person1', types: ['Person'], propertyNames: [], properties: [] });
    const parent = obs({
      types: ['Offer'],
      propertyNames: ['availability'],
      properties: [prop('availability', null, { valueKind: 'nested', nestedEntityId: 'person1' })],
    });
    const f = byRule(run([parent, nested]).findings, 'range-includes-mismatch');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });

  it('allows textual flexibility for URL and text ranges', () => {
    const r = run([obs({ propertyNames: ['name'], properties: [prop('name', 'https://x/')] })]);
    expect(byRule(r.findings, 'range-includes-mismatch')).toHaveLength(0);
  });

  it('reports strong literal mismatch as advisory', () => {
    const r = run([
      obs({ propertyNames: ['startDate'], properties: [prop('startDate', '5', { valueKind: 'number' })] }),
    ]);
    // startDate range is Date|DateTime; a numeric literal is advisory only.
    expect(byRule(r.findings, 'range-includes-mismatch')).toHaveLength(1);
  });
});

describe('robustness', () => {
  it('reports unresolved inheritance instead of a false mismatch', () => {
    const reg = makeRegistry({
      types: { Thing: { parents: [] }, Child: { parents: ['Missing'] } },
      properties: { p: { domainIncludes: ['Thing'], rangeIncludes: ['Text'] } },
    });
    const r = validateSchemaVocabulary(
      p([obs({ types: ['Child'], propertyNames: ['p'], properties: [prop('p')] })]),
      { registry: reg }
    );
    expect(byRule(r.findings, 'unresolved-inheritance')).toHaveLength(1);
    expect(byRule(r.findings, 'domain-includes-mismatch')).toHaveLength(0);
  });

  it('marks a non-full registry as incomplete', () => {
    const reg = VocabularyRegistry.fromJson({
      ...emptyData,
      metadata: { ...DEFAULT_REGISTRY.metadata, coverage: 'fixture-subset' },
    } as RegistryFile);
    const r = validateSchemaVocabulary(p([obs()]), { registry: reg });
    const f = byRule(r.findings, 'vocabulary-data-incomplete');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
    expect(r.validationStatus).toBe('partial');
  });

  it('does not report incomplete coverage for the full registry', () => {
    const r = validateSchemaVocabulary(p([obs({ types: ['Article'], propertyNames: ['name'], properties: [prop('name')] })]));
    expect(byRule(r.findings, 'vocabulary-data-incomplete')).toHaveLength(0);
    expect(r.validationStatus).toBe('valid');
  });

  it('preserves partial extraction limitations', () => {
    const r = validateSchemaVocabulary(
      p([obs({ extractionStatus: 'partial', truncationReason: 'entity/property limit' })])
    );
    expect(r.validationStatus).toBe('partial');
    expect(r.incompleteReasons.some((x) => x.includes('partial structured-data extraction'))).toBe(true);
  });

  it('returns notMeasured with no observations', () => {
    const r = validateSchemaVocabulary(page({ structuredData: sd([]) }));
    expect(r.validationStatus).toBe('notMeasured');
    expect(r.findings).toHaveLength(0);
  });

  it('is deterministic', () => {
    const build = () => validateSchemaVocabulary(p([obs({ types: ['Article'], properties: [prop('name')], propertyNames: ['name'] })]));
    expect(build().findings.map((f) => f.id)).toEqual(build().findings.map((f) => f.id));
  });
});

describe('generator', () => {
  it('rejects malformed source files', async () => {
    // @ts-expect-error untyped .mjs test import
    const gen = await import('../../../../scripts/generate-vocabulary.mjs');
    expect(() => gen.parseVocabularyJsonLd('not json', 'x')).toThrow(/invalid JSON/);
    expect(() => gen.parseVocabularyJsonLd('{}', 'x')).toThrow(/"@graph"/);
    expect(() => gen.parseVocabularyJsonLd('{"@graph":[]}', 'x')).toThrow(/empty/);
  });

  it('produces deterministic output from the same input', async () => {
    // @ts-expect-error untyped .mjs test import
    const gen = await import('../../../../scripts/generate-vocabulary.mjs');
    const src = JSON.stringify({
      '@graph': [
        { '@id': 'schema:Thing', '@type': 'rdfs:Class' },
        { '@id': 'schema:Person', '@type': 'rdfs:Class', 'rdfs:subClassOf': { '@id': 'schema:Thing' } },
        { '@id': 'schema:name', '@type': 'rdf:Property', 'schema:domainIncludes': { '@id': 'schema:Thing' }, 'schema:rangeIncludes': { '@id': 'schema:Text' } },
      ],
    });
    const current = gen.parseVocabularyJsonLd(src, 'fixture');
    const a = gen.buildRegistry({ current, all: null, version: '30.1', releaseDate: '2026-09-16', source: 'x', generatedAt: 'fixed' });
    const b = gen.buildRegistry({ current, all: null, version: '30.1', releaseDate: '2026-09-16', source: 'x', generatedAt: 'fixed' });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
    expect(a.data.types.Person.parents).toEqual(['Thing']);
    expect(a.data.properties.name.domainIncludes).toEqual(['Thing']);
    expect(a.metadata.coverage).toBe('full');
  });

  it('verifies source checksums against the pinned snapshots', () => {
    const dir = join(process.cwd(), 'data', 'schemaorg', '30.1');
    for (const [key, file] of [
      ['current', 'schemaorg-current-https.jsonld'],
      ['all', 'schemaorg-all-https.jsonld'],
    ] as const) {
      const hash = createHash('sha256').update(readFileSync(join(dir, file))).digest('hex').toUpperCase();
      expect(hash).toBe(DEFAULT_REGISTRY.metadata.sourceChecksums?.[key]);
    }
  });

  it('verifies the bundled registry matches the pinned sources exactly', async () => {
    // @ts-expect-error untyped .mjs test import
    const gen = await import('../../../../scripts/generate-vocabulary.mjs');
    const dir = join(process.cwd(), 'data', 'schemaorg', '30.1');
    const current = gen.parseVocabularyJsonLd(readFileSync(join(dir, 'schemaorg-current-https.jsonld'), 'utf8'), 'current');
    const all = gen.parseVocabularyJsonLd(readFileSync(join(dir, 'schemaorg-all-https.jsonld'), 'utf8'), 'all');
    const registryData = registryDataJson;
    const registryMetadata = registryMetadataJson;
    expect(gen.verifyRegistry({ current, all, registryData, registryMetadata })).toEqual([]);
  });

  it('reports a mismatch when the registry is tampered with', async () => {
    // @ts-expect-error untyped .mjs test import
    const gen = await import('../../../../scripts/generate-vocabulary.mjs');
    const dir = join(process.cwd(), 'data', 'schemaorg', '30.1');
    const current = gen.parseVocabularyJsonLd(readFileSync(join(dir, 'schemaorg-current-https.jsonld'), 'utf8'), 'current');
    const tampered = { ...registryDataJson, retiredTypes: ['NotReal'] };
    const problems = gen.verifyRegistry({ current, all: null, registryData: tampered, registryMetadata: registryMetadataJson });
    expect(problems.length).toBeGreaterThan(0);
  });

  it('accounts for every source class and property (no silent omissions)', async () => {
    // @ts-expect-error untyped .mjs test import
    const gen = await import('../../../../scripts/generate-vocabulary.mjs');
    const dir = join(process.cwd(), 'data', 'schemaorg', '30.1');
    const current = gen.parseVocabularyJsonLd(readFileSync(join(dir, 'schemaorg-current-https.jsonld'), 'utf8'), 'current');
    expect(Object.keys(registryDataJson.types).length).toBe(current.classes.size);
    expect(Object.keys(registryDataJson.properties).length).toBe(current.properties.size);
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
const context = (signal: AbortSignal = new AbortController().signal): AuditContext => ({
  target,
  signal,
  startedAt: new Date(),
});

describe('integration', () => {
  it('validates all three formats with one crawl and preserves existing findings', async () => {
    const result = crawl([
      page({
        requestedUrl: 'https://example.com/',
        finalUrl: 'https://example.com/',
        documentSignals: signals({ title: null }),
        structuredData: sd([
          obs({ types: ['Article'] }),
          obs({ id: 'm1', format: 'microdata', graphScope: 'document', types: ['https://schema.org/Product'] }),
          obs({ id: 'r1', format: 'rdfa', graphScope: 'document', types: ['https://schema.org/Event'] }),
        ]),
      }),
    ]);
    const fake = new CountingCrawler(result);
    const r = await new TechnicalSeoAuditModule(fake).execute(target, context());
    expect(fake.calls).toBe(1);
    expect(r.findings.map((f) => f.rule)).toContain('structured-data-inventory');
    expect(r.findings.map((f) => f.rule)).toContain('missing-title');
    expect(byRule(r.findings, 'vocabulary-data-incomplete')).toHaveLength(0);
    const ids = r.findings.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps cancellation behavior', async () => {
    const result = crawl([page({ structuredData: sd([obs()]) })]);
    const controller = new AbortController();
    controller.abort();
    const r = await new TechnicalSeoAuditModule(new CountingCrawler(result)).execute(target, context(controller.signal));
    expect(r.status).toBe('cancelled');
  });

  it('runs the rule without a second crawl', () => {
    const c = ctx(crawl([p([obs({ types: ['NoSuchSchemaType'] })])]));
    const f = schemaVocabularyRule(c);
    expect(byRule(f, 'unknown-schema-type')).toHaveLength(1);
  });
});
