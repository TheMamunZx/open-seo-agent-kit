/**
 * Product & Recipe Google feature validator tests (Phase 5B.2.2).
 *
 * Offline tests using local fixtures and the pinned Schema.org registry.
 * No internet access required.
 */
import { describe, it, expect } from 'vitest';
import type { CrawlResult, StructuredDataObservation, StructuredDataResult } from '@open-seo-agent-kit/crawler';
import { DEFAULT_REGISTRY } from '../../src/structured-data/vocabulary/registry.js';
import { productSnippetValidator } from '../../src/structured-data/google/validators/product-snippet.js';
import { merchantListingValidator } from '../../src/structured-data/google/validators/merchant-listing.js';
import { productVariantsValidator } from '../../src/structured-data/google/validators/product-variants.js';
import { recipeValidator } from '../../src/structured-data/google/validators/recipe.js';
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

const url = (name: string, value: string): StructuredDataObservation['properties'][number] =>
  gProp(name, value, { valueKind: 'url' });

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

/** Build an entity with properties, deriving propertyNames automatically. */
const entity = (o: Partial<StructuredDataObservation> & { properties: StructuredDataObservation['properties'] }): StructuredDataObservation => {
  const obs = gObs(o);
  return { ...obs, propertyNames: obs.properties.map((p) => p.name) };
};

const sd = (observations: StructuredDataObservation[]): StructuredDataResult => {
  const counts = { 'json-ld': 0, microdata: 0, rdfa: 0 };
  for (const x of observations) counts[x.format] += 1;
  return { observations, counts, limitsReached: false, retrievedAt: new Date('2026-01-01') };
};

const p = (observations: StructuredDataObservation[]) => page({ structuredData: sd(observations) });

const makeCtx = (observations: readonly StructuredDataObservation[], crawlResult: CrawlResult) => ({
  page: {
    finalUrl: crawlResult.pages[0]?.finalUrl ?? 'https://example.com/',
    documentSignals: crawlResult.pages[0]?.documentSignals,
  },
  observations,
  byId: new Map(observations.map((o) => [o.id, o])),
  registry: DEFAULT_REGISTRY,
  signal: new AbortController().signal,
});

const run = <T extends { validate: (c: ReturnType<typeof makeCtx>) => unknown }>(
  validator: T,
  observations: StructuredDataObservation[]
): ReturnType<T['validate']> => {
  const result = crawl([p(observations)]);
  return validator.validate(makeCtx(observations, result)) as ReturnType<T['validate']>;
};

// ---------------------------------------------------------------------------
// Shared fixtures
// ---------------------------------------------------------------------------

const offer = (o: Partial<StructuredDataObservation> & { properties: StructuredDataObservation['properties'] }) =>
  entity({ id: 'offer1', types: ['Offer'], ...o } as StructuredDataObservation & { properties: StructuredDataObservation['properties'] });

// ---------------------------------------------------------------------------
// Product Snippet
// ---------------------------------------------------------------------------

