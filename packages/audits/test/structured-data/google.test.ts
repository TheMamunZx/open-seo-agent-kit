/**
 * Google Feature Registry and validator tests (Phase 5B.2.1).
 *
 * Offline tests using local fixtures and the pinned Schema.org registry.
 * No internet access required.
 */
import { describe, it, expect } from 'vitest';
import type {
  CrawlPageResult,
  CrawlResult,
  StructuredDataObservation,
  StructuredDataResult,
} from '@open-seo-agent-kit/crawler';
import type { AuditContext, AuditTarget } from '@open-seo-agent-kit/core';
import { DEFAULT_REGISTRY } from '../../src/structured-data/vocabulary/registry.js';
import {
  GOOGLE_FEATURE_REGISTRY,
  GOOGLE_FEATURE_METADATA,
  getFeature,
  getImplementedFeatures,
  getStandardRichResults,
} from '../../src/structured-data/google/feature-registry.js';
import { articleValidator } from '../../src/structured-data/google/validators/article.js';
import { breadcrumbValidator } from '../../src/structured-data/google/validators/breadcrumb.js';
import { googleFeatureRule } from '../../src/structured-data/google/index.js';
import { TechnicalSeoAuditModule, type CrawlProvider } from '../../src/technical/technical-audit.js';
import { page, signals, crawl, ctx, byRule } from '../technical/helpers.js';

const gProp = (
  name: string,
  value: string | null = 'v',
  o: Partial<StructuredDataObservation['properties'][number]> = {}
): StructuredDataObservation['properties'][number] => ({
  name,
  valueKind: 'string' as const,
  boundedValue: value,
  nestedEntityId: null,
  occurrenceCount: 1,
  ...o,
});

