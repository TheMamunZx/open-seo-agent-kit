/**
 * Google Review Snippet feature validator tests (Phase 5B.2.6).
 *
 * Offline tests using local fixtures and the pinned Schema.org registry.
 * No internet access required.
 */
import { describe, it, expect } from 'vitest';
import type { CrawlResult, StructuredDataObservation, StructuredDataResult } from '@open-seo-agent-kit/crawler';
import { DEFAULT_REGISTRY, VocabularyRegistry } from '../../src/structured-data/vocabulary/registry.js';
import { reviewSnippetValidator } from '../../src/structured-data/google/validators/review-snippet.js';
import { googleFeatureRule } from '../../src/structured-data/google/index.js';
import { page, crawl, ctx, byRule } from '../technical/helpers.js';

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

const nested = (name: string, id: string): StructuredDataObservation['properties'][number] =>
  gProp(name, null, { valueKind: 'nested', nestedEntityId: id });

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

const entity = (
  o: Partial<StructuredDataObservation> & { properties: StructuredDataObservation['properties'] }
): StructuredDataObservation => {
  const obs = gObs(o);
  return { ...obs, propertyNames: obs.properties.map((p) => p.name) };
};

const sd = (observations: StructuredDataObservation[]): StructuredDataResult => {
  const counts = { 'json-ld': 0, microdata: 0, rdfa: 0 };
  for (const x of observations) counts[x.format] += 1;
  return { observations, counts, limitsReached: false, retrievedAt: new Date('2026-01-01') };
};

const p = (observations: StructuredDataObservation[]) => page({ structuredData: sd(observations) });

const run = (observations: StructuredDataObservation[]) => {
  const result: CrawlResult = crawl([p(observations)]);
  return reviewSnippetValidator.validate({
    page: { finalUrl: result.pages[0]!.finalUrl, documentSignals: result.pages[0]!.documentSignals },
    observations,
    byId: new Map(observations.map((o) => [o.id, o])),
    registry: DEFAULT_REGISTRY,
    signal: new AbortController().signal,
  });
};

// Shared fixtures -----------------------------------------------------------

const person = (name: string | null = 'Jane Doe', o: Partial<StructuredDataObservation> = {}) =>
  entity({
    id: 'author1',
    types: ['Person'],
    properties: name !== null ? [gProp('name', name)] : [],
    ...o,
  });

const organization = (name: string | null = 'Acme', o: Partial<StructuredDataObservation> = {}) =>
  entity({
    id: 'author1',
    types: ['Organization'],
    properties: name !== null ? [gProp('name', name)] : [],
    ...o,
  });

const rating = (
  ratingValue: string | null = '4.4',
  bestRating: string | null = null,
  worstRating: string | null = null,
  o: Partial<StructuredDataObservation> = {}
) =>
  entity({
    id: 'rating1',
    types: ['Rating'],
    properties: [
      ...(ratingValue !== null ? [gProp('ratingValue', ratingValue)] : []),
      ...(bestRating !== null ? [gProp('bestRating', bestRating)] : []),
      ...(worstRating !== null ? [gProp('worstRating', worstRating)] : []),
    ],
    ...o,
  });

const product = (name: string | null = 'Widget', o: Partial<StructuredDataObservation> = {}) =>
  entity({
    id: 'item1',
    types: ['Product'],
    properties: name !== null ? [gProp('name', name)] : [],
    ...o,
  });

const localBusiness = (name: string | null = "Dave's Steak House", o: Partial<StructuredDataObservation> = {}) =>
  entity({
    id: 'item1',
    types: ['LocalBusiness'],
    properties: name !== null ? [gProp('name', name)] : [],
    ...o,
  });

const review = (props: StructuredDataObservation['properties'], o: Partial<StructuredDataObservation> = {}) =>
  entity({ id: 'review1', types: ['Review'], properties: props, ...o });