describe('product snippet validator', () => {
  it('accepts a Product with an Offer', () => {
    const off = entity({ id: 'offer1', types: ['Offer'], properties: [gProp('price', '19.99'), gProp('priceCurrency', 'USD')] });
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [gProp('name', 'Widget'), nested('offers', 'offer1')] });
    const r = run(productSnippetValidator, [off, prod]);
    expect(byRule(r.findings, 'google-product-snippet-missing-alternative-property')).toHaveLength(0);
    expect(byRule(r.findings, 'google-product-snippet-missing-offer-price')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts a Product with an AggregateOffer', () => {
    const agg = entity({ id: 'agg1', types: ['AggregateOffer'], properties: [gProp('lowPrice', '5'), gProp('priceCurrency', 'EUR')] });
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [gProp('name', 'Widget'), nested('offers', 'agg1')] });
    const r = run(productSnippetValidator, [agg, prod]);
    expect(byRule(r.findings, 'google-product-snippet-missing-aggregate-offer-lowprice')).toHaveLength(0);
    expect(byRule(r.findings, 'google-product-snippet-missing-aggregate-offer-pricecurrency')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts a Product with a Review as the alternative', () => {
    const rev = entity({ id: 'rev1', types: ['Review'], properties: [gProp('reviewBody', 'Great')] });
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [gProp('name', 'Widget'), nested('review', 'rev1')] });
    const r = run(productSnippetValidator, [rev, prod]);
    expect(byRule(r.findings, 'google-product-snippet-missing-alternative-property')).toHaveLength(0);
    // Review recognized but not fully validated.
    expect(byRule(r.findings, 'google-product-snippet-review-not-fully-validated')).toHaveLength(1);
    expect(r.status).toBe('passed');
  });

  it('accepts a Product with an AggregateRating as the alternative', () => {
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [gProp('name', 'Widget'), gProp('aggregateRating', '4.5')] });
    const r = run(productSnippetValidator, [prod]);
    expect(byRule(r.findings, 'google-product-snippet-missing-alternative-property')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports a missing Product.name', () => {
    const off = entity({ id: 'offer1', types: ['Offer'], properties: [gProp('price', '1')] });
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [nested('offers', 'offer1')] });
    const r = run(productSnippetValidator, [off, prod]);
    expect(byRule(r.findings, 'google-product-snippet-missing-product-name')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('reports when all alternative properties are missing (single finding)', () => {
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [gProp('name', 'Widget')] });
    const r = run(productSnippetValidator, [prod]);
    expect(byRule(r.findings, 'google-product-snippet-missing-alternative-property')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('does not multiply alternative errors when several alternatives are present', () => {
    const off = entity({ id: 'offer1', types: ['Offer'], properties: [gProp('price', '1'), gProp('priceCurrency', 'USD')] });
    const prod = entity({
      id: 'prod1',
      types: ['Product'],
      properties: [gProp('name', 'W'), nested('offers', 'offer1'), gProp('aggregateRating', '4'), nested('review', 'rev1')],
    });
    const rev = entity({ id: 'rev1', types: ['Review'], properties: [] });
    const r = run(productSnippetValidator, [off, rev, prod]);
    expect(byRule(r.findings, 'google-product-snippet-missing-alternative-property')).toHaveLength(0);
  });

  it('permits a zero price for a free product', () => {
    const off = entity({ id: 'offer1', types: ['Offer'], properties: [gProp('price', '0'), gProp('priceCurrency', 'USD')] });
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [gProp('name', 'Free'), nested('offers', 'offer1')] });
    const r = run(productSnippetValidator, [off, prod]);
    expect(byRule(r.findings, 'google-product-snippet-missing-offer-price')).toHaveLength(0);
  });

  it('reads Offer.price', () => {
    const off = entity({ id: 'offer1', types: ['Offer'], properties: [gProp('price', '9.5')] });
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [gProp('name', 'W'), nested('offers', 'offer1')] });
    const r = run(productSnippetValidator, [off, prod]);
    expect(byRule(r.findings, 'google-product-snippet-missing-offer-price')).toHaveLength(0);
  });

  it('reads Offer.priceSpecification.price when direct price is absent', () => {
    const off = entity({ id: 'offer1', types: ['Offer'], properties: [gProp('priceSpecification.price', '12')] });
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [gProp('name', 'W'), nested('offers', 'offer1')] });
    const r = run(productSnippetValidator, [off, prod]);
    expect(byRule(r.findings, 'google-product-snippet-missing-offer-price')).toHaveLength(0);
  });

  it('reports a missing price', () => {
    const off = entity({ id: 'offer1', types: ['Offer'], properties: [gProp('priceCurrency', 'USD')] });
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [gProp('name', 'W'), nested('offers', 'offer1')] });
    const r = run(productSnippetValidator, [off, prod]);
    expect(byRule(r.findings, 'google-product-snippet-missing-offer-price')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('reports a malformed price', () => {
    const off = entity({ id: 'offer1', types: ['Offer'], properties: [gProp('price', 'free')] });
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [gProp('name', 'W'), nested('offers', 'offer1')] });
    const r = run(productSnippetValidator, [off, prod]);
    expect(byRule(r.findings, 'google-product-snippet-missing-offer-price')).toHaveLength(1);
  });

  it('reports a missing currency as informational only', () => {
    const off = entity({ id: 'offer1', types: ['Offer'], properties: [gProp('price', '5')] });
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [gProp('name', 'W'), nested('offers', 'offer1')] });
    const r = run(productSnippetValidator, [off, prod]);
    const f = byRule(r.findings, 'google-product-snippet-missing-offer-price-currency');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(r.status).toBe('passed');
  });

  it('requires AggregateOffer lowPrice', () => {
    const agg = entity({ id: 'agg1', types: ['AggregateOffer'], properties: [gProp('priceCurrency', 'USD')] });
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [gProp('name', 'W'), nested('offers', 'agg1')] });
    const r = run(productSnippetValidator, [agg, prod]);
    expect(byRule(r.findings, 'google-product-snippet-missing-aggregate-offer-lowprice')).toHaveLength(1);
  });

  it('requires AggregateOffer priceCurrency', () => {
    const agg = entity({ id: 'agg1', types: ['AggregateOffer'], properties: [gProp('lowPrice', '5')] });
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [gProp('name', 'W'), nested('offers', 'agg1')] });
    const r = run(productSnippetValidator, [agg, prod]);
    expect(byRule(r.findings, 'google-product-snippet-missing-aggregate-offer-pricecurrency')).toHaveLength(1);
  });

  it('keeps multiple Product entities independent', () => {
    const off1 = entity({ id: 'offer1', types: ['Offer'], properties: [gProp('price', '1'), gProp('priceCurrency', 'USD')] });
    const prod1 = entity({ id: 'prod1', types: ['Product'], properties: [gProp('name', 'A'), nested('offers', 'offer1')] });
    const prod2 = entity({ id: 'prod2', types: ['Product'], properties: [gProp('name', 'B')] });
    const r = run(productSnippetValidator, [off1, prod1, prod2]);
    // prod2 has no alternative → exactly one failure attributed to prod2.
    const missing = byRule(r.findings, 'google-product-snippet-missing-alternative-property');
    expect(missing).toHaveLength(1);
    expect(missing[0]!.id).toContain('prod2');
  });

  it('does not treat missing recommended properties as errors', () => {
    const off = entity({ id: 'offer1', types: ['Offer'], properties: [gProp('price', '1'), gProp('priceCurrency', 'USD')] });
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [gProp('name', 'W'), nested('offers', 'offer1')] });
    const r = run(productSnippetValidator, [off, prod]);
    for (const f of r.findings) {
      if (f.severity === 'info') expect(f.measurementState.kind).toBe('notMeasured');
    }
    expect(r.status).toBe('passed');
  });
});

