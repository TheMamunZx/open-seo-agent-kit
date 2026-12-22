/**
 * Google SoftwareApplication feature validator tests (Phase 5B.2.12).
 *
 * Offline tests using local fixtures and the pinned Schema.org registry.
 * No internet access required.
 */
import { describe, it, expect } from 'vitest';
import type { CrawlResult, StructuredDataObservation, StructuredDataResult } from '@open-seo-agent-kit/crawler';
import { DEFAULT_REGISTRY } from '../../src/structured-data/vocabulary/registry.js';
import { softwareAppValidator } from '../../src/structured-data/google/validators/software-app.js';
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
  return softwareAppValidator.validate({
    page: { finalUrl: result.pages[0]!.finalUrl, documentSignals: result.pages[0]!.documentSignals },
    observations,
    byId: new Map(observations.map((o) => [o.id, o])),
    registry: DEFAULT_REGISTRY,
    signal: new AbortController().signal,
  });
};

const has = (r: ReturnType<typeof run>, rule: string) => byRule(r.findings, rule);

// Shared fixtures -----------------------------------------------------------

const offer = (props: StructuredDataObservation['properties'], o: Partial<StructuredDataObservation> = {}) =>
  entity({ id: 'offer1', types: ['Offer'], properties: props, ...o });

const aggregateRating = (props: StructuredDataObservation['properties'], o: Partial<StructuredDataObservation> = {}) =>
  entity({ id: 'agg1', types: ['AggregateRating'], properties: props, ...o });

const review = (props: StructuredDataObservation['properties'], o: Partial<StructuredDataObservation> = {}) =>
  entity({ id: 'rev1', types: ['Review'], properties: props, ...o });

const app = (props: StructuredDataObservation['properties'], o: Partial<StructuredDataObservation> = {}) =>
  entity({ id: 'app1', types: ['SoftwareApplication'], properties: props, ...o });

/** A fully valid app: name, Offer price 0, AggregateRating. */
const validApp = (props: StructuredDataObservation['properties'] = []) =>
  app([
    gProp('name', 'Awesome App'),
    nested('offers', 'offer1'),
    nested('aggregateRating', 'agg1'),
    ...props,
  ]);

const baseSupport = () => [
  offer([gProp('price', '0')]),
  aggregateRating([gProp('ratingValue', '4.5'), gProp('ratingCount', '10')]),
];

// ---------------------------------------------------------------------------
// Valid applications
// ---------------------------------------------------------------------------