const aggregateRating = (
  props: StructuredDataObservation['properties'],
  o: Partial<StructuredDataObservation> = {}
) =>
  entity({ id: 'agg1', types: ['AggregateRating'], properties: props, ...o });

const has = (r: ReturnType<typeof run>, rule: string) => byRule(r.findings, rule);

// ---------------------------------------------------------------------------
// Review tests
// ---------------------------------------------------------------------------

describe('review snippet validator - Review', () => {
  it('accepts a valid standalone Review', () => {
    const r = run([
      person(),
      product(),
      rating(),
      review([
        nested('author', 'author1'),
        nested('itemReviewed', 'item1'),
        nested('reviewRating', 'rating1'),
      ]),
    ]);
    expect(r.status).toBe('passed');
    expect(r.label).toBe('Google documented technical checks passed');
    expect(has(r, 'google-review-snippet-missing-review-author')).toHaveLength(0);
    expect(has(r, 'google-review-snippet-missing-review-itemreviewed')).toHaveLength(0);
    expect(has(r, 'google-review-snippet-missing-review-rating')).toHaveLength(0);
  });

  it('accepts a nested Review without itemReviewed when parent has name', () => {
    const parent = entity({ id: 'parent1', types: ['Product'], properties: [gProp('name', 'Widget'), nested('review', 'review1')] });
    const r = run([
      person(),
      parent,
      rating(),
      review([nested('author', 'author1'), nested('reviewRating', 'rating1')], { id: 'review1' }),
    ]);
    expect(has(r, 'google-review-snippet-missing-review-itemreviewed')).toHaveLength(0);
    expect(has(r, 'google-review-snippet-missing-review-parent-name')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports a missing author', () => {
    const r = run([
      product(),
      rating(),
      review([nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    const f = has(r, 'google-review-snippet-missing-review-author');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('accepts a Person author', () => {
    const r = run([
      person(),
      product(),
      rating(),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    expect(has(r, 'google-review-snippet-review-author-not-person-or-organization')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts an Organization author', () => {
    const r = run([
      organization(),
      product(),
      rating(),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    expect(has(r, 'google-review-snippet-review-author-not-person-or-organization')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports an empty author name', () => {
    const r = run([
      person(null),
      product(),
      rating(),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    const f = has(r, 'google-review-snippet-missing-review-author-name');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('reports an author name at the 100-character boundary', () => {
    const longName = 'A'.repeat(100);
    const r = run([
      person(longName),
      product(),
      rating(),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    const f = has(r, 'google-review-snippet-review-author-name-too-long');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(r.status).toBe('passed');
  });

  it('accepts an author name of 99 characters', () => {
    const name99 = 'A'.repeat(99);
    const r = run([
      person(name99),
      product(),
      rating(),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    expect(has(r, 'google-review-snippet-review-author-name-too-long')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports a missing itemReviewed for standalone Review', () => {
    const r = run([
      person(),
      rating(),
      review([nested('author', 'author1'), nested('reviewRating', 'rating1')]),
    ]);
    const f = has(r, 'google-review-snippet-missing-review-itemreviewed');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('reports a missing parent name for nested Review', () => {
    const parentNoName = entity({ id: 'parent1', types: ['Product'], properties: [nested('review', 'review1')] });
    const r = run([
      person(),
      rating(),
      parentNoName,
      review([nested('author', 'author1'), nested('reviewRating', 'rating1')], { id: 'review1' }),
    ]);
    const f = has(r, 'google-review-snippet-missing-review-parent-name');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('reports an invalid itemReviewed type', () => {
    const invalidItem = entity({ id: 'item1', types: ['SomeUnsupportedType'], properties: [gProp('name', 'Item')] });
    const r = run([
      person(),
      invalidItem,
      rating(),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    const f = has(r, 'google-review-snippet-review-itemreviewed-not-supported-type');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(r.status).toBe('passed');
  });

  it('accepts all supported item types', () => {
    for (const type of [
      'Book', 'Course', 'Event', 'Game', 'Movie', 'Product', 'Recipe', 'LocalBusiness',
      'Organization', 'MediaObject', 'MusicRecording', 'MusicPlaylist', 'CreativeWorkSeason',
      'CreativeWorkSeries', 'Episode', 'HowTo',
    ]) {
      const item = entity({ id: `item1-${type}`, types: [type], properties: [gProp('name', 'Item')] });
      const r = run([
        person(),
        item,
        rating(),
        review([nested('author', 'author1'), nested('itemReviewed', `item1-${type}`), nested('reviewRating', 'rating1')]),
      ]);
      expect(has(r, 'google-review-snippet-review-itemreviewed-not-supported-type')).toHaveLength(0);
    }
  });

  it('reports a missing itemReviewed.name', () => {
    const itemNoName = entity({ id: 'item1', types: ['Product'], properties: [] });
    const r = run([
      person(),
      itemNoName,
      rating(),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    const f = has(r, 'google-review-snippet-missing-review-itemreviewed-name');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('reports a missing reviewRating', () => {
    const r = run([
      person(),
      product(),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1')]),
    ]);
    const f = has(r, 'google-review-snippet-missing-review-rating');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('accepts a valid numeric ratingValue', () => {
    const r = run([
      person(),
      product(),
      rating('4.4'),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    expect(has(r, 'google-review-snippet-invalid-rating-value')).toHaveLength(0);
    expect(has(r, 'google-review-snippet-rating-value-out-of-range')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it.each([
    ['4 / 5', 0],
    ['10 / 10', 0],
    ['60%', 0],
    ['4.4', 0],
    ['1', 0],
    ['5', 0],
  ])('accepts valid ratingValue %s', (value, expectedInvalid) => {
    const r = run([
      person(),
      product(),
      rating(value),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    expect(has(r, 'google-review-snippet-invalid-rating-value')).toHaveLength(expectedInvalid);
  });

  it.each([
    ['4,4', 1],       // comma-decimal invalid
    ['abc', 1],       // non-numeric invalid
    ['6 / 0', 1],     // zero denominator invalid
    ['6 / 10 / 2', 1], // multiple slashes invalid
    ['%', 1],         // percentage with no number invalid
  ])('rejects invalid ratingValue %s', (value, expectedInvalid) => {
    const r = run([
      person(),
      product(),
      rating(value),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    expect(has(r, 'google-review-snippet-invalid-rating-value')).toHaveLength(expectedInvalid);
  });

  it('reports numeric rating out of default 1-5 range', () => {
    const r = run([
      person(),
      product(),
      rating('6'),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    const f = has(r, 'google-review-snippet-rating-value-out-of-range');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(r.status).toBe('passed');
  });

  it('respects bestRating and worstRating boundaries', () => {
    const r = run([
      person(),
      product(),
      rating('8', '10', '1'),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    expect(has(r, 'google-review-snippet-rating-value-out-of-range')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports bestRating not exceeding worstRating', () => {
    const r = run([
      person(),
      product(),
      rating('5', '1', '10'),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    const f = has(r, 'google-review-snippet-invalid-rating-boundaries');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(r.status).toBe('passed');
  });

  it('accepts a Review with rating omitted when author and datePublished are present', () => {
    const r = run([
      person(),
      product(),
      review([
        nested('author', 'author1'),
        nested('itemReviewed', 'item1'),
        gProp('datePublished', '2024-01-15'),
      ]),
    ]);
    const f = has(r, 'google-review-snippet-review-rating-omitted-with-author-and-date');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
    expect(has(r, 'google-review-snippet-missing-review-rating')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('does not bypass the rating exception when rating is present but malformed', () => {
    const r = run([
      person(),
      product(),
      rating('not-a-rating'),
      review([
        nested('author', 'author1'),
        nested('itemReviewed', 'item1'),
        nested('reviewRating', 'rating1'),
        gProp('datePublished', '2024-01-15'),
      ]),
    ]);
    const f = has(r, 'google-review-snippet-invalid-rating-value');
    expect(f).toHaveLength(1);
    expect(has(r, 'google-review-snippet-review-rating-omitted-with-author-and-date')).toHaveLength(0);
  });

  it('reports an unresolved reviewRating as notMeasured and partial', () => {
    const r = run([
      person(),
      product(),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'missing-rating')]),
    ]);
    const f = has(r, 'google-review-snippet-review-rating-nested-unresolvable');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
    expect(r.status).toBe('partial');
  });

  it('reports self-serving review eligibility as notMeasured for LocalBusiness', () => {
    const r = run([
      person(),
      localBusiness(),
      rating(),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    const f = has(r, 'google-review-snippet-review-self-serving-not-measured');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
    expect(r.status).toBe('passed');
  });

  it('reports self-serving review eligibility as notMeasured for Organization', () => {
    const orgItem = entity({ id: 'item1', types: ['Organization'], properties: [gProp('name', 'Acme Corp')] });
    const r = run([
      person(),
      orgItem,
      rating(),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    const f = has(r, 'google-review-snippet-review-self-serving-not-measured');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
    expect(r.status).toBe('passed');
  });

  it('does not report self-serving for non-business item types', () => {
    const r = run([
      person(),
      product(),
      rating(),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    expect(has(r, 'google-review-snippet-review-self-serving-not-measured')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports recommended datePublished as notMeasured when missing', () => {
    const r = run([
      person(),
      product(),
      rating(),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    const f = has(r, 'google-review-snippet-recommended-property-missing');
    const datePub = f.filter((x) => x.selector === 'datePublished');
    expect(datePub).toHaveLength(1);
    expect(datePub[0]!.measurementState.kind).toBe('notMeasured');
    expect(r.status).toBe('passed');
  });
});

// ---------------------------------------------------------------------------
// AggregateRating tests
// ---------------------------------------------------------------------------

describe('review snippet validator - AggregateRating', () => {
  it('accepts a valid standalone AggregateRating', () => {
    const r = run([
      product(),
      aggregateRating([
        nested('itemReviewed', 'item1'),
        gProp('ratingValue', '4.4'),
        gProp('ratingCount', '100'),
      ]),
    ]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-review-snippet-missing-aggregate-rating-itemreviewed')).toHaveLength(0);
    expect(has(r, 'google-review-snippet-missing-aggregate-rating-count')).toHaveLength(0);
  });

  it('accepts a nested AggregateRating without itemReviewed when parent has name', () => {
    const parent = entity({ id: 'parent1', types: ['Product'], properties: [gProp('name', 'Widget'), nested('aggregateRating', 'agg1')] });
    const r = run([
      parent,
      aggregateRating([gProp('ratingValue', '4.4'), gProp('ratingCount', '100')], { id: 'agg1' }),
    ]);
    expect(has(r, 'google-review-snippet-missing-aggregate-rating-itemreviewed')).toHaveLength(0);
    expect(has(r, 'google-review-snippet-missing-aggregate-rating-parent-name')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports a missing itemReviewed for standalone AggregateRating', () => {
    const r = run([
      aggregateRating([gProp('ratingValue', '4.4'), gProp('ratingCount', '100')]),
    ]);
    const f = has(r, 'google-review-snippet-missing-aggregate-rating-itemreviewed');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('reports a missing parent name for nested AggregateRating', () => {
    const parentNoName = entity({ id: 'parent1', types: ['Product'], properties: [nested('aggregateRating', 'agg1')] });
    const r = run([
      parentNoName,
      aggregateRating([gProp('ratingValue', '4.4'), gProp('ratingCount', '100')], { id: 'agg1' }),
    ]);
    const f = has(r, 'google-review-snippet-missing-aggregate-rating-parent-name');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('reports a missing ratingValue', () => {
    const r = run([
      product(),
      aggregateRating([nested('itemReviewed', 'item1'), gProp('ratingCount', '100')]),
    ]);
    const f = has(r, 'google-review-snippet-missing-aggregate-rating-ratingvalue');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('accepts ratingCount only', () => {
    const r = run([
      product(),
      aggregateRating([nested('itemReviewed', 'item1'), gProp('ratingValue', '4.4'), gProp('ratingCount', '100')]),
    ]);
    expect(has(r, 'google-review-snippet-missing-aggregate-rating-count')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts reviewCount only', () => {
    const r = run([
      product(),
      aggregateRating([nested('itemReviewed', 'item1'), gProp('ratingValue', '4.4'), gProp('reviewCount', '50')]),
    ]);
    expect(has(r, 'google-review-snippet-missing-aggregate-rating-count')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts both ratingCount and reviewCount', () => {
    const r = run([
      product(),
      aggregateRating([
        nested('itemReviewed', 'item1'),
        gProp('ratingValue', '4.4'),
        gProp('ratingCount', '100'),
        gProp('reviewCount', '50'),
      ]),
    ]);
    expect(has(r, 'google-review-snippet-missing-aggregate-rating-count')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports missing both ratingCount and reviewCount', () => {
    const r = run([
      product(),
      aggregateRating([nested('itemReviewed', 'item1'), gProp('ratingValue', '4.4')]),
    ]);
    const f = has(r, 'google-review-snippet-missing-aggregate-rating-count');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('rejects non-integer ratingCount', () => {
    const r = run([
      product(),
      aggregateRating([nested('itemReviewed', 'item1'), gProp('ratingValue', '4.4'), gProp('ratingCount', 'abc')]),
    ]);
    const f = has(r, 'google-review-snippet-invalid-rating-count');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(r.status).toBe('passed');
  });

  it('rejects negative ratingCount', () => {
    const r = run([
      product(),
      aggregateRating([nested('itemReviewed', 'item1'), gProp('ratingValue', '4.4'), gProp('ratingCount', '-5')]),
    ]);
    const f = has(r, 'google-review-snippet-invalid-rating-count');
    expect(f).toHaveLength(1);
  });

  it('accepts valid numeric ratingValue for AggregateRating', () => {
    const r = run([
      product(),
      aggregateRating([nested('itemReviewed', 'item1'), gProp('ratingValue', '4.4'), gProp('ratingCount', '100')]),
    ]);
    expect(has(r, 'google-review-snippet-invalid-rating-value')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('rejects comma-decimal ratingValue for AggregateRating', () => {
    const r = run([
      product(),
      aggregateRating([nested('itemReviewed', 'item1'), gProp('ratingValue', '4,4'), gProp('ratingCount', '100')]),
    ]);
    const f = has(r, 'google-review-snippet-invalid-rating-value');
    expect(f).toHaveLength(1);
  });

  it('respects bestRating and worstRating for AggregateRating', () => {
    const r = run([
      product(),
      aggregateRating([
        nested('itemReviewed', 'item1'),
        gProp('ratingValue', '8'),
        gProp('ratingCount', '100'),
        gProp('bestRating', '10'),
        gProp('worstRating', '1'),
      ]),
    ]);
    expect(has(r, 'google-review-snippet-rating-value-out-of-range')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports AggregateRating out of default range', () => {
    const r = run([
      product(),
      aggregateRating([nested('itemReviewed', 'item1'), gProp('ratingValue', '0'), gProp('ratingCount', '100')]),
    ]);
    const f = has(r, 'google-review-snippet-rating-value-out-of-range');
    expect(f).toHaveLength(1);
    expect(r.status).toBe('passed');
  });

  it('reports unresolved itemReviewed for AggregateRating as notMeasured and partial', () => {
    const r = run([
      aggregateRating([nested('itemReviewed', 'missing-item'), gProp('ratingValue', '4.4'), gProp('ratingCount', '100')]),
    ]);
    const f = has(r, 'google-review-snippet-aggregate-rating-itemreviewed-nested-unresolvable');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
    expect(r.status).toBe('partial');
  });
});

// ---------------------------------------------------------------------------
// Format and scope tests
// ---------------------------------------------------------------------------

describe('review snippet validator - formats and scope', () => {
  it('supports JSON-LD format', () => {
    const r = run([
      person(),
      product(),
      rating(),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    expect(r.status).toBe('passed');
  });

  it('supports Microdata format', () => {
    const md = [
      person(),
      product(),
      rating(),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ].map((o) => ({ ...o, format: 'microdata' as const, graphScope: 'document' }));
    const result: CrawlResult = crawl([p(md)]);
    const r = reviewSnippetValidator.validate({
      page: { finalUrl: result.pages[0]!.finalUrl, documentSignals: result.pages[0]!.documentSignals },
      observations: md,
      byId: new Map(md.map((o) => [o.id, o])),
      registry: DEFAULT_REGISTRY,
      signal: new AbortController().signal,
    });
    expect(r.status).toBe('passed');
  });

  it('supports RDFa format', () => {
    const rdfa = [
      person(),
      product(),
      rating(),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ].map((o) => ({ ...o, format: 'rdfa' as const, graphScope: 'doc' }));
    const result: CrawlResult = crawl([p(rdfa)]);
    const r = reviewSnippetValidator.validate({
      page: { finalUrl: result.pages[0]!.finalUrl, documentSignals: result.pages[0]!.documentSignals },
      observations: rdfa,
      byId: new Map(rdfa.map((o) => [o.id, o])),
      registry: DEFAULT_REGISTRY,
      signal: new AbortController().signal,
    });
    expect(r.status).toBe('passed');
  });

  it('validates multiple independent Review observations', () => {
    const p1 = entity({ id: 'item1', types: ['Product'], properties: [gProp('name', 'Item One')] });
    const p2 = entity({ id: 'item2', types: ['Product'], properties: [gProp('name', 'Item Two')] });
    const r1 = review([
      nested('author', 'author1'),
      nested('itemReviewed', 'item1'),
      nested('reviewRating', 'rating1'),
    ], { id: 'review1' });
    const r2 = review([
      nested('author', 'author1'),
      nested('itemReviewed', 'item2'),
      nested('reviewRating', 'rating1'),
    ], { id: 'review2' });
    const r = run([person(), p1, p2, rating(), r1, r2]);
    // Both reviews share the same author/rating entities → each validated independently
    expect(r.status).toBe('passed');
  });

  it('keeps graph scopes isolated', () => {
    const v1 = review([
      nested('author', 'author1'),
      nested('itemReviewed', 'item1'),
      nested('reviewRating', 'rating1'),
    ], { id: 'review1', graphScope: 'block0:default' });
    const v2 = review([
      gProp('author', 'Author Two'),
      gProp('itemReviewed', 'Item Two'),
      gProp('reviewRating', '3.0'),
    ], { id: 'review2', graphScope: 'block1:default' });
    const result: CrawlResult = crawl([p([v1, v2])]);
    const r = reviewSnippetValidator.validate({
      page: { finalUrl: result.pages[0]!.finalUrl, documentSignals: result.pages[0]!.documentSignals },
      observations: [v1, v2],
      byId: new Map([v1, v2].map((o) => [o.id, o])),
      registry: DEFAULT_REGISTRY,
      signal: new AbortController().signal,
    });
    const missingAuthor = has(r, 'google-review-snippet-missing-review-author');
    // v1 has nested author (resolvable), v2 has text author (notMeasured)
    expect(missingAuthor).toHaveLength(0);
  });

  it('runs inside the shared engine without changing other validators', () => {
    const article = entity({ id: 'art1', types: ['Article'], properties: [] });
    const obs = [
      person(),
      product(),
      rating(),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
      article,
    ];
    const result: CrawlResult = crawl([p(obs)]);
    const findings = googleFeatureRule(ctx(result));
    expect(findings.some((f) => f.rule.startsWith('google-review-snippet-'))).toBe(true);
    expect(findings.some((f) => f.rule.startsWith('google-article-'))).toBe(true);
    const reviewIds = findings.filter((f) => f.rule.startsWith('google-review-snippet-')).map((f) => f.id);
    expect(new Set(reviewIds).size).toBe(reviewIds.length);
  });
});

// ---------------------------------------------------------------------------
// Regression tests for rating bounds, omission exception, scope & subtypes
// ---------------------------------------------------------------------------

describe('review snippet validator - edge cases and hierarchy', () => {
  it('applies default worstRating=1 when only bestRating is supplied', () => {
    const r = run([
      person(),
      product(),
      rating('8', '10', null),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    expect(has(r, 'google-review-snippet-rating-value-out-of-range')).toHaveLength(0);
    expect(has(r, 'google-review-snippet-invalid-rating-boundaries')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('applies default bestRating=5 when only worstRating is supplied', () => {
    const r = run([
      person(),
      product(),
      rating('0', null, '0'),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    expect(has(r, 'google-review-snippet-rating-value-out-of-range')).toHaveLength(0);
    expect(has(r, 'google-review-snippet-invalid-rating-boundaries')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports malformed bestRating/worstRating and out-of-range fraction/percentage', () => {
    const badBounds = run([
      person(),
      product(),
      rating('4', 'ten', '1'),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    expect(has(badBounds, 'google-review-snippet-invalid-rating-boundaries')).toHaveLength(1);

    const overFraction = run([
      person(),
      product(),
      rating('12 / 10'),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    expect(has(overFraction, 'google-review-snippet-rating-value-out-of-range')).toHaveLength(1);

    const overPct = run([
      person(),
      product(),
      rating('120%'),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    expect(has(overPct, 'google-review-snippet-rating-value-out-of-range')).toHaveLength(1);

    const negDen = run([
      person(),
      product(),
      rating('6 / -10'),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    expect(has(negDen, 'google-review-snippet-invalid-rating-value')).toHaveLength(1);
  });

  it('reports missing ratingValue on a nested Rating entity', () => {
    const r = run([
      person(),
      product(),
      rating(null),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    const f = has(r, 'google-review-snippet-missing-review-rating-value');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('does not satisfy rating omission exception with unresolved/invalid author or invalid datePublished', () => {
    // Unresolved author
    const unresolvedAuthor = run([
      product(),
      review([
        nested('author', 'missing-author'),
        nested('itemReviewed', 'item1'),
        gProp('datePublished', '2024-01-15'),
      ]),
    ]);
    expect(has(unresolvedAuthor, 'google-review-snippet-review-rating-omitted-with-author-and-date')).toHaveLength(0);
    expect(has(unresolvedAuthor, 'google-review-snippet-missing-review-rating')).toHaveLength(1);

    // Author missing name
    const noNameAuthor = run([
      person(null),
      product(),
      review([
        nested('author', 'author1'),
        nested('itemReviewed', 'item1'),
        gProp('datePublished', '2024-01-15'),
      ]),
    ]);
    expect(has(noNameAuthor, 'google-review-snippet-review-rating-omitted-with-author-and-date')).toHaveLength(0);
    expect(has(noNameAuthor, 'google-review-snippet-missing-review-rating')).toHaveLength(1);

    // Invalid datePublished
    const badDate = run([
      person(),
      product(),
      review([
        nested('author', 'author1'),
        nested('itemReviewed', 'item1'),
        gProp('datePublished', 'not-a-date'),
      ]),
    ]);
    expect(has(badDate, 'google-review-snippet-review-rating-omitted-with-author-and-date')).toHaveLength(0);
    expect(has(badDate, 'google-review-snippet-missing-review-rating')).toHaveLength(1);
    expect(has(badDate, 'google-review-snippet-invalid-date-published')).toHaveLength(1);
  });

  it('prevents cross-scope and cross-format entity/parent resolution', () => {
    const aOtherScope = person('Jane Doe', { id: 'author1', graphScope: 'block1:default' });
    const item = product();
    const rat = rating();
    const rev = review([
      nested('author', 'author1'),
      nested('itemReviewed', 'item1'),
      nested('reviewRating', 'rating1'),
    ]);
    const r1 = run([aOtherScope, item, rat, rev]);
    expect(has(r1, 'google-review-snippet-review-author-nested-unresolvable')).toHaveLength(1);
    expect(r1.status).toBe('partial');

    const parentOtherFormat = entity({
      id: 'parent1',
      format: 'microdata',
      graphScope: 'document',
      types: ['Product'],
      properties: [gProp('name', 'Widget'), nested('review', 'review1')],
    });
    const r2 = run([
      person(),
      parentOtherFormat,
      rat,
      review([nested('author', 'author1'), nested('reviewRating', 'rating1')], { id: 'review1' }),
    ]);
    expect(has(r2, 'google-review-snippet-missing-review-itemreviewed')).toHaveLength(1);
    expect(r2.status).toBe('issues');
  });

  it('accepts reliably established Schema.org subtypes and flags unsupported or unestablished types', () => {
    const restaurant = entity({ id: 'item1', types: ['Restaurant'], properties: [gProp('name', "Dave's Steak House")] });
    const webApp = entity({ id: 'item2', types: ['WebApplication'], properties: [gProp('name', 'My Web App')] });
    const corpAuthor = entity({ id: 'author1', types: ['Corporation'], properties: [gProp('name', 'Acme Corp')] });

    const r1 = run([
      corpAuthor,
      restaurant,
      rating(),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ]);
    expect(has(r1, 'google-review-snippet-review-itemreviewed-not-supported-type')).toHaveLength(0);
    expect(has(r1, 'google-review-snippet-review-author-not-person-or-organization')).toHaveLength(0);
    expect(has(r1, 'google-review-snippet-review-self-serving-not-measured')).toHaveLength(1);

    const r2 = run([
      person(),
      webApp,
      aggregateRating([nested('itemReviewed', 'item2'), gProp('ratingValue', '4.5'), gProp('ratingCount', '12')]),
    ]);
    expect(has(r2, 'google-review-snippet-aggregate-rating-itemreviewed-not-supported-type')).toHaveLength(0);

    // Incomplete custom registry where parent of CustomFoodPlace is Missing -> isSubtypeOf returns null -> NOT accepted
    const incompleteReg = VocabularyRegistry.fromJson({
      ...DEFAULT_REGISTRY.metadata && { metadata: DEFAULT_REGISTRY.metadata },
      types: {
        LocalBusiness: { parents: ['Organization'] },
        Organization: { parents: ['Thing'] },
        Thing: { parents: [] },
        CustomFoodPlace: { parents: ['MissingParent'] },
      },
      properties: {},
      enumerations: {},
      retiredTypes: [],
      retiredProperties: [],
    });
    const customItem = entity({ id: 'item1', types: ['CustomFoodPlace'], properties: [gProp('name', 'Unknown Place')] });
    const obs = [
      person(),
      customItem,
      rating(),
      review([nested('author', 'author1'), nested('itemReviewed', 'item1'), nested('reviewRating', 'rating1')]),
    ];
    const result: CrawlResult = crawl([p(obs)]);
    const r3 = reviewSnippetValidator.validate({
      page: { finalUrl: result.pages[0]!.finalUrl, documentSignals: result.pages[0]!.documentSignals },
      observations: obs,
      byId: new Map(obs.map((o) => [o.id, o])),
      registry: incompleteReg,
      signal: new AbortController().signal,
    });
    expect(has(r3, 'google-review-snippet-review-itemreviewed-not-supported-type')).toHaveLength(1);
  });
});
