/**
 * Google EmployerAggregateRating feature validator tests (Phase 5B.2.11).
 *
 * Offline tests using local fixtures and the pinned Schema.org registry.
 * No internet access required.
 */
import { describe, it, expect } from 'vitest';
import type { CrawlResult, StructuredDataObservation, StructuredDataResult } from '@open-seo-agent-kit/crawler';
import { DEFAULT_REGISTRY } from '../../src/structured-data/vocabulary/registry.js';
import { employerAggregateRatingValidator } from '../../src/structured-data/google/validators/employer-aggregate-rating.js';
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
  return employerAggregateRatingValidator.validate({
    page: { finalUrl: result.pages[0]!.finalUrl, documentSignals: result.pages[0]!.documentSignals },
    observations,
    byId: new Map(observations.map((o) => [o.id, o])),
    registry: DEFAULT_REGISTRY,
    signal: new AbortController().signal,
  });
};

const has = (r: ReturnType<typeof run>, rule: string) => byRule(r.findings, rule);

// Shared fixtures -----------------------------------------------------------

const organization = (name: string | null = 'Acme Corp', o: Partial<StructuredDataObservation> = {}) =>
  entity({
    id: 'org1',
    types: ['Organization'],
    properties: name !== null ? [gProp('name', name)] : [],
    ...o,
  });

const employerAggregateRating = (
  props: StructuredDataObservation['properties'],
  o: Partial<StructuredDataObservation> = {}
) =>
  entity({ id: 'ear1', types: ['EmployerAggregateRating'], properties: props, ...o });

// ---------------------------------------------------------------------------
// EmployerAggregateRating validator
// ---------------------------------------------------------------------------

describe('employer aggregate rating validator - valid rating', () => {
  it('accepts a valid EmployerAggregateRating', () => {
    const r = run([
      organization(),
      employerAggregateRating([
        nested('itemReviewed', 'org1'),
        gProp('ratingValue', '4.5'),
        gProp('ratingCount', '10'),
      ]),
    ]);
    expect(r.status).toBe('passed');
    expect(r.label).toBe('Google documented technical checks passed');
    expect(has(r, 'google-employer-aggregate-rating-missing-itemReviewed')).toHaveLength(0);
    expect(has(r, 'google-employer-aggregate-rating-missing-ratingValue')).toHaveLength(0);
    expect(has(r, 'google-employer-aggregate-rating-missing-rating-counts')).toHaveLength(0);
  });

  it('accepts a valid ratingCount and reviewCount both supplied', () => {
    const r = run([
      organization(),
      employerAggregateRating([
        nested('itemReviewed', 'org1'),
        gProp('ratingValue', '4.5'),
        gProp('ratingCount', '10'),
        gProp('reviewCount', '7'),
      ]),
    ]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-employer-aggregate-rating-invalid-rating-count')).toHaveLength(0);
    expect(has(r, 'google-employer-aggregate-rating-invalid-review-count')).toHaveLength(0);
  });

  it('accepts valid Organization itemReviewed as nested entity', () => {
    const org = organization('Acme Corp');
    const r = run([
      org,
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '4.5'), gProp('ratingCount', '10')]),
    ]);
    expect(has(r, 'google-employer-aggregate-rating-itemReviewed-not-organization')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });
});