describe('software app validator - valid applications', () => {
  it('accepts a valid free SoftwareApplication', () => {
    const r = run([validApp(), ...baseSupport()]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-software-app-missing-name')).toHaveLength(0);
    expect(has(r, 'google-software-app-missing-offers')).toHaveLength(0);
    expect(has(r, 'google-software-app-missing-rating-or-review')).toHaveLength(0);
  });

  it('accepts a valid paid SoftwareApplication', () => {
    const r = run([
      validApp(),
      offer([gProp('price', '19.99'), gProp('priceCurrency', 'USD')]),
      aggregateRating([gProp('ratingValue', '4.5'), gProp('ratingCount', '10')]),
    ]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-software-app-invalid-offer-price')).toHaveLength(0);
    expect(has(r, 'google-software-app-missing-offer-price-currency')).toHaveLength(0);
  });

  it('matches SoftwareApplication', () => {
    const r = run([validApp(), ...baseSupport()]);
    expect(r.findings.length).toBeGreaterThan(0); // validator ran
  });

  it('matches MobileApplication', () => {
    const r = run([
      app([gProp('name', 'Mobile App'), nested('offers', 'offer1'), nested('aggregateRating', 'agg1')], {
        types: ['MobileApplication'],
      }),
      ...baseSupport(),
    ]);
    expect(has(r, 'google-software-app-missing-name')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('matches WebApplication', () => {
    const r = run([
      app([gProp('name', 'Web App'), nested('offers', 'offer1'), nested('aggregateRating', 'agg1')], {
        types: ['WebApplication'],
      }),
      ...baseSupport(),
    ]);
    expect(has(r, 'google-software-app-missing-name')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });
});

// ---------------------------------------------------------------------------
// name
// ---------------------------------------------------------------------------

describe('software app validator - name', () => {
  it('reports a missing name', () => {
    const r = run([app([nested('offers', 'offer1'), nested('aggregateRating', 'agg1')]), ...baseSupport()]);
    const f = has(r, 'google-software-app-missing-name');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('reports an empty name', () => {
    const r = run([app([gProp('name', ''), nested('offers', 'offer1'), nested('aggregateRating', 'agg1')]), ...baseSupport()]);
    const f = has(r, 'google-software-app-missing-name');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
  });
});

// ---------------------------------------------------------------------------
// offers / price
// ---------------------------------------------------------------------------

describe('software app validator - offers and price', () => {
  it('reports missing offers', () => {
    const r = run([app([gProp('name', 'App'), nested('aggregateRating', 'agg1')]), aggregateRating([gProp('ratingValue', '4.5')])]);
    const f = has(r, 'google-software-app-missing-offers');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('reports an offers entity of the wrong type', () => {
    const notOffer = entity({ id: 'offer1', types: ['Product'], properties: [gProp('name', 'Widget')] });
    const r = run([app([gProp('name', 'App'), nested('offers', 'offer1'), nested('aggregateRating', 'agg1')]), notOffer, aggregateRating([gProp('ratingValue', '4.5')])]);
    const f = has(r, 'google-software-app-offer-unexpected-type');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
  });

  it('reports a missing price', () => {
    const r = run([validApp(), offer([]), aggregateRating([gProp('ratingValue', '4.5')])]);
    const f = has(r, 'google-software-app-missing-offer-price');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
  });

  it('accepts a zero price (free app)', () => {
    const r = run([validApp(), offer([gProp('price', '0')]), aggregateRating([gProp('ratingValue', '4.5')])]);
    expect(has(r, 'google-software-app-missing-offer-price')).toHaveLength(0);
    expect(has(r, 'google-software-app-invalid-offer-price')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts positive decimal prices', () => {
    const r = run([validApp(), offer([gProp('price', '4.99'), gProp('priceCurrency', 'EUR')]), aggregateRating([gProp('ratingValue', '4.5')])]);
    expect(has(r, 'google-software-app-invalid-offer-price')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts numeric string prices', () => {
    for (const price of ['0', '19.99']) {
      const r = run([validApp(), offer([gProp('price', price), gProp('priceCurrency', 'USD')]), aggregateRating([gProp('ratingValue', '4.5')])]);
      expect(has(r, 'google-software-app-invalid-offer-price')).toHaveLength(0);
    }
  });

  it('rejects negative prices', () => {
    const r = run([validApp(), offer([gProp('price', '-5')]), aggregateRating([gProp('ratingValue', '4.5')])]);
    const f = has(r, 'google-software-app-invalid-offer-price');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
  });

  it('rejects malformed and non-finite prices', () => {
    for (const price of ['abc', '1,99', '0x10', 'Infinity', '1e999']) {
      const r = run([validApp(), offer([gProp('price', price)]), aggregateRating([gProp('ratingValue', '4.5')])]);
      const f = has(r, 'google-software-app-invalid-offer-price');
      expect(f, `price ${price}`).toHaveLength(1);
      expect(f[0]!.severity).toBe('low');
    }
  });

  it('validates multiple offers independently', () => {
    const good = offer([gProp('price', '5'), gProp('priceCurrency', 'USD')], { id: 'offer1' });
    const bad = offer([gProp('price', 'NaN')], { id: 'offer2' });
    const appMulti = app([
      gProp('name', 'App'),
      nested('offers', 'offer1'),
      nested('offers', 'offer2'),
      nested('aggregateRating', 'agg1'),
    ]);
    const r = run([appMulti, good, bad, aggregateRating([gProp('ratingValue', '4.5')])]);
    const f = has(r, 'google-software-app-invalid-offer-price');
    expect(f).toHaveLength(1);
    expect(f[0]!.id).toContain('offer2');
  });

  it('reports an unresolved nested Offer as notMeasured', () => {
    const r = run([app([gProp('name', 'App'), nested('offers', 'missing'), nested('aggregateRating', 'agg1')]), aggregateRating([gProp('ratingValue', '4.5')])]);
    const f = has(r, 'google-software-app-offer-nested-unresolvable');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
    expect(r.status).toBe('partial');
  });

  it('prevents cross-format Offer leakage', () => {
    const offerMicro = offer([gProp('price', '5')], { format: 'microdata', graphScope: 'block1:default' });
    const r = run([validApp(), offerMicro, aggregateRating([gProp('ratingValue', '4.5')])]);
    const f = has(r, 'google-software-app-offer-nested-unresolvable');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
  });

  it('prevents cross-graph Offer leakage', () => {
    const offerOtherGraph = offer([gProp('price', '5')], { graphScope: 'block0:graphB' });
    const r = run([validApp(), offerOtherGraph, aggregateRating([gProp('ratingValue', '4.5')])]);
    const f = has(r, 'google-software-app-offer-nested-unresolvable');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
  });
});

// ---------------------------------------------------------------------------
// rating / review
// ---------------------------------------------------------------------------

describe('software app validator - rating or review', () => {
  it('reports missing aggregateRating and review', () => {
    const r = run([app([gProp('name', 'App'), nested('offers', 'offer1')]), offer([gProp('price', '0')])]);
    const f = has(r, 'google-software-app-missing-rating-or-review');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('accepts a valid nested AggregateRating', () => {
    const r = run([validApp(), offer([gProp('price', '0')]), aggregateRating([gProp('ratingValue', '4.5'), gProp('ratingCount', '10')])]);
    expect(has(r, 'google-software-app-missing-rating-or-review')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts a valid nested Review', () => {
    const person = entity({ id: 'person1', types: ['Person'], properties: [gProp('name', 'Jane')] });
    const rating = entity({ id: 'rating1', types: ['Rating'], properties: [gProp('ratingValue', '4')] });
    const r = run([
      app([gProp('name', 'App'), nested('offers', 'offer1'), nested('review', 'rev1')]),
      offer([gProp('price', '0')]),
      person,
      rating,
      review([nested('author', 'person1'), nested('reviewRating', 'rating1'), gProp('itemReviewed', null, { valueKind: 'nested', nestedEntityId: 'app1' })]),
    ]);
    expect(has(r, 'google-software-app-missing-rating-or-review')).toHaveLength(0);
  });

  it('accepts both aggregateRating and review present', () => {
    const person = entity({ id: 'person1', types: ['Person'], properties: [gProp('name', 'Jane')] });
    const rating = entity({ id: 'rating1', types: ['Rating'], properties: [gProp('ratingValue', '4')] });
    const r = run([
      app([gProp('name', 'App'), nested('offers', 'offer1'), nested('aggregateRating', 'agg1'), nested('review', 'rev1')]),
      offer([gProp('price', '0')]),
      aggregateRating([gProp('ratingValue', '4.5'), gProp('ratingCount', '10')]),
      person,
      rating,
      review([nested('author', 'person1'), nested('reviewRating', 'rating1'), gProp('itemReviewed', null, { valueKind: 'nested', nestedEntityId: 'app1' })]),
    ]);
    expect(has(r, 'google-software-app-missing-rating-or-review')).toHaveLength(0);
  });

  it('does not duplicate Review/AggregateRating deep-validation findings', () => {
    // Invalid ratingValue is the Review Snippet validator's concern, not this validator's.
    const r = run([validApp(), offer([gProp('price', '0')]), aggregateRating([gProp('ratingValue', 'not-a-number')])]);
    expect(has(r, 'google-software-app-invalid-rating-value')).toHaveLength(0);
    expect(has(r, 'google-software-app-rating-value-out-of-range')).toHaveLength(0);
  });

  it('reports an unresolved nested AggregateRating as notMeasured', () => {
    const r = run([app([gProp('name', 'App'), nested('offers', 'offer1'), nested('aggregateRating', 'missing')]), offer([gProp('price', '0')])]);
    const f = has(r, 'google-software-app-aggregateRating-nested-unresolvable');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
    expect(r.status).toBe('partial');
  });

  it('integrates with Review Snippet without duplicate finding IDs', () => {
    const observations = [validApp(), offer([gProp('price', '0')]), aggregateRating([gProp('ratingValue', '4.5'), gProp('ratingCount', '10')])];
    const result = crawl([p(observations)]);
    const findings = googleFeatureRule(ctx(result));
    const ids = findings.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
    // Both feature validators produced findings on the same observation.
    expect(findings.some((f) => f.rule.startsWith('google-software-app-'))).toBe(true);
    expect(findings.some((f) => f.rule.startsWith('google-review-snippet-'))).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// applicationCategory
// ---------------------------------------------------------------------------

describe('software app validator - applicationCategory', () => {
  const documented = [
    'GameApplication', 'SocialNetworkingApplication', 'TravelApplication', 'ShoppingApplication',
    'SportsApplication', 'LifestyleApplication', 'BusinessApplication', 'DesignApplication',
    'DeveloperApplication', 'DriverApplication', 'EducationalApplication', 'HealthApplication',
    'FinanceApplication', 'SecurityApplication', 'BrowserApplication', 'CommunicationApplication',
    'DesktopEnhancementApplication', 'EntertainmentApplication', 'MultimediaApplication', 'HomeApplication',
    'UtilitiesApplication', 'ReferenceApplication',
  ];

  it('accepts all documented applicationCategory values', () => {
    for (const value of documented) {
      const r = run([validApp([gProp('applicationCategory', value)]), ...baseSupport()]);
      expect(has(r, 'google-software-app-unsupported-application-category'), value).toHaveLength(0);
    }
  });

  it('reports an unsupported applicationCategory as advisory', () => {
    const r = run([validApp([gProp('applicationCategory', 'FooApplication')]), ...baseSupport()]);
    const f = has(r, 'google-software-app-unsupported-application-category');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(r.status).toBe('passed');
  });

  it('keeps a missing applicationCategory advisory', () => {
    const r = run([validApp(), ...baseSupport()]);
    const f = r.findings.filter((x) => x.rule === 'google-software-app-recommended-property-missing' && x.selector === 'applicationCategory');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
    expect(r.status).toBe('passed');
  });
});

// ---------------------------------------------------------------------------
// operatingSystem
// ---------------------------------------------------------------------------

describe('software app validator - operatingSystem', () => {
  it('keeps a missing operatingSystem advisory', () => {
    const r = run([validApp(), ...baseSupport()]);
    const f = r.findings.filter((x) => x.rule === 'google-software-app-recommended-property-missing' && x.selector === 'operatingSystem');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(r.status).toBe('passed');
  });

  it('accepts multiple operatingSystem values', () => {
    const r = run([validApp([gProp('operatingSystem', 'Android'), gProp('operatingSystem', 'iOS')]), ...baseSupport()]);
    expect(has(r, 'google-software-app-invalid-operating-system')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });
});

// ---------------------------------------------------------------------------
// priceCurrency
// ---------------------------------------------------------------------------

describe('software app validator - priceCurrency', () => {
  it('accepts a valid priceCurrency', () => {
    const r = run([validApp(), offer([gProp('price', '5'), gProp('priceCurrency', 'USD')]), aggregateRating([gProp('ratingValue', '4.5')])]);
    expect(has(r, 'google-software-app-invalid-offer-price-currency')).toHaveLength(0);
  });

  it('reports an invalid priceCurrency', () => {
    const r = run([validApp(), offer([gProp('price', '5'), gProp('priceCurrency', 'dollars')]), aggregateRating([gProp('ratingValue', '4.5')])]);
    const f = has(r, 'google-software-app-invalid-offer-price-currency');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });

  it('does not require currency for a zero price but validates a supplied one', () => {
    const noCurrency = run([validApp(), offer([gProp('price', '0')]), aggregateRating([gProp('ratingValue', '4.5')])]);
    expect(has(noCurrency, 'google-software-app-missing-offer-price-currency')).toHaveLength(0);

    const badCurrency = run([validApp(), offer([gProp('price', '0'), gProp('priceCurrency', 'usd')]), aggregateRating([gProp('ratingValue', '4.5')])]);
    expect(has(badCurrency, 'google-software-app-invalid-offer-price-currency')).toHaveLength(1);
  });

  it('advises currency for a positive price when missing', () => {
    const r = run([validApp(), offer([gProp('price', '9.99')]), aggregateRating([gProp('ratingValue', '4.5')])]);
    const f = has(r, 'google-software-app-missing-offer-price-currency');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
    expect(r.status).toBe('passed');
  });
});

// ---------------------------------------------------------------------------
// VideoGame rules
// ---------------------------------------------------------------------------

describe('software app validator - VideoGame rules', () => {
  it('does not match a standalone VideoGame', () => {
    const vg = entity({
      id: 'app1',
      types: ['VideoGame'],
      properties: [gProp('name', ''), nested('offers', 'offer1')],
    });
    const r = run([vg, offer([gProp('price', '0')])]);
    expect(r.findings).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('matches VideoGame co-typed with MobileApplication', () => {
    const vg = entity({
      id: 'app1',
      types: ['VideoGame', 'MobileApplication'],
      properties: [nested('offers', 'offer1'), nested('aggregateRating', 'agg1')],
    });
    const r = run([vg, ...baseSupport()]);
    // No name -> the validator ran and reported the missing name.
    expect(has(r, 'google-software-app-missing-name')).toHaveLength(1);
  });

  it('matches VideoGame co-typed with SoftwareApplication', () => {
    const vg = entity({
      id: 'app1',
      types: ['VideoGame', 'SoftwareApplication'],
      properties: [nested('offers', 'offer1'), nested('aggregateRating', 'agg1')],
    });
    const r = run([vg, ...baseSupport()]);
    expect(has(r, 'google-software-app-missing-name')).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Non-matching entities
// ---------------------------------------------------------------------------

describe('software app validator - non-matching entities', () => {
  it('does not match an ordinary Product', () => {
    const prod = entity({ id: 'x1', types: ['Product'], properties: [gProp('name', 'Widget')] });
    const r = run([prod]);
    expect(r.findings).toHaveLength(0);
  });

  it('does not match a WebPage', () => {
    const wp = entity({ id: 'x1', types: ['WebPage'], properties: [gProp('name', 'Page')] });
    const r = run([wp]);
    expect(r.findings).toHaveLength(0);
  });

  it('does not match a Game', () => {
    const game = entity({ id: 'x1', types: ['Game'], properties: [gProp('name', 'Chess')] });
    const r = run([game]);
    expect(r.findings).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Multiple entities, formats, and isolation
// ---------------------------------------------------------------------------

describe('software app validator - multiple entities and formats', () => {
  it('handles multiple independent application entities', () => {
    const a1 = app([nested('offers', 'offer1'), nested('aggregateRating', 'agg1')], { id: 'app1' });
    const a2 = app([gProp('name', 'Second'), nested('offers', 'offer2'), nested('aggregateRating', 'agg2')], { id: 'app2' });
    const r = run([
      a1,
      a2,
      offer([gProp('price', '0')], { id: 'offer1' }),
      offer([gProp('price', '0')], { id: 'offer2' }),
      aggregateRating([gProp('ratingValue', '4.5')], { id: 'agg1' }),
      aggregateRating([gProp('ratingValue', '4.5')], { id: 'agg2' }),
    ]);
    const f = has(r, 'google-software-app-missing-name');
    expect(f).toHaveLength(1);
    expect(f[0]!.id).toContain('app1');
  });

  it('supports JSON-LD, Microdata and RDFa', () => {
    for (const format of ['json-ld', 'microdata', 'rdfa'] as const) {
      const a = app(
        [gProp('name', 'App'), nested('offers', 'offer1'), nested('aggregateRating', 'agg1')],
        { format }
      );
      const o = offer([gProp('price', '0')], { format });
      const ar = aggregateRating([gProp('ratingValue', '4.5')], { format });
      const r = run([a, o, ar]);
      expect(r.status, format).toBe('passed');
    }
  });

  it('reports eligibility as notMeasured', () => {
    const r = run([validApp(), ...baseSupport()]);
    const f = has(r, 'google-software-app-software-app-eligibility-not-measured');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
  });
});

// ---------------------------------------------------------------------------
// Review Snippet regression (unchanged standalone behavior)
// ---------------------------------------------------------------------------

describe('software app validator - Review Snippet regression', () => {
  it('leaves standalone Review Snippet behavior unchanged via the shared rule', () => {
    // A standalone AggregateRating (not under a SoftwareApplication) is still
    // validated by the Review Snippet validator in the shared engine.
    const observations = [
      entity({ id: 'item1', types: ['Product'], properties: [gProp('name', 'Widget')] }),
      aggregateRating([nested('itemReviewed', 'item1'), gProp('ratingValue', '4.5'), gProp('ratingCount', '10')]),
    ];
    const result = crawl([p(observations)]);
    const findings = googleFeatureRule(ctx(result));
    expect(findings.some((f) => f.rule.startsWith('google-review-snippet-'))).toBe(true);
    // And the software-app validator did not run (no matching entity).
    expect(findings.some((f) => f.rule.startsWith('google-software-app-'))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// offers.price compatibility (only Offer.price satisfies the requirement)
// ---------------------------------------------------------------------------

describe('software app validator - offers.price compatibility', () => {
  it('does not let priceSpecification.price satisfy the required offers.price', () => {
    const r = run([
      validApp(),
      offer([gProp('priceSpecification.price', '9.99')]),
      aggregateRating([gProp('ratingValue', '4.5')]),
    ]);
    const missing = has(r, 'google-software-app-missing-offer-price');
    expect(missing).toHaveLength(1);
    expect(missing[0]!.severity).toBe('low');
    const alt = has(r, 'google-software-app-price-alternative-not-google-supported');
    expect(alt).toHaveLength(1);
    expect(alt[0]!.severity).toBe('info');
  });

  it('does not let AggregateOffer.lowPrice satisfy the required offers.price', () => {
    const aggOffer = entity({ id: 'offer1', types: ['AggregateOffer'], properties: [gProp('lowPrice', '5')] });
    const r = run([validApp(), aggOffer, aggregateRating([gProp('ratingValue', '4.5')])]);
    expect(has(r, 'google-software-app-missing-offer-price')).toHaveLength(1);
    expect(has(r, 'google-software-app-price-alternative-not-google-supported')).toHaveLength(1);
  });

  it('accepts an AggregateOffer that provides price', () => {
    const aggOffer = entity({ id: 'offer1', types: ['AggregateOffer'], properties: [gProp('price', '5'), gProp('priceCurrency', 'USD')] });
    const r = run([validApp(), aggOffer, aggregateRating([gProp('ratingValue', '4.5')])]);
    expect(has(r, 'google-software-app-missing-offer-price')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts a JSON Number price normalized to decimal form', () => {
    const r = run([validApp(), offer([gProp('price', '1000', { valueKind: 'number' }), gProp('priceCurrency', 'USD')]), aggregateRating([gProp('ratingValue', '4.5')])]);
    expect(has(r, 'google-software-app-invalid-offer-price')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// name multi-value / whitespace
// ---------------------------------------------------------------------------

describe('software app validator - name edge cases', () => {
  it('does not fail when a later multi-valued name is valid', () => {
    const r = run([
      app([gProp('name', ''), gProp('name', 'Real Name'), nested('offers', 'offer1'), nested('aggregateRating', 'agg1')]),
      ...baseSupport(),
    ]);
    expect(has(r, 'google-software-app-missing-name')).toHaveLength(0);
  });

  it('rejects a whitespace-only name', () => {
    const r = run([app([gProp('name', '   '), nested('offers', 'offer1'), nested('aggregateRating', 'agg1')]), ...baseSupport()]);
    const f = has(r, 'google-software-app-missing-name');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
  });
});

// ---------------------------------------------------------------------------
// rating/review referenced entity type
// ---------------------------------------------------------------------------

describe('software app validator - rating/review type', () => {
  it('reports an aggregateRating pointing to a non-AggregateRating entity', () => {
    const wrong = entity({ id: 'agg1', types: ['Person'], properties: [gProp('name', 'Jane')] });
    const r = run([app([gProp('name', 'App'), nested('offers', 'offer1'), nested('aggregateRating', 'agg1')]), offer([gProp('price', '0')]), wrong]);
    const f = has(r, 'google-software-app-aggregateRating-unexpected-type');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
  });
});

// ---------------------------------------------------------------------------
// VideoGame co-typing with WebApplication and multi-type boundaries
// ---------------------------------------------------------------------------

describe('software app validator - VideoGame multi-type boundaries', () => {
  it('matches VideoGame co-typed with WebApplication', () => {
    const vg = entity({
      id: 'app1',
      types: ['VideoGame', 'WebApplication'],
      properties: [nested('offers', 'offer1'), nested('aggregateRating', 'agg1')],
    });
    const r = run([vg, ...baseSupport()]);
    expect(has(r, 'google-software-app-missing-name')).toHaveLength(1);
  });

  it('does not match VideoGame co-typed with an unrelated type', () => {
    const vg = entity({
      id: 'x1',
      types: ['VideoGame', 'Product'],
      properties: [gProp('name', 'Game')],
    });
    const r = run([vg]);
    expect(r.findings).toHaveLength(0);
  });
});
