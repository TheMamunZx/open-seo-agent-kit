/**
 * Google Event feature validator tests (Phase 5B.2.3).
 *
 * Offline tests using local fixtures and the pinned Schema.org registry.
 * No internet access required.
 */
import { describe, it, expect } from 'vitest';
import type { CrawlResult, StructuredDataObservation, StructuredDataResult } from '@open-seo-agent-kit/crawler';
import { DEFAULT_REGISTRY } from '../../src/structured-data/vocabulary/registry.js';
import { eventValidator } from '../../src/structured-data/google/validators/event.js';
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
  return eventValidator.validate({
    page: { finalUrl: result.pages[0]!.finalUrl, documentSignals: result.pages[0]!.documentSignals },
    observations,
    byId: new Map(observations.map((o) => [o.id, o])),
    registry: DEFAULT_REGISTRY,
    signal: new AbortController().signal,
  });
};

// Shared fixtures -----------------------------------------------------------

const address = (o: Partial<StructuredDataObservation> = {}) =>
  entity({ id: 'addr1', types: ['PostalAddress'], properties: [gProp('streetAddress', '1 Main St'), gProp('addressLocality', 'Springfield')], ...o });

const place = (props: StructuredDataObservation['properties'], o: Partial<StructuredDataObservation> = {}) =>
  entity({ id: 'place1', types: ['Place'], properties: props, ...o });

const venue = (o: Partial<StructuredDataObservation> = {}) =>
  place([gProp('name', 'Grand Hall'), nested('address', 'addr1')], o);

const event = (props: StructuredDataObservation['properties'], o: Partial<StructuredDataObservation> = {}) =>
  entity({ id: 'event1', types: ['Event'], properties: props, ...o });

const baseEvent = (extra: StructuredDataObservation['properties'] = []) =>
  event([gProp('name', 'Concert'), gProp('startDate', '2026-12-07'), nested('location', 'place1'), ...extra]);

const fullValid = () => [address(), venue(), baseEvent()];