describe('employer aggregate rating validator - required itemReviewed', () => {
  it('reports a missing itemReviewed', () => {
    const r = run([employerAggregateRating([gProp('ratingValue', '4.5'), gProp('ratingCount', '10')])]);
    const f = has(r, 'google-employer-aggregate-rating-missing-itemReviewed');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('reports multiple itemReviewed values', () => {
    const orgA = organization('Acme Corp');
    const orgB = organization('Beta Ltd');
    const r = run([
      orgA,
      orgB,
      employerAggregateRating([
        nested('itemReviewed', 'org1'),
        nested('itemReviewed', 'org1'),
        gProp('ratingValue', '4.5'),
        gProp('ratingCount', '10'),
      ]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-multiple-itemReviewed');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
  });

  it('accepts an established Organization subtype as itemReviewed', () => {
    // Corporation is an active Schema.org subtype of Organization.
    const corp = entity({
      id: 'org1',
      types: ['Corporation'],
      properties: [gProp('name', 'Acme Inc')],
    });
    const r = run([
      corp,
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '4.5'), gProp('ratingCount', '10')]),
    ]);
    expect(has(r, 'google-employer-aggregate-rating-itemReviewed-not-organization')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports itemReviewed resolving to a non-Organization type', () => {
    const notOrg = entity({ id: 'x1', types: ['Product'], properties: [gProp('name', 'Widget')] });
    const r = run([
      notOrg,
      employerAggregateRating([nested('itemReviewed', 'x1'), gProp('ratingValue', '4.5'), gProp('ratingCount', '10')]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-itemReviewed-not-organization');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });

  it('reports itemReviewed as scalar text instead of entity', () => {
    const r = run([
      employerAggregateRating([gProp('itemReviewed', 'Acme Corp'), gProp('ratingValue', '4.5'), gProp('ratingCount', '10')]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-itemReviewed-not-entity');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
  });

  it('reports itemReviewed with null nested entity ID', () => {
    const r = run([
      employerAggregateRating([
        gProp('itemReviewed', null, { valueKind: 'nested', nestedEntityId: null }),
        gProp('ratingValue', '4.5'),
        gProp('ratingCount', '10'),
      ]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-itemReviewed-nested-unresolvable');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
    expect(r.status).toBe('partial');
  });

  it('reports unresolved itemReviewed nested reference', () => {
    const r = run([
      employerAggregateRating([
        nested('itemReviewed', 'missing-org'),
        gProp('ratingValue', '4.5'),
        gProp('ratingCount', '10'),
      ]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-itemReviewed-nested-unresolvable');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
    expect(r.status).toBe('partial');
  });

  it('reports missing Organization name for itemReviewed as informational (not a required field)', () => {
    const orgNoName = entity({ id: 'org1', types: ['Organization'], properties: [] });
    const r = run([
      orgNoName,
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '4.5'), gProp('ratingCount', '10')]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-missing-organization-name');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    // Google's required table lists itemReviewed -> Organization, not itemReviewed.name,
    // so a missing name must not fail validation on its own.
    expect(r.status).toBe('passed');
  });

  it('prevents cross-format itemReviewed leakage', () => {
    const orgMicro = entity({ id: 'org1', format: 'microdata', graphScope: 'block1:default', types: ['Organization'], properties: [gProp('name', 'Acme')] });
    const ear = entity({
      id: 'ear1',
      format: 'json-ld',
      graphScope: 'block0:default',
      types: ['EmployerAggregateRating'],
      properties: [nested('itemReviewed', 'org1'), gProp('ratingValue', '4.5'), gProp('ratingCount', '10')],
    });
    const r = run([orgMicro, ear]);
    const f = has(r, 'google-employer-aggregate-rating-itemReviewed-nested-unresolvable');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
  });

  it('prevents cross-graph itemReviewed leakage', () => {
    const orgG1 = entity({ id: 'org1', graphScope: 'block0:graphA', types: ['Organization'], properties: [gProp('name', 'Acme')] });
    const ear = entity({
      id: 'ear1',
      graphScope: 'block0:graphB',
      types: ['EmployerAggregateRating'],
      properties: [nested('itemReviewed', 'org1'), gProp('ratingValue', '4.5'), gProp('ratingCount', '10')],
    });
    const r = run([orgG1, ear]);
    const f = has(r, 'google-employer-aggregate-rating-itemReviewed-nested-unresolvable');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
  });
});

describe('employer aggregate rating validator - ratingValue parsing', () => {
  it('accepts a valid numeric ratingValue', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '4.5'), gProp('ratingCount', '10')]),
    ]);
    expect(has(r, 'google-employer-aggregate-rating-invalid-rating-value')).toHaveLength(0);
    expect(has(r, 'google-employer-aggregate-rating-rating-value-out-of-range')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts a JSON Number ratingValue normalized to decimal form', () => {
    // The extractor renders JSON numbers with String(value), so a JSON number 4.5
    // arrives as "4.5" (valueKind 'number'). It must not be rejected on lexical grounds.
    const r = run([
      organization(),
      employerAggregateRating([
        nested('itemReviewed', 'org1'),
        gProp('ratingValue', '4.5', { valueKind: 'number' }),
        gProp('ratingCount', '10', { valueKind: 'number' }),
      ]),
    ]);
    expect(has(r, 'google-employer-aggregate-rating-invalid-rating-value')).toHaveLength(0);
    expect(has(r, 'google-employer-aggregate-rating-invalid-rating-count')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts a valid fraction ratingValue', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '6 / 10'), gProp('ratingCount', '10')]),
    ]);
    expect(has(r, 'google-employer-aggregate-rating-invalid-rating-value')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts a valid percentage ratingValue', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '91%'), gProp('ratingCount', '10')]),
    ]);
    expect(has(r, 'google-employer-aggregate-rating-invalid-rating-value')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('rejects a malformed numeric ratingValue', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', 'not-a-number'), gProp('ratingCount', '10')]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-invalid-rating-value');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });

  it('rejects comma-decimal ratingValue', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '4,5'), gProp('ratingCount', '10')]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-invalid-rating-value');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });

  it('rejects hexadecimal ratingValue', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '0x10'), gProp('ratingCount', '10')]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-invalid-rating-value');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });

  it('rejects malformed scientific notation ratingValue', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '1e'), gProp('ratingCount', '10')]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-invalid-rating-value');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });

  it('rejects zero and negative fraction denominators', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '6 / 0'), gProp('ratingCount', '10')]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-invalid-rating-value');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });

  it('rejects missing ratingValue', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingCount', '10')]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-missing-ratingValue');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });
});

describe('employer aggregate rating validator - rating boundaries', () => {
  it('defaults to 1-5 rating boundaries', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '3'), gProp('ratingCount', '10')]),
    ]);
    expect(has(r, 'google-employer-aggregate-rating-rating-value-out-of-range')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('rejects out-of-range rating value under default 1-5 scale', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '6'), gProp('ratingCount', '10')]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-rating-value-out-of-range');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });

  it('accepts a single bestRating bound with worstRating defaulting to 1', () => {
    const r = run([
      organization(),
      employerAggregateRating([
        nested('itemReviewed', 'org1'),
        gProp('ratingValue', '8'),
        gProp('ratingCount', '10'),
        gProp('bestRating', '10'),
      ]),
    ]);
    expect(has(r, 'google-employer-aggregate-rating-rating-value-out-of-range')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts a single worstRating bound with bestRating defaulting to 5', () => {
    const r = run([
      organization(),
      employerAggregateRating([
        nested('itemReviewed', 'org1'),
        gProp('ratingValue', '2'),
        gProp('ratingCount', '10'),
        gProp('worstRating', '0'),
      ]),
    ]);
    expect(has(r, 'google-employer-aggregate-rating-rating-value-out-of-range')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts a valid custom rating scale such as 1-100', () => {
    const r = run([
      organization(),
      employerAggregateRating([
        nested('itemReviewed', 'org1'),
        gProp('ratingValue', '87'),
        gProp('ratingCount', '10'),
        gProp('worstRating', '1'),
        gProp('bestRating', '100'),
      ]),
    ]);
    expect(has(r, 'google-employer-aggregate-rating-rating-value-out-of-range')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('rejects invalid bestRating supplied value', () => {
    const r = run([
      organization(),
      employerAggregateRating([
        nested('itemReviewed', 'org1'),
        gProp('ratingValue', '4.5'),
        gProp('ratingCount', '10'),
        gProp('bestRating', 'not-a-number'),
      ]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-invalid-bestRating');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });

  it('rejects invalid worstRating supplied value', () => {
    const r = run([
      organization(),
      employerAggregateRating([
        nested('itemReviewed', 'org1'),
        gProp('ratingValue', '4.5'),
        gProp('ratingCount', '10'),
        gProp('worstRating', 'not-a-number'),
      ]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-invalid-worstRating');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });

  it('rejects bestRating not greater than worstRating', () => {
    const r = run([
      organization(),
      employerAggregateRating([
        nested('itemReviewed', 'org1'),
        gProp('ratingValue', '4.5'),
        gProp('ratingCount', '10'),
        gProp('bestRating', '3'),
        gProp('worstRating', '5'),
      ]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-invalid-rating-boundaries');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });

  it('missing recommended boundaries never independently fail validation', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '4.5'), gProp('ratingCount', '10')]),
    ]);
    const missing = has(r, 'google-employer-aggregate-rating-recommended-property-missing');
    expect(missing.length).toBe(2); // bestRating and worstRating advisory
    for (const f of missing) {
      expect(f.severity).toBe('info');
      expect(f.measurementState.kind).toBe('notMeasured');
    }
    expect(r.status).toBe('passed');
  });
});

describe('employer aggregate rating validator - ratingCount and reviewCount', () => {
  it('reports missing ratingCount and reviewCount', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '4.5')]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-missing-rating-counts');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('accepts a valid ratingCount', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '4.5'), gProp('ratingCount', '0')]),
    ]);
    expect(has(r, 'google-employer-aggregate-rating-invalid-rating-count')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts the Google example string ratingCount "10561"', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '4.5'), gProp('ratingCount', '10561')]),
    ]);
    expect(has(r, 'google-employer-aggregate-rating-invalid-rating-count')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports a supplied-but-empty ratingCount as invalid instead of silently passing', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '4.5'), gProp('ratingCount', '')]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-invalid-rating-count');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });

  it('accepts a valid reviewCount', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '4.5'), gProp('reviewCount', '7')]),
    ]);
    expect(has(r, 'google-employer-aggregate-rating-invalid-review-count')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports invalid ratingCount with valid reviewCount', () => {
    const r = run([
      organization(),
      employerAggregateRating([
        nested('itemReviewed', 'org1'),
        gProp('ratingValue', '4.5'),
        gProp('ratingCount', '-5'),
        gProp('reviewCount', '7'),
      ]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-invalid-rating-count');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });

  it('reports invalid reviewCount with valid ratingCount', () => {
    const r = run([
      organization(),
      employerAggregateRating([
        nested('itemReviewed', 'org1'),
        gProp('ratingValue', '4.5'),
        gProp('ratingCount', '10'),
        gProp('reviewCount', '3.5'),
      ]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-invalid-review-count');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });

  it('rejects negative counts', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '4.5'), gProp('ratingCount', '-1')]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-invalid-rating-count');
    expect(f).toHaveLength(1);
  });

  it('rejects fractional counts', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '4.5'), gProp('ratingCount', '2.5')]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-invalid-rating-count');
    expect(f).toHaveLength(1);
  });

  it('rejects malformed counts', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '4.5'), gProp('ratingCount', 'abc')]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-invalid-rating-count');
    expect(f).toHaveLength(1);
  });

  it('does not treat an unresolved nested count reference as an ordinary missing scalar', () => {
    const r = run([
      organization(),
      employerAggregateRating([
        nested('itemReviewed', 'org1'),
        gProp('ratingValue', '4.5'),
        gProp('ratingCount', null, { valueKind: 'nested', nestedEntityId: null }),
      ]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-rating-count-nested-unresolvable');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
    // Should not also report missing-rating-counts since a ratingCount property was supplied
    expect(has(r, 'google-employer-aggregate-rating-missing-rating-counts')).toHaveLength(0);
  });
});

describe('employer aggregate rating validator - formats and isolation', () => {
  it('supports JSON-LD, Microdata and RDFa', () => {
    for (const format of ['json-ld', 'microdata', 'rdfa'] as const) {
      const org = entity({ id: 'org1', format, graphScope: 'block0:default', types: ['Organization'], properties: [gProp('name', 'Acme')] });
      const ear = entity({
        id: 'ear1',
        format,
        graphScope: 'block0:default',
        types: ['EmployerAggregateRating'],
        properties: [nested('itemReviewed', 'org1'), gProp('ratingValue', '4.5'), gProp('ratingCount', '10')],
      });
      const r = run([org, ear]);
      expect(r.status).toBe('passed');
    }
  });

  it('handles multiple independent EmployerAggregateRating entities', () => {
    const orgA = entity({ id: 'orgA', types: ['Organization'], properties: [gProp('name', 'Acme')] });
    const orgB = entity({ id: 'orgB', types: ['Organization'], properties: [gProp('name', 'Beta')] });
    const r = run([
      orgA,
      orgB,
      employerAggregateRating([nested('itemReviewed', 'orgA'), gProp('ratingValue', '4.5'), gProp('ratingCount', '10')], { id: 'earA' }),
      employerAggregateRating([nested('itemReviewed', 'orgB'), gProp('ratingValue', '3.0'), gProp('ratingCount', '5')], { id: 'earB' }),
    ]);
    expect(r.status).toBe('passed');
  });

  it('does not trigger on an ordinary AggregateRating entity', () => {
    const r = run([
      organization(),
      entity({
        id: 'agg1',
        types: ['AggregateRating'],
        properties: [nested('itemReviewed', 'org1'), gProp('ratingValue', '4.5'), gProp('ratingCount', '10')],
      }),
    ]);
    // No employer-aggregate-rating findings should be emitted for AggregateRating
    expect(r.findings.length).toBe(0);
    expect(r.status).toBe('passed');
  });

  it('does not trigger on a Review entity', () => {
    const person = entity({ id: 'p1', types: ['Person'], properties: [gProp('name', 'Jane')] });
    const r = run([
      organization(),
      person,
      entity({
        id: 'rev1',
        types: ['Review'],
        properties: [
          nested('author', 'p1'),
          nested('itemReviewed', 'org1'),
          gProp('reviewRating', null, { valueKind: 'nested', nestedEntityId: 'rating1' }),
        ],
      }),
      entity({ id: 'rating1', types: ['Rating'], properties: [gProp('ratingValue', '4.5')] }),
    ]);
    expect(r.findings.length).toBe(0);
    expect(r.status).toBe('passed');
  });

  it('reports employer-rating eligibility as notMeasured', () => {
    const r = run([
      organization(),
      employerAggregateRating([nested('itemReviewed', 'org1'), gProp('ratingValue', '4.5'), gProp('ratingCount', '10')]),
    ]);
    const f = has(r, 'google-employer-aggregate-rating-employer-rating-eligibility-not-measured');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
    expect(r.status).toBe('passed');
  });
});