const gObs = (o: Partial<StructuredDataObservation> = {}): StructuredDataObservation => ({
  id: 'o1',
  format: 'json-ld',
  sourcePageUrl: 'https://example.com/',
  sourceBlockIndex: 0,
  graphScope: 'block0:default',
  types: [],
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

const sd = (observations: StructuredDataObservation[]): StructuredDataResult => {
  const counts = { 'json-ld': 0, microdata: 0, rdfa: 0 };
  for (const x of observations) counts[x.format] += 1;
  return { observations, counts, limitsReached: false, retrievedAt: new Date('2026-01-01') };
};

const p = (observations: StructuredDataObservation[]) => page({ structuredData: sd(observations) });

const makeGctx = (
  observations: readonly StructuredDataObservation[],
  crawlResult: CrawlResult
): Parameters<typeof articleValidator.validate>[0] => {
  const byId = new Map(observations.map((o) => [o.id, o]));
  return {
    page: {
      finalUrl: crawlResult.pages[0]?.finalUrl ?? 'https://example.com/',
      documentSignals: crawlResult.pages[0]?.documentSignals,
    },
    observations,
    byId,
    registry: DEFAULT_REGISTRY,
    signal: new AbortController().signal,
  };
};

describe('feature registry', () => {
  it('contains all current Search Gallery entries', () => {
    const ids = GOOGLE_FEATURE_REGISTRY.map((f) => f.id);
    for (const expected of [
      'article', 'breadcrumb', 'carousel', 'course-list', 'dataset', 'discussion-forum',
      'education-qa', 'employer-aggregate-rating', 'event', 'image-metadata', 'job-posting',
      'local-business', 'math-solver', 'movie', 'organization', 'product', 'profile-page',
      'qa', 'recipe', 'review-snippet', 'software-app', 'speakable',
      'subscription-paywalled', 'vacation-rental', 'video',
    ]) {
      expect(ids).toContain(expected);
    }
    expect(GOOGLE_FEATURE_REGISTRY.length).toBe(25);
  });

  it('does not include the retired Practice Problem feature', () => {
    expect(GOOGLE_FEATURE_REGISTRY.some((f) => f.id === 'practice-problem')).toBe(false);
    expect(GOOGLE_FEATURE_REGISTRY.some((f) => f.displayName.toLowerCase().includes('practice problem'))).toBe(false);
  });

  it('classifies Dataset as Dataset Search, not a standard rich result', () => {
    const ds = getFeature('dataset');
    expect(ds).toBeDefined();
    expect(ds!.searchSurface).toBe('dataset-search');
    expect(ds!.isStandardRichResult).toBe(false);
  });

  it('classifies Organization as Knowledge Panels, not a standard rich result', () => {
    const org = getFeature('organization');
    expect(org).toBeDefined();
    expect(org!.searchSurface).toBe('knowledge-panels');
    expect(org!.isStandardRichResult).toBe(false);
  });

  it('classifies Image metadata as Google Images, not a standard rich result', () => {
    const img = getFeature('image-metadata');
    expect(img).toBeDefined();
    expect(img!.searchSurface).toBe('google-images');
    expect(img!.isStandardRichResult).toBe(false);
  });

  it('classifies Speakable as Google Assistant, not a standard rich result', () => {
    const sp = getFeature('speakable');
    expect(sp).toBeDefined();
    expect(sp!.searchSurface).toBe('google-assistant');
    expect(sp!.isStandardRichResult).toBe(false);
  });

  it('marks Carousel as conditional on an underlying feature', () => {
    const car = getFeature('carousel');
    expect(car).toBeDefined();
    expect(car!.conditionalRequirements.length).toBeGreaterThan(0);
  });

  it('marks article, breadcrumb, discussion forum, event, job posting, local business, product, qa, recipe, review snippet and video as implemented', () => {
    const implemented = getImplementedFeatures().map((f) => f.id);
    expect(implemented).toEqual([
      'article',
      'breadcrumb',
      'discussion-forum',
      'employer-aggregate-rating',
      'event',
      'job-posting',
      'local-business',
      'product',
      'profile-page',
      'qa',
      'recipe',
      'review-snippet',
      'software-app',
      'video',
    ]);
  });

  it('records documentation links and verification date', () => {
    for (const f of GOOGLE_FEATURE_REGISTRY) {
      expect(f.docUrl).toMatch(/^https:\/\/developers\.google\.com\/search\/docs\/appearance\/structured-data\//);
      expect(f.docVerificationDate).toBe('2026-12-07');
    }
  });

  it('records metadata', () => {
    expect(GOOGLE_FEATURE_METADATA.totalFeatures).toBe(25);
    expect(GOOGLE_FEATURE_METADATA.implementedValidators).toBe(14);
    expect(GOOGLE_FEATURE_METADATA.notImplementedFeatures).toHaveLength(11);
    expect(GOOGLE_FEATURE_METADATA.notImplementedFeatures).not.toContain('discussion-forum');
    expect(GOOGLE_FEATURE_METADATA.notImplementedFeatures).not.toContain('employer-aggregate-rating');
    expect(GOOGLE_FEATURE_METADATA.notImplementedFeatures).not.toContain('qa');
    expect(GOOGLE_FEATURE_METADATA.notImplementedFeatures).not.toContain('profile-page');
    expect(GOOGLE_FEATURE_METADATA.notImplementedFeatures).not.toContain('software-app');
    expect(GOOGLE_FEATURE_METADATA.notImplementedFeatures).toContain('education-qa');
    expect(GOOGLE_FEATURE_METADATA.verificationDate).toBe('2026-12-07');
    expect(GOOGLE_FEATURE_METADATA.source).toContain('search-gallery');
  });
});

describe('article validator', () => {
  const run = (observations: StructuredDataObservation[]) => {
    const result = crawl([p(observations)]);
    return articleValidator.validate(makeGctx(observations, result));
  };

  it('accepts Article type', () => {
    const r = run([gObs({ types: ['Article'] })]);
    expect(r.status).toBe('passed');
    expect(byRule(r.findings, 'google-article-required-property-missing')).toHaveLength(0);
  });

  it('accepts NewsArticle type', () => {
    const r = run([gObs({ types: ['NewsArticle'] })]);
    expect(r.status).toBe('passed');
  });

  it('accepts BlogPosting type', () => {
    const r = run([gObs({ types: ['BlogPosting'] })]);
    expect(r.status).toBe('passed');
  });

  it('enforces no required properties for Article', () => {
    const r = run([gObs({ types: ['Article'], properties: [], propertyNames: [] })]);
    expect(r.status).toBe('passed');
    const required = byRule(r.findings, 'required-property-missing');
    expect(required).toHaveLength(0);
  });

  it('reports missing recommended properties as informational only', () => {
    const r = run([gObs({ types: ['Article'], properties: [], propertyNames: [] })]);
    const missing = byRule(r.findings, 'google-article-recommended-property-missing');
    expect(missing.length).toBeGreaterThan(0);
    for (const f of missing) {
      expect(f.severity).toBe('info');
      expect(f.measurementState.kind).toBe('notMeasured');
    }
    expect(r.status).toBe('passed');
  });

  it('accepts a Person author as a nested entity', () => {
    const person = gObs({ id: 'person1', types: ['Person'], propertyNames: ['name'], properties: [gProp('name', 'Jane')] });
    const article = gObs({
      types: ['Article'],
      propertyNames: ['author'],
      properties: [gProp('author', null, { valueKind: 'nested', nestedEntityId: 'person1' })],
    });
    const r = run([person, article]);
    expect(byRule(r.findings, 'google-article-author-unexpected-type')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts an Organization author as a nested entity', () => {
    const org = gObs({ id: 'org1', types: ['Organization'], propertyNames: ['name'], properties: [gProp('name', 'Acme')] });
    const article = gObs({
      types: ['Article'],
      propertyNames: ['author'],
      properties: [gProp('author', null, { valueKind: 'nested', nestedEntityId: 'org1' })],
    });
    const r = run([org, article]);
    expect(byRule(r.findings, 'google-article-author-unexpected-type')).toHaveLength(0);
  });

  it('supports multiple authors as separate values', () => {
    const a1 = gObs({ id: 'a1', types: ['Person'], propertyNames: ['name'], properties: [gProp('name', 'Jane')] });
    const a2 = gObs({ id: 'a2', types: ['Person'], propertyNames: ['name'], properties: [gProp('name', 'John')] });
    const article = gObs({
      types: ['Article'],
      propertyNames: ['author', 'author'],
      properties: [
        gProp('author', null, { valueKind: 'nested', nestedEntityId: 'a1' }),
        gProp('author', null, { valueKind: 'nested', nestedEntityId: 'a2' }),
      ],
    });
    const r = run([a1, a2, article]);
    expect(r.status).toBe('passed');
  });

  it('flags a combined comma-separated author name as informational', () => {
    const article = gObs({
      types: ['Article'],
      propertyNames: ['author'],
      properties: [gProp('author', 'Jane, John')],
    });
    const r = run([article]);
    const f = byRule(r.findings, 'google-article-author-combined-name');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });

  it('accepts a valid datePublished', () => {
    const article = gObs({
      types: ['Article'],
      propertyNames: ['datePublished'],
      properties: [gProp('datePublished', '2026-01-01T12:00:00Z')],
    });
    const r = run([article]);
    expect(byRule(r.findings, 'google-article-invalid-date')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts a valid dateModified', () => {
    const article = gObs({
      types: ['Article'],
      propertyNames: ['dateModified'],
      properties: [gProp('dateModified', '2026-02-01')],
    });
    const r = run([article]);
    expect(byRule(r.findings, 'google-article-invalid-date')).toHaveLength(0);
  });

  it('reports an invalid ISO date as an issue', () => {
    const article = gObs({
      types: ['Article'],
      propertyNames: ['datePublished'],
      properties: [gProp('datePublished', 'not-a-date')],
    });
    const r = run([article]);
    const f = byRule(r.findings, 'google-article-invalid-date');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('recommends a timezone when missing', () => {
    const article = gObs({
      types: ['Article'],
      propertyNames: ['datePublished'],
      properties: [gProp('datePublished', '2026-01-01T12:00:00')],
    });
    const r = run([article]);
    const f = byRule(r.findings, 'google-article-date-missing-timezone');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(r.status).toBe('passed');
  });

  it('preserves headline evidence without arbitrary limits', () => {
    const article = gObs({
      types: ['Article'],
      propertyNames: ['headline'],
      properties: [gProp('headline', 'A very long headline that should not be truncated or limited')],
    });
    const r = run([article]);
    const headlineMissing = byRule(r.findings, 'google-article-recommended-property-missing').filter(
      (f) => f.selector === 'headline'
    );
    expect(headlineMissing).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts a URL image', () => {
    const article = gObs({
      types: ['Article'],
      propertyNames: ['image'],
      properties: [gProp('image', 'https://example.com/img.jpg', { valueKind: 'url' })],
    });
    const r = run([article]);
    const imageMissing = byRule(r.findings, 'google-article-recommended-property-missing').filter(
      (f) => f.selector === 'image'
    );
    expect(imageMissing).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts an ImageObject image', () => {
    const image = gObs({ id: 'img1', types: ['ImageObject'], propertyNames: [], properties: [] });
    const article = gObs({
      types: ['Article'],
      propertyNames: ['image'],
      properties: [gProp('image', null, { valueKind: 'nested', nestedEntityId: 'img1' })],
    });
    const r = run([image, article]);
    expect(byRule(r.findings, 'google-article-image-unexpected-type')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports a missing image as informational only', () => {
    const article = gObs({ types: ['Article'], properties: [], propertyNames: [] });
    const r = run([article]);
    const f = byRule(r.findings, 'google-article-recommended-property-missing').filter((x) =>
      x.selector === 'image'
    )[0]!;
    expect(f).toBeDefined();
    expect(f.severity).toBe('info');
  });

  it('validates an anonymous nested Person author', () => {
    const person = gObs({ id: '_:b0n0', types: ['Person'], propertyNames: ['name'], properties: [gProp('name', 'Jane')] });
    const article = gObs({
      types: ['Article'],
      propertyNames: ['author'],
      properties: [gProp('author', null, { valueKind: 'nested', nestedEntityId: '_:b0n0' })],
    });
    const r = run([person, article]);
    expect(byRule(r.findings, 'google-article-author-unknown-type')).toHaveLength(0);
    expect(byRule(r.findings, 'google-article-author-unexpected-type')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('validates an anonymous nested Organization author', () => {
    const org = gObs({ id: '_:b0n0', types: ['Organization'], propertyNames: ['name'], properties: [gProp('name', 'Acme')] });
    const article = gObs({
      types: ['NewsArticle'],
      propertyNames: ['author'],
      properties: [gProp('author', null, { valueKind: 'nested', nestedEntityId: '_:b0n0' })],
    });
    const r = run([org, article]);
    expect(byRule(r.findings, 'google-article-author-unknown-type')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('validates a nested ImageObject image', () => {
    const image = gObs({ id: '_:b0n0', types: ['ImageObject'], propertyNames: ['url'], properties: [gProp('url', 'https://example.com/img.jpg', { valueKind: 'url' })] });
    const article = gObs({
      types: ['BlogPosting'],
      propertyNames: ['image'],
      properties: [gProp('image', null, { valueKind: 'nested', nestedEntityId: '_:b0n0' })],
    });
    const r = run([image, article]);
    expect(byRule(r.findings, 'google-article-image-unknown-type')).toHaveLength(0);
    expect(byRule(r.findings, 'google-article-image-unexpected-type')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('validates multiple anonymous nested authors', () => {
    const a1 = gObs({ id: '_:b0n0', types: ['Person'], propertyNames: ['name'], properties: [gProp('name', 'Jane')] });
    const a2 = gObs({ id: '_:b0n1', types: ['Person'], propertyNames: ['name'], properties: [gProp('name', 'John')] });
    const article = gObs({
      types: ['Article'],
      propertyNames: ['author', 'author'],
      properties: [
        gProp('author', null, { valueKind: 'nested', nestedEntityId: '_:b0n0' }),
        gProp('author', null, { valueKind: 'nested', nestedEntityId: '_:b0n1' }),
      ],
    });
    const r = run([a1, a2, article]);
    expect(byRule(r.findings, 'google-article-author-unknown-type')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('validates multiple nested images', () => {
    const i1 = gObs({ id: '_:b0n0', types: ['ImageObject'], propertyNames: ['url'], properties: [gProp('url', 'https://example.com/a.jpg', { valueKind: 'url' })] });
    const i2 = gObs({ id: '_:b0n1', types: ['ImageObject'], propertyNames: ['url'], properties: [gProp('url', 'https://example.com/b.jpg', { valueKind: 'url' })] });
    const article = gObs({
      types: ['Article'],
      propertyNames: ['image', 'image'],
      properties: [
        gProp('image', null, { valueKind: 'nested', nestedEntityId: '_:b0n0' }),
        gProp('image', null, { valueKind: 'nested', nestedEntityId: '_:b0n1' }),
      ],
    });
    const r = run([i1, i2, article]);
    expect(byRule(r.findings, 'google-article-image-unknown-type')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('resolves an explicit @id nested author reference', () => {
    const person = gObs({ id: '#jane', types: ['Person'], itemId: '#jane', propertyNames: ['name'], properties: [gProp('name', 'Jane')] });
    const article = gObs({
      types: ['Article'],
      propertyNames: ['author'],
      properties: [gProp('author', null, { valueKind: 'nested', nestedEntityId: '#jane' })],
    });
    const r = run([person, article]);
    expect(byRule(r.findings, 'google-article-author-unknown-type')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('marks partial when a nested entity is not resolvable', () => {
    const article = gObs({
      types: ['Article'],
      propertyNames: ['author'],
      properties: [gProp('author', null, { valueKind: 'nested', nestedEntityId: 'missing' })],
    });
    const r = run([article]);
    expect(r.status).toBe('partial');
    expect(byRule(r.findings, 'google-article-author-nested-unresolvable')).toHaveLength(1);
  });

  it('does not recommend publisher when absent', () => {
    const article = gObs({ types: ['Article'], properties: [], propertyNames: [] });
    const r = run([article]);
    const publisherFindings = byRule(r.findings, 'google-article-recommended-property-missing').filter((f) => f.propertyPath === 'publisher');
    expect(publisherFindings).toHaveLength(0);
  });

  it('does not flag a provided publisher as invalid', () => {
    const article = gObs({
      types: ['Article'],
      propertyNames: ['publisher'],
      properties: [gProp('publisher', 'Acme')],
    });
    const r = run([article]);
    const publisherFindings = r.findings.filter((f) => f.propertyPath === 'publisher');
    expect(publisherFindings).toHaveLength(0);
    expect(r.status).toBe('passed');
  });
});

describe('breadcrumb validator', () => {
  const run = (observations: StructuredDataObservation[]) => {
    const result = crawl([p(observations)]);
    return breadcrumbValidator.validate(makeGctx(observations, result));
  };

  const listItem = (id: string, position: number, o: Partial<StructuredDataObservation> = {}) =>
    gObs({
      id,
      types: ['ListItem'],
      ...o,
      properties: [
        ...(o.properties ?? []),
        gProp('position', String(position), { occurrenceCount: 1 }),
      ],
      propertyNames: ['position', ...(o.propertyNames ?? [])],
    });

  it('accepts a valid two-item breadcrumb', () => {
    const li1 = listItem('li1', 1, {
      propertyNames: ['name', 'item'],
      properties: [gProp('name', 'Home'), gProp('item', 'https://example.com/', { valueKind: 'url' })],
    });
    const li2 = listItem('li2', 2, { propertyNames: ['name'], properties: [gProp('name', 'Page')] });
    const bl = gObs({
      types: ['BreadcrumbList'],
      propertyNames: ['itemListElement'],
      properties: [
        gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li1' }),
        gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li2' }),
      ],
    });
    const r = run([li1, li2, bl]);
    expect(r.status).toBe('passed');
  });

  it('accepts a valid multiple-item breadcrumb', () => {
    const items = [1, 2, 3].map((n) =>
      listItem(`li${n}`, n, {
        propertyNames: ['name', 'item'],
        properties: [
          gProp('name', `Step ${n}`),
          gProp('item', `https://example.com/s${n}`, { valueKind: 'url' }),
        ],
      })
    );
    const bl = gObs({
      types: ['BreadcrumbList'],
      propertyNames: ['itemListElement'],
      properties: items.map((_, i) => gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: `li${i + 1}` })),
    });
    const r = run([...items, bl]);
    expect(r.status).toBe('passed');
  });

  it('reports a missing itemListElement', () => {
    const bl = gObs({ types: ['BreadcrumbList'], properties: [], propertyNames: [] });
    const r = run([bl]);
    expect(byRule(r.findings, 'google-breadcrumb-missing-item-list-element')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('reports a one-item list', () => {
    const li1 = listItem('li1', 1, { propertyNames: ['name'], properties: [gProp('name', 'Only')] });
    const bl = gObs({
      types: ['BreadcrumbList'],
      propertyNames: ['itemListElement'],
      properties: [gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li1' })],
    });
    const r = run([li1, bl]);
    expect(byRule(r.findings, 'google-breadcrumb-insufficient-list-items')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('reports a missing position', () => {
    const li1 = listItem('li1', 1, {
      propertyNames: ['name', 'item'],
      properties: [gProp('name', 'Home'), gProp('item', 'https://example.com/', { valueKind: 'url' })],
      // override: remove the position property added by listItem
    });
    li1.properties = li1.properties.filter((p) => p.name !== 'position');
    li1.propertyNames = li1.propertyNames.filter((n) => n !== 'position');
    const li2 = listItem('li2', 2, { propertyNames: ['name'], properties: [gProp('name', 'Page')] });
    const bl = gObs({
      types: ['BreadcrumbList'],
      propertyNames: ['itemListElement'],
      properties: [
        gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li1' }),
        gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li2' }),
      ],
    });
    const r = run([li1, li2, bl]);
    expect(byRule(r.findings, 'google-breadcrumb-missing-position')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('reports an invalid position', () => {
    const li1 = listItem('li1', 1, { propertyNames: ['name'], properties: [gProp('name', 'Home')] });
    const li2 = listItem('li2', 2, { propertyNames: ['name'], properties: [gProp('name', 'Page')] });
    li2.properties = [gProp('position', 'zero'), gProp('name', 'Page')];
    li2.propertyNames = ['position', 'name'];
    const bl = gObs({
      types: ['BreadcrumbList'],
      propertyNames: ['itemListElement'],
      properties: [
        gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li1' }),
        gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li2' }),
      ],
    });
    const r = run([li1, li2, bl]);
    expect(byRule(r.findings, 'google-breadcrumb-missing-position')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('reports duplicate positions', () => {
    const li1 = listItem('li1', 1, { propertyNames: ['name'], properties: [gProp('name', 'A')] });
    const li2 = listItem('li2', 1, { propertyNames: ['name'], properties: [gProp('name', 'B')] });
    const bl = gObs({
      types: ['BreadcrumbList'],
      propertyNames: ['itemListElement'],
      properties: [
        gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li1' }),
        gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li2' }),
      ],
    });
    const r = run([li1, li2, bl]);
    expect(byRule(r.findings, 'google-breadcrumb-duplicate-positions')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('allows the final item to omit item', () => {
    const li1 = listItem('li1', 1, {
      propertyNames: ['name', 'item'],
      properties: [gProp('name', 'Home'), gProp('item', 'https://example.com/', { valueKind: 'url' })],
    });
    const li2 = listItem('li2', 2, { propertyNames: ['name'], properties: [gProp('name', 'Page')] });
    const bl = gObs({
      types: ['BreadcrumbList'],
      propertyNames: ['itemListElement'],
      properties: [
        gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li1' }),
        gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li2' }),
      ],
    });
    const r = run([li1, li2, bl]);
    expect(byRule(r.findings, 'google-breadcrumb-missing-item-on-non-final')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('requires an item on a non-final item', () => {
    const li1 = listItem('li1', 1, { propertyNames: ['name'], properties: [gProp('name', 'Home')] });
    const li2 = listItem('li2', 2, {
      propertyNames: ['name', 'item'],
      properties: [gProp('name', 'Page'), gProp('item', 'https://example.com/', { valueKind: 'url' })],
    });
    const bl = gObs({
      types: ['BreadcrumbList'],
      propertyNames: ['itemListElement'],
      properties: [
        gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li1' }),
        gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li2' }),
      ],
    });
    const r = run([li1, li2, bl]);
    expect(byRule(r.findings, 'google-breadcrumb-missing-item-on-non-final')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('accepts a final item with item', () => {
    const li1 = listItem('li1', 1, {
      propertyNames: ['name', 'item'],
      properties: [gProp('name', 'Home'), gProp('item', 'https://example.com/', { valueKind: 'url' })],
    });
    const li2 = listItem('li2', 2, {
      propertyNames: ['name', 'item'],
      properties: [gProp('name', 'Page'), gProp('item', 'https://example.com/page', { valueKind: 'url' })],
    });
    const bl = gObs({
      types: ['BreadcrumbList'],
      propertyNames: ['itemListElement'],
      properties: [
        gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li1' }),
        gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li2' }),
      ],
    });
    const r = run([li1, li2, bl]);
    expect(r.status).toBe('passed');
  });

  it('accepts a Thing item with its own name', () => {
    const thing = gObs({ id: 'thing1', types: ['Thing'], propertyNames: ['name'], properties: [gProp('name', 'Home')] });
    const li1 = listItem('li1', 1, {
      propertyNames: ['position', 'item'],
      properties: [gProp('item', null, { valueKind: 'nested', nestedEntityId: 'thing1' })],
    });
    const li2 = listItem('li2', 2, { propertyNames: ['name'], properties: [gProp('name', 'Page')] });
    const bl = gObs({
      types: ['BreadcrumbList'],
      propertyNames: ['itemListElement'],
      properties: [
        gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li1' }),
        gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li2' }),
      ],
    });
    const r = run([thing, li1, li2, bl]);
    expect(byRule(r.findings, 'google-breadcrumb-missing-name')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('keeps multiple independent breadcrumb trails separate', () => {
    const li1 = listItem('li1', 1, {
      propertyNames: ['name', 'item'],
      properties: [gProp('name', 'A'), gProp('item', 'https://example.com/a', { valueKind: 'url' })],
    });
    const li2 = listItem('li2', 2, { propertyNames: ['name'], properties: [gProp('name', 'B')] });
    const li3 = listItem('li3', 1, {
      propertyNames: ['name', 'item'],
      properties: [gProp('name', 'X'), gProp('item', 'https://example.com/x', { valueKind: 'url' })],
    });
    const li4 = listItem('li4', 2, { propertyNames: ['name'], properties: [gProp('name', 'Y')] });
    const bl1 = gObs({ id: 'bl1', types: ['BreadcrumbList'], propertyNames: ['itemListElement'], properties: [
      gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li1' }),
      gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li2' }),
    ] });
    const bl2 = gObs({ id: 'bl2', types: ['BreadcrumbList'], propertyNames: ['itemListElement'], properties: [
      gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li3' }),
      gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li4' }),
    ] });
    const r = run([li1, li2, li3, li4, bl1, bl2]);
    expect(r.status).toBe('passed');
    const ids = r.findings.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('supports JSON-LD, Microdata and RDFa formats', () => {
    const li1 = listItem('li1', 1, {
      propertyNames: ['name', 'item'],
      properties: [gProp('name', 'A'), gProp('item', 'https://example.com/a', { valueKind: 'url' })],
    });
    const li2 = listItem('li2', 2, { propertyNames: ['name'], properties: [gProp('name', 'B')] });
    const bl = gObs({ id: 'bl1', types: ['BreadcrumbList'], propertyNames: ['itemListElement'], properties: [
      gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li1' }),
      gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li2' }),
    ] });
    const microLi1 = gObs({ id: 'm1', format: 'microdata', graphScope: 'document', types: ['ListItem'], propertyNames: ['position'], properties: [gProp('position', '1')] });
    const rdfaLi1 = gObs({ id: 'r1', format: 'rdfa', graphScope: 'document', types: ['ListItem'], propertyNames: ['position'], properties: [gProp('position', '1')] });
    const r = run([li1, li2, bl, microLi1, rdfaLi1]);
    expect(r.status).toBe('passed');
  });

  it('marks a partially resolvable nested relationship as partial', () => {
    const li1 = listItem('li1', 1, {
      propertyNames: ['name', 'item'],
      properties: [gProp('name', 'A'), gProp('item', 'https://example.com/a', { valueKind: 'url' })],
    });
    const li2 = listItem('li2', 2, { propertyNames: ['name'], properties: [gProp('name', 'B')] });
    const li3 = listItem('li3', 3, { propertyNames: ['name'], properties: [gProp('name', 'C')] });
    const bl = gObs({
      types: ['BreadcrumbList'],
      propertyNames: ['itemListElement'],
      properties: [
        gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li1' }),
        gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'li2' }),
        gProp('itemListElement', null, { valueKind: 'nested', nestedEntityId: 'missing' }),
      ],
    });
    const r = run([li1, li2, li3, bl]);
    expect(r.status).toBe('partial');
    expect(byRule(r.findings, 'google-breadcrumb-insufficient-list-items')).toHaveLength(0);
  });
});

describe('google feature integration', () => {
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

  it('runs exactly one crawl and retains Schema.org validation', async () => {
    const result = crawl([
      page({
        requestedUrl: 'https://example.com/',
        finalUrl: 'https://example.com/',
        documentSignals: signals({ title: null }),
        structuredData: sd([gObs({ types: ['Article'] })]),
      }),
    ]);
    const fake = new CountingCrawler(result);
    const r = await new TechnicalSeoAuditModule(fake).execute(target, context());
    expect(fake.calls).toBe(1);
    expect(r.findings.map((f) => f.rule)).toContain('structured-data-inventory');
    expect(r.findings.map((f) => f.rule)).toContain('google-article-recommended-property-missing');
    const ids = r.findings.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('does not falsely fail unimplemented features', () => {
    const movie = gObs({ types: ['Movie'] });
    const r = crawl([p([movie])]);
    const ctx2 = ctx(r);
    const findings = googleFeatureRule(ctx2);
    expect(findings.filter((f) => f.rule.includes('movie'))).toHaveLength(0);
  });

  it('omits google-policy-structured-data-present when observations is empty', () => {
    const findings = googleFeatureRule(ctx(crawl([p([])])));
    expect(byRule(findings, 'google-policy-structured-data-present')).toHaveLength(0);
    expect(byRule(findings, 'google-policy-http-accessible')).toHaveLength(1);
  });

  it('emits google-policy-structured-data-present only when observations exist', async () => {
    const empty = await new TechnicalSeoAuditModule(
      new CountingCrawler(crawl([page({ structuredData: sd([]) })]))
    ).execute(target, context());
    expect(byRule(empty.findings, 'no-structured-data')).toHaveLength(1);
    expect(byRule(empty.findings, 'google-policy-structured-data-present')).toHaveLength(0);

    const present = await new TechnicalSeoAuditModule(
      new CountingCrawler(crawl([page({ structuredData: sd([gObs({ types: ['Article'] })]) })]))
    ).execute(target, context());
    expect(byRule(present.findings, 'no-structured-data')).toHaveLength(0);
    const presentFinding = byRule(present.findings, 'google-policy-structured-data-present');
    expect(presentFinding).toHaveLength(1);
    expect(presentFinding[0]!.evidence!.content).toBe('observations=1');
  });

  it('is deterministic', async () => {
    const build = () =>
      new TechnicalSeoAuditModule(
        new CountingCrawler(crawl([page({ structuredData: sd([gObs({ types: ['Article'] })]) })]))
      );
    const a = await build().execute(target, context());
    const b = await build().execute(target, context());
    expect(a.findings.map((f) => f.id)).toEqual(b.findings.map((f) => f.id));
  });

  it('respects cancellation', async () => {
    const result = crawl([page({ structuredData: sd([gObs({ types: ['Article'] })]) })]);
    const controller = new AbortController();
    controller.abort();
    const r = await new TechnicalSeoAuditModule(new CountingCrawler(result)).execute(target, context(controller.signal));
    expect(r.status).toBe('cancelled');
  });
});