describe('event validator', () => {
  it('accepts a valid Event with complete required properties', () => {
    const r = run(fullValid());
    expect(byRule(r.findings, 'google-event-missing-name')).toHaveLength(0);
    expect(byRule(r.findings, 'google-event-missing-start-date')).toHaveLength(0);
    expect(byRule(r.findings, 'google-event-missing-location')).toHaveLength(0);
    expect(byRule(r.findings, 'google-event-missing-place-name')).toHaveLength(0);
    expect(byRule(r.findings, 'google-event-missing-postal-address')).toHaveLength(0);
    expect(r.status).toBe('passed');
    expect(r.label).toBe('Google documented technical checks passed');
  });

  it('reports a missing Event.name', () => {
    const r = run([address(), venue(), event([gProp('startDate', '2026-12-07'), nested('location', 'place1')])]);
    expect(byRule(r.findings, 'google-event-missing-name')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('reports a missing startDate', () => {
    const r = run([address(), venue(), event([gProp('name', 'Concert'), nested('location', 'place1')])]);
    expect(byRule(r.findings, 'google-event-missing-start-date')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it.each([
    ['2026/12/07', 'non-ISO separator'],
    ['Dec 7 2026', 'prose date'],
    ['2026-12-07T25:00', 'hour out of range'],
  ])('reports an invalid ISO 8601 startDate (%s)', (value) => {
    const r = run([address(), venue(), event([gProp('name', 'C'), gProp('startDate', value), nested('location', 'place1')])]);
    expect(byRule(r.findings, 'google-event-invalid-start-date')).toHaveLength(1);
  });

  it.each([
    ['2026-02-30', 'February has no 30th day'],
    ['2026-13-01', 'month 13'],
    ['2025-02-29', '2025 is not a leap year'],
  ])('reports an invalid calendar date (%s)', (value) => {
    const r = run([address(), venue(), event([gProp('name', 'C'), gProp('startDate', value), nested('location', 'place1')])]);
    expect(byRule(r.findings, 'google-event-invalid-start-date')).toHaveLength(1);
  });

  it('accepts a date-only startDate (all-day event)', () => {
    const r = run([address(), venue(), event([gProp('name', 'C'), gProp('startDate', '2026-12-07'), nested('location', 'place1')])]);
    expect(byRule(r.findings, 'google-event-invalid-start-date')).toHaveLength(0);
  });

  it('accepts a date-time with a timezone offset and preserves it', () => {
    const r = run([address(), venue(), event([gProp('name', 'C'), gProp('startDate', '2026-12-07T18:00:00-05:00'), nested('location', 'place1')])]);
    expect(byRule(r.findings, 'google-event-invalid-start-date')).toHaveLength(0);
    const evidence = r.findings.find((f) => f.selector === 'startDate');
    expect(evidence).toBeUndefined(); // no finding when valid
  });

  it('validates Place and PostalAddress without requiring every subproperty', () => {
    const sparseAddress = entity({ id: 'addr1', types: ['PostalAddress'], properties: [gProp('addressCountry', 'US')] });
    const r = run([sparseAddress, venue(), baseEvent()]);
    expect(byRule(r.findings, 'google-event-missing-postal-address')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('treats a missing Place.name as informational only (no required failure)', () => {
    const noName = place([nested('address', 'addr1')]);
    const r = run([address(), noName, baseEvent()]);
    const f = byRule(r.findings, 'google-event-missing-place-name');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
    expect(r.status).toBe('passed');
  });

  it('accepts a Place with PostalAddress and Place.name', () => {
    const r = run(fullValid());
    expect(byRule(r.findings, 'google-event-missing-place-name')).toHaveLength(0);
    expect(byRule(r.findings, 'google-event-missing-postal-address')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports a missing PostalAddress as a required-property failure', () => {
    const noAddress = place([gProp('name', 'Grand Hall')]);
    const r = run([noAddress, baseEvent()]);
    expect(byRule(r.findings, 'google-event-missing-postal-address')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('marks an unresolved location reference as notMeasured and partial', () => {
    const r = run([event([gProp('name', 'C'), gProp('startDate', '2026-12-07'), nested('location', 'missing')])]);
    expect(byRule(r.findings, 'google-event-location-nested-unresolvable')).toHaveLength(1);
    expect(byRule(r.findings, 'google-event-missing-place-name')).toHaveLength(0);
    expect(r.status).toBe('partial');
  });

  it('marks a non-entity location as notMeasured without fabricating name/address failures', () => {
    const r = run([event([gProp('name', 'C'), gProp('startDate', '2026-12-07'), gProp('location', 'Somewhere')])]);
    expect(byRule(r.findings, 'google-event-location-not-resolvable')).toHaveLength(1);
    expect(byRule(r.findings, 'google-event-missing-place-name')).toHaveLength(0);
  });

  it('validates a nested address type', () => {
    const notAddress = entity({ id: 'addr1', types: ['Place'], properties: [gProp('name', 'x')] });
    const venueWithBadAddress = place([gProp('name', 'Hall'), nested('address', 'addr1')]);
    const r = run([notAddress, venueWithBadAddress, baseEvent()]);
    expect(byRule(r.findings, 'google-event-address-unexpected-type')).toHaveLength(1);
  });

  it('marks an unresolved address reference as notMeasured', () => {
    const venueUnresolved = place([gProp('name', 'Hall'), nested('address', 'missing')]);
    const r = run([venueUnresolved, baseEvent()]);
    expect(byRule(r.findings, 'google-event-address-nested-unresolvable')).toHaveLength(1);
    expect(r.status).toBe('partial');
  });

  it('accepts a valid endDate', () => {
    const r = run([address(), venue(), baseEvent([gProp('endDate', '2026-12-08')])]);
    expect(byRule(r.findings, 'google-event-invalid-end-date')).toHaveLength(0);
    expect(byRule(r.findings, 'google-event-end-date-before-start-date')).toHaveLength(0);
  });

  it('reports an endDate earlier than startDate', () => {
    const r = run([address(), venue(), event([gProp('name', 'C'), gProp('startDate', '2026-12-10'), nested('location', 'place1'), gProp('endDate', '2026-12-09')])]);
    expect(byRule(r.findings, 'google-event-end-date-before-start-date')).toHaveLength(1);
  });

  it('does not compare endDate and startDate when shapes are incomparable', () => {
    // date-only start vs timezone-qualified end → unreliable comparison, skipped.
    const r = run([address(), venue(), event([gProp('name', 'C'), gProp('startDate', '2026-12-10'), nested('location', 'place1'), gProp('endDate', '2026-12-09T10:00:00Z')])]);
    expect(byRule(r.findings, 'google-event-end-date-before-start-date')).toHaveLength(0);
  });

  it('accepts documented eventStatus values', () => {
    for (const value of ['EventScheduled', 'EventCancelled', 'EventPostponed', 'EventRescheduled', 'https://schema.org/EventScheduled']) {
      const r = run([address(), venue(), baseEvent([gProp('eventStatus', value)])]);
      expect(byRule(r.findings, 'google-event-invalid-event-status')).toHaveLength(0);
    }
  });

  it('reports an invalid eventStatus', () => {
    const r = run([address(), venue(), baseEvent([gProp('eventStatus', 'EventHappened')])]);
    expect(byRule(r.findings, 'google-event-invalid-event-status')).toHaveLength(1);
  });

  it('does not report a missing eventStatus as an error', () => {
    const r = run(fullValid());
    expect(byRule(r.findings, 'google-event-invalid-event-status')).toHaveLength(0);
    expect(r.findings.some((f) => f.selector === 'eventStatus' && f.severity !== 'info')).toBe(false);
  });

  it('accepts previousStartDate with EventRescheduled', () => {
    const r = run([address(), venue(), baseEvent([gProp('eventStatus', 'EventRescheduled'), gProp('previousStartDate', '2026-12-01')])]);
    expect(byRule(r.findings, 'google-event-previous-start-date-without-rescheduled')).toHaveLength(0);
    expect(byRule(r.findings, 'google-event-invalid-previous-start-date')).toHaveLength(0);
  });

  it('reports previousStartDate without EventRescheduled', () => {
    const r = run([address(), venue(), baseEvent([gProp('eventStatus', 'EventScheduled'), gProp('previousStartDate', '2026-12-01')])]);
    expect(byRule(r.findings, 'google-event-previous-start-date-without-rescheduled')).toHaveLength(1);
  });

  it('reports an invalid previousStartDate value', () => {
    const r = run([address(), venue(), baseEvent([gProp('eventStatus', 'EventRescheduled'), gProp('previousStartDate', 'last week')])]);
    expect(byRule(r.findings, 'google-event-invalid-previous-start-date')).toHaveLength(1);
  });

  const offer = (props: StructuredDataObservation['properties'], o: Partial<StructuredDataObservation> = {}) =>
    entity({ id: 'offer1', types: ['Offer'], properties: props, ...o });

  it('accepts a free-event Offer with price zero', () => {
    const r = run([address(), venue(), offer([gProp('price', '0'), gProp('priceCurrency', 'USD')]), baseEvent([nested('offers', 'offer1')])]);
    expect(byRule(r.findings, 'google-event-missing-offer-price')).toHaveLength(0);
    expect(byRule(r.findings, 'google-event-negative-offer-price')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it.each([
    ['-5', 'google-event-negative-offer-price'],
    ['free', 'google-event-invalid-offer-price'],
  ])('reports an invalid Offer price (%s)', (value, rule) => {
    const r = run([address(), venue(), offer([gProp('price', value), gProp('priceCurrency', 'USD')]), baseEvent([nested('offers', 'offer1')])]);
    expect(byRule(r.findings, rule)).toHaveLength(1);
  });

  it('reports a missing Offer price', () => {
    const r = run([address(), venue(), offer([gProp('priceCurrency', 'USD')]), baseEvent([nested('offers', 'offer1')])]);
    expect(byRule(r.findings, 'google-event-missing-offer-price')).toHaveLength(1);
  });

  it('reports an invalid currency format', () => {
    const r = run([address(), venue(), offer([gProp('price', '10'), gProp('priceCurrency', 'dollars')]), baseEvent([nested('offers', 'offer1')])]);
    expect(byRule(r.findings, 'google-event-invalid-offer-currency')).toHaveLength(1);
  });

  it('reports a missing currency as informational only', () => {
    const r = run([address(), venue(), offer([gProp('price', '10')]), baseEvent([nested('offers', 'offer1')])]);
    const f = byRule(r.findings, 'google-event-missing-offer-currency');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
  });

  it('accepts documented availability values', () => {
    for (const value of ['InStock', 'SoldOut', 'PreOrder', 'https://schema.org/InStock']) {
      const r = run([address(), venue(), offer([gProp('price', '10'), gProp('priceCurrency', 'USD'), gProp('availability', value)]), baseEvent([nested('offers', 'offer1')])]);
      expect(byRule(r.findings, 'google-event-invalid-offer-availability')).toHaveLength(0);
    }
  });

  it('reports an invalid availability value', () => {
    const r = run([address(), venue(), offer([gProp('price', '10'), gProp('availability', 'Maybe')]), baseEvent([nested('offers', 'offer1')])]);
    expect(byRule(r.findings, 'google-event-invalid-offer-availability')).toHaveLength(1);
  });

  it('validates validFrom and url syntax', () => {
    const bad = run([address(), venue(), offer([gProp('price', '10'), gProp('validFrom', '2026-12-01'), gProp('url', 'not a url')]), baseEvent([nested('offers', 'offer1')])]);
    expect(byRule(bad.findings, 'google-event-invalid-offer-valid-from')).toHaveLength(1);
    expect(byRule(bad.findings, 'google-event-invalid-offer-url')).toHaveLength(1);

    const good = run([address(), venue(), offer([gProp('price', '10'), gProp('validFrom', '2026-12-01T10:00:00Z'), url('url', 'https://tickets.example.com/e')]), baseEvent([nested('offers', 'offer1')])]);
    expect(byRule(good.findings, 'google-event-invalid-offer-valid-from')).toHaveLength(0);
    expect(byRule(good.findings, 'google-event-invalid-offer-url')).toHaveLength(0);
  });

  it('supports multiple Offer entities and attributes each finding to its own observation', () => {
    const o1 = offer([gProp('price', '10'), gProp('priceCurrency', 'USD')], { id: 'offer1' });
    const o2 = offer([gProp('price', '-1'), gProp('priceCurrency', 'USD')], { id: 'offer2' });
    const ev = baseEvent([nested('offers', 'offer1'), nested('offers', 'offer2')]);
    const r = run([address(), venue(), o1, o2, ev]);
    const neg = byRule(r.findings, 'google-event-negative-offer-price');
    expect(neg).toHaveLength(1);
    expect(neg[0]!.id).toContain('offer2');
  });

  it('marks an unresolved Offer reference as notMeasured and partial', () => {
    const r = run([address(), venue(), baseEvent([nested('offers', 'missing')])]);
    expect(byRule(r.findings, 'google-event-offer-nested-unresolvable')).toHaveLength(1);
    expect(r.status).toBe('partial');
  });

  it('keeps missing recommended properties informational (does not fail)', () => {
    const r = run(fullValid());
    const rec = byRule(r.findings, 'google-event-recommended-property-missing');
    expect(rec.length).toBeGreaterThan(0);
    for (const f of rec) {
      expect(f.severity).toBe('info');
      expect(f.measurementState.kind).toBe('notMeasured');
    }
    expect(r.status).toBe('passed');
  });

  it('marks an unresolved organizer reference as notMeasured', () => {
    const r = run([address(), venue(), baseEvent([nested('organizer', 'missing')])]);
    expect(byRule(r.findings, 'google-event-nested-reference-unresolvable')).toHaveLength(1);
  });

  it('does not accept a VirtualLocation as the required location', () => {
    const virtual = entity({ id: 'place1', types: ['VirtualLocation'], properties: [url('url', 'https://example.com/live')] });
    const r = run([virtual, baseEvent()]);
    expect(byRule(r.findings, 'google-event-virtual-location-not-supported')).toHaveLength(1);
    expect(r.status).toBe('issues');
    // VirtualLocation.url is never treated as a substitute for a physical address.
    expect(byRule(r.findings, 'google-event-missing-postal-address')).toHaveLength(0);
  });

  it('keeps separate graph scopes isolated', () => {
    const ev1 = event([gProp('startDate', '2026-12-07'), nested('location', 'place1')], { graphScope: 'block0:default' });
    const ev2 = event([gProp('name', 'Other'), gProp('startDate', '2026-12-07'), nested('location', 'place1')], { id: 'event2', graphScope: 'block1:default' });
    const r = run([address(), venue(), ev1, ev2]);
    const missingName = byRule(r.findings, 'google-event-missing-name');
    expect(missingName).toHaveLength(1);
    // Only the event in the first scope is flagged; the second scope is not merged in.
    expect(missingName[0]!.id).toContain('event1');
  });

  it('validates Microdata and RDFa observations with their own format preserved', () => {
    const mdAddress = entity({ id: 'addr1', types: ['PostalAddress'], properties: [gProp('addressCountry', 'US')], format: 'microdata', graphScope: 'document' });
    const mdVenue = entity({ id: 'place1', types: ['Place'], properties: [gProp('name', 'Hall'), nested('address', 'addr1')], format: 'microdata', graphScope: 'document' });
    const mdEvent = entity({ id: 'event1', types: ['Event'], properties: [gProp('name', 'C'), gProp('startDate', '2026-12-07'), nested('location', 'place1')], format: 'microdata', graphScope: 'document' });
    const r = run([mdAddress, mdVenue, mdEvent]);
    expect(r.status).toBe('passed');
    const rdAddress = entity({ id: 'addr2', types: ['PostalAddress'], properties: [], format: 'rdfa', graphScope: 'doc' });
    const rdVenue = entity({ id: 'place2', types: ['Place'], properties: [gProp('name', 'Hall'), nested('address', 'addr2')], format: 'rdfa', graphScope: 'doc' });
    const rdEvent = entity({ id: 'event2', types: ['Event'], properties: [gProp('startDate', '2026-12-07'), nested('location', 'place2')], format: 'rdfa', graphScope: 'doc' });
    const r2 = run([rdAddress, rdVenue, rdEvent]);
    const missing = byRule(r2.findings, 'google-event-missing-name');
    expect(missing).toHaveLength(1);
    expect(missing[0]!.id).toContain('event2');
  });

  it('runs inside the shared engine and leaves other validators unchanged', () => {
    const article = entity({ id: 'art1', types: ['Article'], properties: [] });
    const ev = baseEvent();
    const c = crawl([p([address(), venue(), ev, article])]);
    const findings = googleFeatureRule(ctx(c));
    expect(findings.some((f) => f.rule.startsWith('google-event-'))).toBe(true);
    expect(findings.some((f) => f.rule.startsWith('google-article-'))).toBe(true);
    // Event findings have deterministic unique ids.
    const eventIds = findings.filter((f) => f.rule.startsWith('google-event-')).map((f) => f.id);
    expect(new Set(eventIds).size).toBe(eventIds.length);
  });
});