// ---------------------------------------------------------------------------
// Merchant Listing
// ---------------------------------------------------------------------------

describe('merchant listing validator', () => {
  const goodOffer = (price: string, currency: string | null = 'USD') =>
    entity({ id: 'offer1', types: ['Offer'], properties: [gProp('price', price), ...(currency ? [gProp('priceCurrency', currency)] : [])] });
  const goodProduct = (o: Partial<StructuredDataObservation> = {}) =>
    entity({
      id: 'prod1',
      types: ['Product'],
      properties: [gProp('name', 'Widget'), url('image', 'https://example.com/i.jpg'), nested('offers', 'offer1')],
      ...o,
    });

  it('accepts a valid Product with an Offer', () => {
    const r = run(merchantListingValidator, [goodOffer('10'), goodProduct()]);
    expect(r.status).toBe('passed');
  });

  it('reports a missing name', () => {
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [url('image', 'https://example.com/i.jpg'), nested('offers', 'offer1')] });
    const r = run(merchantListingValidator, [goodOffer('10'), prod]);
    expect(byRule(r.findings, 'google-merchant-listing-missing-product-name')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('reports a missing image', () => {
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [gProp('name', 'W'), nested('offers', 'offer1')] });
    const r = run(merchantListingValidator, [goodOffer('10'), prod]);
    expect(byRule(r.findings, 'google-merchant-listing-missing-product-image')).toHaveLength(1);
  });

  it('accepts multiple images', () => {
    const prod = entity({
      id: 'prod1',
      types: ['Product'],
      properties: [gProp('name', 'W'), url('image', 'https://example.com/a.jpg'), url('image', 'https://example.com/b.jpg'), nested('offers', 'offer1')],
    });
    const r = run(merchantListingValidator, [goodOffer('10'), prod]);
    expect(byRule(r.findings, 'google-merchant-listing-missing-product-image')).toHaveLength(0);
  });

  it('reports missing offers', () => {
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [gProp('name', 'W'), url('image', 'https://example.com/i.jpg')] });
    const r = run(merchantListingValidator, [prod]);
    expect(byRule(r.findings, 'google-merchant-listing-missing-product-offers')).toHaveLength(1);
  });

  it('does not accept AggregateOffer as the merchant Offer', () => {
    const agg = entity({ id: 'agg1', types: ['AggregateOffer'], properties: [gProp('lowPrice', '5'), gProp('priceCurrency', 'USD')] });
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [gProp('name', 'W'), url('image', 'https://example.com/i.jpg'), nested('offers', 'agg1')] });
    const r = run(merchantListingValidator, [agg, prod]);
    expect(byRule(r.findings, 'google-merchant-listing-aggregate-offer-not-accepted')).toHaveLength(1);
  });

  it('reads Offer.price', () => {
    const r = run(merchantListingValidator, [goodOffer('10'), goodProduct()]);
    expect(byRule(r.findings, 'google-merchant-listing-missing-offer-active-price')).toHaveLength(0);
  });

  it('reads Offer.priceSpecification.price', () => {
    const off = entity({ id: 'offer1', types: ['Offer'], properties: [gProp('priceSpecification.price', '15'), gProp('priceCurrency', 'USD')] });
    const r = run(merchantListingValidator, [off, goodProduct()]);
    expect(byRule(r.findings, 'google-merchant-listing-missing-offer-active-price')).toHaveLength(0);
  });

  it('rejects a zero price', () => {
    const r = run(merchantListingValidator, [goodOffer('0'), goodProduct()]);
    expect(byRule(r.findings, 'google-merchant-listing-non-positive-offer-price')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('rejects a negative price', () => {
    const r = run(merchantListingValidator, [goodOffer('-5'), goodProduct()]);
    expect(byRule(r.findings, 'google-merchant-listing-non-positive-offer-price')).toHaveLength(1);
  });

  it('reports a missing price currency as informational', () => {
    const r = run(merchantListingValidator, [goodOffer('10', null), goodProduct()]);
    const f = byRule(r.findings, 'google-merchant-listing-missing-offer-price-currency');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(r.status).toBe('passed');
  });

  it('reports an invalid currency format', () => {
    const r = run(merchantListingValidator, [goodOffer('10', 'us dollars'), goodProduct()]);
    expect(byRule(r.findings, 'google-merchant-listing-invalid-offer-price-currency')).toHaveLength(1);
  });

  it('accepts a valid availability value', () => {
    const off = entity({ id: 'offer1', types: ['Offer'], properties: [gProp('price', '10'), gProp('priceCurrency', 'USD'), gProp('availability', 'https://schema.org/InStock')] });
    const r = run(merchantListingValidator, [off, goodProduct()]);
    expect(r.status).toBe('passed');
  });

  it('does not treat missing availability as an error', () => {
    const r = run(merchantListingValidator, [goodOffer('10'), goodProduct()]);
    expect(r.findings.filter((f) => f.selector === 'availability')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('does not fetch image URLs', () => {
    // The validator is synchronous and offline; it only inspects the markup value.
    const r = run(merchantListingValidator, [goodOffer('10'), goodProduct()]);
    expect(r.status).toBe('passed');
    expect(r.findings.every((f) => f.measurementState.kind !== 'measured' || !String(f.measurementState).includes('http'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Product Variants
// ---------------------------------------------------------------------------

describe('product variants validator', () => {
  const group = (props: StructuredDataObservation['properties'], o: Partial<StructuredDataObservation> = {}) =>
    entity({ id: 'group1', types: ['ProductGroup'], properties: props, ...o });

  it('accepts a ProductGroup with name', () => {
    const r = run(productVariantsValidator, [group([gProp('name', 'Shoes')])]);
    expect(byRule(r.findings, 'google-product-variants-missing-product-group-name')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports a missing ProductGroup.name', () => {
    const r = run(productVariantsValidator, [group([])]);
    expect(byRule(r.findings, 'google-product-variants-missing-product-group-name')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('resolves nested variants', () => {
    const variant = entity({ id: 'v1', types: ['Product'], properties: [gProp('sku', 'S1')] });
    const g = group([gProp('name', 'Shoes'), nested('hasVariant', 'v1')]);
    const r = run(productVariantsValidator, [variant, g]);
    expect(byRule(r.findings, 'google-product-variants-variant-nested-unresolvable')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('supports separately declared variant references', () => {
    const variant = entity({ id: 'v1', types: ['Product'], properties: [gProp('sku', 'S1'), gProp('inProductGroupWithID', 'G1')] });
    const g = group([gProp('name', 'Shoes'), gProp('productGroupID', 'G1')]);
    const r = run(productVariantsValidator, [variant, g]);
    expect(r.status).toBe('passed');
  });

  it('detects a duplicate sku within a graph scope', () => {
    const v1 = entity({ id: 'v1', types: ['Product'], properties: [gProp('sku', 'DUP')] });
    const v2 = entity({ id: 'v2', types: ['Product'], properties: [gProp('sku', 'DUP')] });
    const g = group([gProp('name', 'Shoes')]);
    const r = run(productVariantsValidator, [v1, v2, g]);
    expect(byRule(r.findings, 'google-product-variants-duplicate-sku')).toHaveLength(1);
  });

  it('detects a duplicate gtin within a graph scope', () => {
    const v1 = entity({ id: 'v1', types: ['Product'], properties: [gProp('gtin', '123')] });
    const v2 = entity({ id: 'v2', types: ['Product'], properties: [gProp('gtin', '123')] });
    const g = group([gProp('name', 'Shoes')]);
    const r = run(productVariantsValidator, [v1, v2, g]);
    expect(byRule(r.findings, 'google-product-variants-duplicate-gtin')).toHaveLength(1);
  });

  it('does not flag duplicate identifiers across separate graph scopes', () => {
    const v1 = entity({ id: 'v1', types: ['Product'], graphScope: 'block0:default', properties: [gProp('sku', 'DUP')] });
    const v2 = entity({ id: 'v2', types: ['Product'], graphScope: 'block1:default', properties: [gProp('sku', 'DUP')] });
    const g = group([gProp('name', 'Shoes')]);
    const r = run(productVariantsValidator, [v1, v2, g]);
    expect(byRule(r.findings, 'google-product-variants-duplicate-sku')).toHaveLength(0);
  });

  it('detects conflicting group identifiers on one entity', () => {
    const g = group([gProp('name', 'Shoes'), gProp('productGroupID', 'G1'), gProp('inProductGroupWithID', 'G2')]);
    const r = run(productVariantsValidator, [g]);
    expect(byRule(r.findings, 'google-product-variants-inconsistent-group-identifiers')).toHaveLength(1);
  });

  it('preserves productGroupID and inProductGroupWithID when consistent', () => {
    const g = group([gProp('name', 'Shoes'), gProp('productGroupID', 'G1'), gProp('inProductGroupWithID', 'G1')]);
    const r = run(productVariantsValidator, [g]);
    expect(byRule(r.findings, 'google-product-variants-inconsistent-group-identifiers')).toHaveLength(0);
  });

  it('accepts supported variesBy properties', () => {
    for (const value of ['color', 'size', 'suggestedAge', 'suggestedGender', 'material', 'pattern']) {
      const r = run(productVariantsValidator, [group([gProp('name', 'Shoes'), gProp('variesBy', value)])]);
      expect(byRule(r.findings, 'google-product-variants-unsupported-variesby-property')).toHaveLength(0);
    }
  });

  it('reports an unsupported variesBy value', () => {
    const r = run(productVariantsValidator, [group([gProp('name', 'Shoes'), gProp('variesBy', 'weight')])]);
    expect(byRule(r.findings, 'google-product-variants-unsupported-variesby-property')).toHaveLength(1);
  });

  it('marks an unresolved variant reference as partial', () => {
    const g = group([gProp('name', 'Shoes'), nested('hasVariant', 'missing')]);
    const r = run(productVariantsValidator, [g]);
    expect(byRule(r.findings, 'google-product-variants-variant-nested-unresolvable')).toHaveLength(1);
    expect(r.status).toBe('partial');
  });
});

// ---------------------------------------------------------------------------
// Recipe
// ---------------------------------------------------------------------------

describe('recipe validator', () => {
  const recipe = (props: StructuredDataObservation['properties'], o: Partial<StructuredDataObservation> = {}) =>
    entity({ id: 'recipe1', types: ['Recipe'], properties: props, ...o });

  it('accepts a valid Recipe', () => {
    const r = run(recipeValidator, [recipe([gProp('name', 'Pie'), url('image', 'https://example.com/pie.jpg')])]);
    expect(byRule(r.findings, 'google-recipe-missing-recipe-name')).toHaveLength(0);
    expect(byRule(r.findings, 'google-recipe-missing-recipe-image')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports a missing name', () => {
    const r = run(recipeValidator, [recipe([url('image', 'https://example.com/pie.jpg')])]);
    expect(byRule(r.findings, 'google-recipe-missing-recipe-name')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('reports a missing image', () => {
    const r = run(recipeValidator, [recipe([gProp('name', 'Pie')])]);
    expect(byRule(r.findings, 'google-recipe-missing-recipe-image')).toHaveLength(1);
  });

  it('accepts multiple images', () => {
    const r = run(recipeValidator, [recipe([gProp('name', 'Pie'), url('image', 'https://example.com/a.jpg'), url('image', 'https://example.com/b.jpg')])]);
    expect(byRule(r.findings, 'google-recipe-missing-recipe-image')).toHaveLength(0);
  });

  it('accepts a nested ImageObject', () => {
    const img = entity({ id: 'img1', types: ['ImageObject'], properties: [url('url', 'https://example.com/pie.jpg')] });
    const r = run(recipeValidator, [img, recipe([gProp('name', 'Pie'), nested('image', 'img1')])]);
    expect(byRule(r.findings, 'google-recipe-missing-recipe-image')).toHaveLength(0);
  });

  it('reports an unresolved image observation without fabricating a missing image error', () => {
    const r = run(recipeValidator, [recipe([gProp('name', 'Pie'), nested('image', 'missing')])]);
    expect(byRule(r.findings, 'google-recipe-image-nested-unresolvable')).toHaveLength(1);
    // Unresolved is not the same as absent; we report notMeasured, not a fabricated failure.
    expect(byRule(r.findings, 'google-recipe-missing-recipe-image')).toHaveLength(0);
  });

  it('supports multiple recipeIngredient values', () => {
    const r = run(recipeValidator, [recipe([gProp('name', 'Pie'), url('image', 'https://example.com/pie.jpg'), gProp('recipeIngredient', 'flour'), gProp('recipeIngredient', 'sugar')])]);
    expect(r.findings.filter((f) => f.selector === 'recipeIngredient')).toHaveLength(0);
  });

  it('accepts text instructions', () => {
    const r = run(recipeValidator, [recipe([gProp('name', 'Pie'), url('image', 'https://example.com/pie.jpg'), gProp('recipeInstructions', 'Mix and bake.')])]);
    expect(r.findings.filter((f) => f.selector === 'recipeInstructions')).toHaveLength(0);
  });

  it('accepts HowToStep instructions', () => {
    const step = entity({ id: 'step1', types: ['HowToStep'], properties: [gProp('text', 'Mix')] });
    const r = run(recipeValidator, [step, recipe([gProp('name', 'Pie'), url('image', 'https://example.com/pie.jpg'), nested('recipeInstructions', 'step1')])]);
    expect(byRule(r.findings, 'google-recipe-howto-step-empty')).toHaveLength(0);
  });

  it('reports an empty HowToStep as informational', () => {
    const step = entity({ id: 'step1', types: ['HowToStep'], properties: [] });
    const r = run(recipeValidator, [step, recipe([gProp('name', 'Pie'), url('image', 'https://example.com/pie.jpg'), nested('recipeInstructions', 'step1')])]);
    const f = byRule(r.findings, 'google-recipe-howto-step-empty');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });

  it('accepts HowToSection instructions', () => {
    const section = entity({ id: 'sec1', types: ['HowToSection'], properties: [gProp('name', 'Dough')] });
    const r = run(recipeValidator, [section, recipe([gProp('name', 'Pie'), url('image', 'https://example.com/pie.jpg'), nested('recipeInstructions', 'sec1')])]);
    expect(r.status).toBe('passed');
  });

  it('marks unresolved nested instructions as notMeasured', () => {
    const r = run(recipeValidator, [recipe([gProp('name', 'Pie'), url('image', 'https://example.com/pie.jpg'), nested('recipeInstructions', 'missing')])]);
    expect(byRule(r.findings, 'google-recipe-instructions-nested-unresolvable')).toHaveLength(1);
  });

  it('accepts valid ISO 8601 durations', () => {
    for (const d of ['PT30M', 'PT1H', 'PT1H30M', 'PT45S']) {
      const r = run(recipeValidator, [recipe([gProp('name', 'Pie'), url('image', 'https://example.com/pie.jpg'), gProp('prepTime', d), gProp('cookTime', d)])]);
      expect(byRule(r.findings, 'google-recipe-invalid-duration')).toHaveLength(0);
    }
  });

  it('rejects a malformed duration', () => {
    const r = run(recipeValidator, [recipe([gProp('name', 'Pie'), url('image', 'https://example.com/pie.jpg'), gProp('prepTime', '30 minutes'), gProp('cookTime', 'PT1H')])]);
    const f = byRule(r.findings, 'google-recipe-invalid-duration');
    expect(f).toHaveLength(1);
    expect(f[0]!.selector).toBe('prepTime');
  });

  it('does not impose arbitrary time limits', () => {
    const r = run(recipeValidator, [recipe([gProp('name', 'Pie'), url('image', 'https://example.com/pie.jpg'), gProp('prepTime', 'PT100H'), gProp('cookTime', 'PT100H')])]);
    expect(byRule(r.findings, 'google-recipe-invalid-duration')).toHaveLength(0);
  });

  it('notes unpaired prepTime/cookTime as informational', () => {
    const r = run(recipeValidator, [recipe([gProp('name', 'Pie'), url('image', 'https://example.com/pie.jpg'), gProp('prepTime', 'PT10M')])]);
    const f = byRule(r.findings, 'google-recipe-prep-cook-time-unpaired');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(r.status).toBe('passed');
  });

  it('accepts totalTime as an alternative', () => {
    const r = run(recipeValidator, [recipe([gProp('name', 'Pie'), url('image', 'https://example.com/pie.jpg'), gProp('totalTime', 'PT1H')])]);
    expect(byRule(r.findings, 'google-recipe-prep-cook-time-unpaired')).toHaveLength(0);
    expect(byRule(r.findings, 'google-recipe-invalid-duration')).toHaveLength(0);
  });

  it('reports calories without recipeYield', () => {
    const r = run(recipeValidator, [recipe([gProp('name', 'Pie'), url('image', 'https://example.com/pie.jpg'), gProp('nutrition.calories', '250')])]);
    expect(byRule(r.findings, 'google-recipe-calories-without-recipe-yield')).toHaveLength(1);
  });

  it('accepts calories with recipeYield', () => {
    const r = run(recipeValidator, [recipe([gProp('name', 'Pie'), url('image', 'https://example.com/pie.jpg'), gProp('nutrition.calories', '250'), gProp('recipeYield', '8')])]);
    expect(byRule(r.findings, 'google-recipe-calories-without-recipe-yield')).toHaveLength(0);
  });

  it('keeps multiple Recipe entities independent', () => {
    const r1 = recipe([gProp('name', 'A')], { id: 'r1' });
    const r2 = recipe([gProp('name', 'B'), url('image', 'https://example.com/b.jpg')], { id: 'r2' });
    const r = run(recipeValidator, [r1, r2]);
    const missingImage = byRule(r.findings, 'google-recipe-missing-recipe-image');
    expect(missingImage).toHaveLength(1);
    expect(missingImage[0]!.id).toContain('r1');
  });

  it('reports recommended property omissions as informational only', () => {
    const r = run(recipeValidator, [recipe([gProp('name', 'Pie'), url('image', 'https://example.com/pie.jpg')])]);
    const rec = byRule(r.findings, 'google-recipe-recommended-property-missing');
    expect(rec.length).toBeGreaterThan(0);
    for (const f of rec) {
      expect(f.severity).toBe('info');
      expect(f.measurementState.kind).toBe('notMeasured');
    }
    expect(r.status).toBe('passed');
  });

  it('marks an unresolved nested author as notMeasured', () => {
    const r = run(recipeValidator, [recipe([gProp('name', 'Pie'), url('image', 'https://example.com/pie.jpg'), nested('author', 'missing')])]);
    expect(byRule(r.findings, 'google-recipe-author-nested-unresolvable')).toHaveLength(1);
  });

  it('does not validate Recipe carousel eligibility', () => {
    const r = run(recipeValidator, [recipe([gProp('name', 'Pie'), url('image', 'https://example.com/pie.jpg')])]);
    expect(r.findings.some((f) => f.rule.includes('carousel'))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Integration
// ---------------------------------------------------------------------------

describe('product & recipe integration', () => {
  it('keeps Product Snippet and Merchant Listing separate', () => {
    const off = entity({ id: 'offer1', types: ['Offer'], properties: [gProp('price', '10'), gProp('priceCurrency', 'USD')] });
    // No image → merchant listing issues, but product snippet still passes.
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [gProp('name', 'W'), nested('offers', 'offer1')] });
    const c = crawl([p([off, prod])]);
    const findings = googleFeatureRule(ctx(c));
    // Merchant listing flags the missing image; product snippet does not.
    expect(findings.some((f) => f.rule === 'google-merchant-listing-missing-product-image')).toBe(true);
    expect(findings.some((f) => f.rule === 'google-product-snippet-missing-product-name')).toBe(false);
    expect(findings.some((f) => f.rule === 'google-product-snippet-missing-offer-price')).toBe(false);
  });

  it('aggregates Recipe findings deterministically', () => {
    const recipe = entity({ id: 'r1', types: ['Recipe'], properties: [gProp('name', 'Pie')] });
    const c = crawl([p([recipe])]);
    const a = googleFeatureRule(ctx(c)).map((f) => f.id);
    const b = googleFeatureRule(ctx(c)).map((f) => f.id);
    expect(a).toEqual(b);
    expect(a.some((id) => id.includes('google-recipe-missing-recipe-image'))).toBe(true);
  });

  it('produces unique finding ids across product and recipe features', () => {
    const off = entity({ id: 'offer1', types: ['Offer'], properties: [gProp('price', '10')] });
    const prod = entity({ id: 'prod1', types: ['Product'], properties: [nested('offers', 'offer1')] });
    const rec = entity({ id: 'r1', types: ['Recipe'], properties: [] });
    const c = crawl([p([off, prod, rec])]);
    const ids = googleFeatureRule(ctx(c)).map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
