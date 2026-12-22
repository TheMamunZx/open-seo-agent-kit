/**
 * Google LocalBusiness structured data validator tests (Phase 5B.2.7).
 *
 * Offline tests using local fixtures and the pinned Schema.org registry.
 * No internet access required.
 */
import { describe, it, expect } from 'vitest';
import { extractStructuredData } from '@open-seo-agent-kit/crawler';
import type { CrawlResult, StructuredDataObservation, StructuredDataResult } from '@open-seo-agent-kit/crawler';
import { DEFAULT_REGISTRY, VocabularyRegistry } from '../../src/structured-data/vocabulary/registry.js';
import { localBusinessValidator } from '../../src/structured-data/google/validators/local-business.js';
import { buildGoogleFeatureEngine, googleFeatureRule } from '../../src/structured-data/google/index.js';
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

const numProp = (name: string, value: string) => gProp(name, value, { valueKind: 'number' });
const urlProp = (name: string, value: string) => gProp(name, value, { valueKind: 'url' });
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

const run = (observations: StructuredDataObservation[], registry = DEFAULT_REGISTRY) => {
  const result: CrawlResult = crawl([p(observations)]);
  return localBusinessValidator.validate({
    page: { finalUrl: result.pages[0]!.finalUrl, documentSignals: result.pages[0]!.documentSignals },
    observations,
    byId: new Map(observations.map((o) => [o.id, o])),
    registry,
    signal: new AbortController().signal,
  });
};

const postalAddress = (
  props: StructuredDataObservation['properties'] = [
    gProp('streetAddress', '123 Main St'),
    gProp('addressLocality', 'Springfield'),
    gProp('addressRegion', 'IL'),
    gProp('postalCode', '62701'),
    gProp('addressCountry', 'US'),
  ],
  o: Partial<StructuredDataObservation> = {}
) => entity({ id: 'addr1', types: ['PostalAddress'], properties: props, ...o });

const localBusiness = (
  props: StructuredDataObservation['properties'] = [
    gProp('name', "Dave's Steak House"),
    nested('address', 'addr1'),
  ],
  o: Partial<StructuredDataObservation> = {}
) => entity({ id: 'lb1', types: ['LocalBusiness'], properties: props, ...o });

const has = (r: ReturnType<typeof run>, rule: string) => byRule(r.findings, rule);

// ---------------------------------------------------------------------------
// Required properties & entity types
// ---------------------------------------------------------------------------

describe('local business validator - required properties and types', () => {
  it('1. accepts a valid standard LocalBusiness', () => {
    const r = run([postalAddress(), localBusiness()]);
    expect(r.status).toBe('passed');
    expect(r.label).toBe('Google documented technical checks passed');
    expect(has(r, 'google-local-business-missing-name')).toHaveLength(0);
    expect(has(r, 'google-local-business-missing-address')).toHaveLength(0);
  });

  it('2. reports missing, empty, and whitespace-only name', () => {
    for (const props of [
      [nested('address', 'addr1')],
      [gProp('name', ''), nested('address', 'addr1')],
      [gProp('name', '   \t '), nested('address', 'addr1')],
    ]) {
      const r = run([postalAddress(), localBusiness(props)]);
      const f = has(r, 'google-local-business-missing-name');
      expect(f).toHaveLength(1);
      expect(f[0]!.severity).toBe('low');
      expect(r.status).toBe('issues');
    }
  });

  it('3. reports missing address', () => {
    const r = run([localBusiness([gProp('name', 'Acme Shop')])]);
    const f = has(r, 'google-local-business-missing-address');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('4. accepts a valid PostalAddress', () => {
    const r = run([postalAddress(), localBusiness()]);
    expect(has(r, 'google-local-business-address-unexpected-type')).toHaveLength(0);
    expect(has(r, 'google-local-business-empty-address-field')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('5. reports incorrect address entity type and plain-string address', () => {
    const wrongTypeAddr = entity({ id: 'addr1', types: ['Person'], properties: [gProp('name', 'Bob')] });
    const r1 = run([wrongTypeAddr, localBusiness()]);
    const f1 = has(r1, 'google-local-business-address-unexpected-type');
    expect(f1).toHaveLength(1);
    expect(f1[0]!.severity).toBe('low');
    expect(r1.status).toBe('issues');

    const r2 = run([localBusiness([gProp('name', 'Acme'), gProp('address', '123 Main St')])]);
    const f2 = has(r2, 'google-local-business-address-not-postal-address');
    expect(f2).toHaveLength(1);
    expect(f2[0]!.severity).toBe('low');
    expect(r2.status).toBe('issues');
  });

  it('6. accepts partially populated PostalAddress without requiring subproperties individually', () => {
    const partialAddr = postalAddress([gProp('addressLocality', 'Austin')]);
    const emptyAddr = postalAddress([]);
    for (const addr of [partialAddr, emptyAddr]) {
      const r = run([addr, localBusiness()]);
      expect(r.status).toBe('passed');
      expect(has(r, 'google-local-business-missing-address')).toHaveLength(0);
    }

    // Empty supplied subproperty is advisory info only, not a hard failure
    const blankFieldAddr = postalAddress([gProp('streetAddress', '   '), gProp('addressLocality', 'Austin')]);
    const rBlank = run([blankFieldAddr, localBusiness()]);
    expect(has(rBlank, 'google-local-business-empty-address-field')).toHaveLength(1);
    expect(rBlank.status).toBe('passed');
  });

  it('7. reports unresolved address references as partial and notMeasured', () => {
    const r = run([localBusiness([gProp('name', 'Acme'), nested('address', 'missing-addr')])]);
    const f = has(r, 'google-local-business-address-nested-unresolvable');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
    expect(has(r, 'google-local-business-missing-address')).toHaveLength(0);
    expect(r.status).toBe('partial');
  });

  it('8. supports active Schema.org LocalBusiness subtypes (Restaurant, Store, DaySpa, HealthClub)', () => {
    for (const subtype of ['Restaurant', 'Store', 'DaySpa', 'HealthClub']) {
      const obs = [postalAddress(), localBusiness([gProp('name', `My ${subtype}`), nested('address', 'addr1')], { types: [subtype] })];
      const engine = buildGoogleFeatureEngine(new AbortController().signal);
      const crawlRes = crawl([p(obs)]);
      const results = engine.validatePage({
        page: { finalUrl: crawlRes.pages[0]!.finalUrl, documentSignals: crawlRes.pages[0]!.documentSignals },
        observations: obs,
        byId: new Map(obs.map((o) => [o.id, o])),
        registry: DEFAULT_REGISTRY,
        signal: new AbortController().signal,
      });
      const lbResult = results.find((x) => x.featureId === 'local-business');
      expect(lbResult).toBeDefined();
      expect(lbResult!.status).toBe('passed');
    }
  });

  it('9. supports multiple @type values', () => {
    const multi = localBusiness([gProp('name', 'Combo'), nested('address', 'addr1')], {
      types: ['Organization', 'Restaurant'],
    });
    const r = run([postalAddress(), multi]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-local-business-missing-name')).toHaveLength(0);
  });

  it('10. rejects unrelated Organization subtypes (Organization, Corporation) and incomplete hierarchies', () => {
    const org = entity({ id: 'org1', types: ['Organization'], properties: [] });
    const corp = entity({ id: 'corp1', types: ['Corporation'], properties: [] });
    const result = crawl([p([org, corp])]);
    const findings = googleFeatureRule(ctx(result));
    expect(findings.filter((f) => f.rule.startsWith('google-local-business-'))).toHaveLength(0);

    // Incomplete custom registry where subtype ancestry is unresolved (returns null) -> not accepted
    const incompleteReg = VocabularyRegistry.fromJson({
      metadata: DEFAULT_REGISTRY.metadata,
      types: {
        Thing: { parents: [] },
        Organization: { parents: ['Thing'] },
        LocalBusiness: { parents: ['Organization'] },
        MysteryBiz: { parents: ['MissingParent'] },
      },
      properties: {},
      enumerations: {},
      retiredTypes: [],
      retiredProperties: [],
    });
    const mystery = entity({ id: 'm1', types: ['MysteryBiz'], properties: [] });
    const rMystery = run([mystery], incompleteReg);
    expect(rMystery.findings).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// GeoCoordinates
// ---------------------------------------------------------------------------

describe('local business validator - GeoCoordinates', () => {
  it('11. accepts valid GeoCoordinates and flags invalid coordinate syntax', () => {
    const goodGeo = entity({
      id: 'geo1',
      types: ['GeoCoordinates'],
      properties: [gProp('latitude', '37.42242'), gProp('longitude', '-122.08409')],
    });
    const rGood = run([postalAddress(), goodGeo, localBusiness([gProp('name', 'Acme'), nested('address', 'addr1'), nested('geo', 'geo1')])]);
    expect(has(rGood, 'google-local-business-geo-invalid-coordinate')).toHaveLength(0);
    expect(has(rGood, 'google-local-business-geo-coordinate-out-of-range')).toHaveLength(0);
    expect(has(rGood, 'google-local-business-geo-low-precision')).toHaveLength(0);
    expect(rGood.status).toBe('passed');

    const badGeo = entity({
      id: 'geo1',
      types: ['GeoCoordinates'],
      properties: [gProp('latitude', '37,42200'), gProp('longitude', 'abc')],
    });
    const rBad = run([postalAddress(), badGeo, localBusiness([gProp('name', 'Acme'), nested('address', 'addr1'), nested('geo', 'geo1')])]);
    expect(has(rBad, 'google-local-business-geo-invalid-coordinate')).toHaveLength(2);
    expect(rBad.status).toBe('passed');
  });

  it('12. enforces latitude [-90, 90] and longitude [-180, 180] boundaries', () => {
    const validBounds = entity({
      id: 'geo1',
      types: ['GeoCoordinates'],
      properties: [gProp('latitude', '-90.00000'), gProp('longitude', '180.00000')],
    });
    const rValid = run([postalAddress(), validBounds, localBusiness([gProp('name', 'Acme'), nested('address', 'addr1'), nested('geo', 'geo1')])]);
    expect(has(rValid, 'google-local-business-geo-coordinate-out-of-range')).toHaveLength(0);

    const outOfBounds = entity({
      id: 'geo1',
      types: ['GeoCoordinates'],
      properties: [gProp('latitude', '90.00001'), gProp('longitude', '-180.00001')],
    });
    const rOut = run([postalAddress(), outOfBounds, localBusiness([gProp('name', 'Acme'), nested('address', 'addr1'), nested('geo', 'geo1')])]);
    expect(has(rOut, 'google-local-business-geo-coordinate-out-of-range')).toHaveLength(2);
  });

  it('13. handles coordinate precision and notMeasured when numeric literal precision is lost', () => {
    // Lexical string with < 5 decimals -> measured low precision
    const lowStrGeo = entity({
      id: 'geo1',
      types: ['GeoCoordinates'],
      properties: [gProp('latitude', '37.42'), gProp('longitude', '-122.084')],
    });
    const rLow = run([postalAddress(), lowStrGeo, localBusiness([gProp('name', 'Acme'), nested('address', 'addr1'), nested('geo', 'geo1')])]);
    const fLow = has(rLow, 'google-local-business-geo-low-precision');
    expect(fLow).toHaveLength(2);
    expect(fLow[0]!.measurementState.kind).toBe('measured');

    // Numeric literal with < 5 decimals (trailing zeros stripped by JSON.parse) -> notMeasured
    const numTruncatedGeo = entity({
      id: 'geo1',
      types: ['GeoCoordinates'],
      properties: [numProp('latitude', '37.422'), numProp('longitude', '-122.084')],
    });
    const rNum = run([postalAddress(), numTruncatedGeo, localBusiness([gProp('name', 'Acme'), nested('address', 'addr1'), nested('geo', 'geo1')])]);
    const fNum = has(rNum, 'google-local-business-geo-precision-not-measured');
    expect(fNum).toHaveLength(2);
    expect(fNum[0]!.measurementState.kind).toBe('notMeasured');
    expect(has(rNum, 'google-local-business-geo-low-precision')).toHaveLength(0);

    // Numeric literal that retained >= 5 non-zero decimals -> passes precision
    const num5Geo = entity({
      id: 'geo1',
      types: ['GeoCoordinates'],
      properties: [numProp('latitude', '37.42242'), numProp('longitude', '-122.08409')],
    });
    const rNum5 = run([postalAddress(), num5Geo, localBusiness([gProp('name', 'Acme'), nested('address', 'addr1'), nested('geo', 'geo1')])]);
    expect(has(rNum5, 'google-local-business-geo-precision-not-measured')).toHaveLength(0);
    expect(has(rNum5, 'google-local-business-geo-low-precision')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// OpeningHoursSpecification
// ---------------------------------------------------------------------------

describe('local business validator - OpeningHoursSpecification', () => {
  const withHours = (specs: StructuredDataObservation[]) =>
    run([
      postalAddress(),
      ...specs,
      localBusiness([
        gProp('name', 'Acme'),
        nested('address', 'addr1'),
        ...specs.map((s) => nested('openingHoursSpecification', s.id)),
      ]),
    ]);

  it('14. accepts valid HH:mm and HH:mm:ss opening and closing times', () => {
    const spec = entity({
      id: 'oh1',
      types: ['OpeningHoursSpecification'],
      properties: [gProp('dayOfWeek', 'Monday'), gProp('opens', '09:00'), gProp('closes', '17:30:00')],
    });
    const r = withHours([spec]);
    expect(has(r, 'google-local-business-invalid-opening-time')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('15. reports invalid time formats', () => {
    for (const bad of ['24:00', '12:60', '9:00', '09:00 AM', 'noon']) {
      const spec = entity({
        id: 'oh1',
        types: ['OpeningHoursSpecification'],
        properties: [gProp('dayOfWeek', 'Monday'), gProp('opens', bad), gProp('closes', '17:00')],
      });
      const r = withHours([spec]);
      expect(has(r, 'google-local-business-invalid-opening-time')).toHaveLength(1);
    }
  });

  it('16. accepts full Schema.org day URLs and Google short day names, rejecting invalid days', () => {
    const spec = entity({
      id: 'oh1',
      types: ['OpeningHoursSpecification'],
      properties: [
        gProp('dayOfWeek', 'Monday'),
        gProp('dayOfWeek', 'https://schema.org/Tuesday'),
        gProp('dayOfWeek', 'http://schema.org/Wednesday'),
        gProp('dayOfWeek', 'schema:Thursday'),
        gProp('opens', '09:00'),
        gProp('closes', '17:00'),
      ],
    });
    const rGood = withHours([spec]);
    expect(has(rGood, 'google-local-business-invalid-day-of-week')).toHaveLength(0);

    const badSpec = entity({
      id: 'oh1',
      types: ['OpeningHoursSpecification'],
      properties: [gProp('dayOfWeek', 'Funday'), gProp('opens', '09:00'), gProp('closes', '17:00')],
    });
    const rBad = withHours([badSpec]);
    expect(has(rBad, 'google-local-business-invalid-day-of-week')).toHaveLength(1);
  });

  it('17. supports multiple openingHoursSpecification entities', () => {
    const s1 = entity({
      id: 'oh1',
      types: ['OpeningHoursSpecification'],
      properties: [gProp('dayOfWeek', 'Monday'), gProp('opens', '09:00'), gProp('closes', '17:00')],
    });
    const s2 = entity({
      id: 'oh2',
      types: ['OpeningHoursSpecification'],
      properties: [gProp('dayOfWeek', 'Saturday'), gProp('opens', '10:00'), gProp('closes', '14:00')],
    });
    const r = withHours([s1, s2]);
    expect(has(r, 'google-local-business-invalid-opening-time')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('18. allows overnight opening hours (18:00 to 03:00)', () => {
    const spec = entity({
      id: 'oh1',
      types: ['OpeningHoursSpecification'],
      properties: [gProp('dayOfWeek', 'Friday'), gProp('opens', '18:00'), gProp('closes', '03:00')],
    });
    const r = withHours([spec]);
    expect(has(r, 'google-local-business-invalid-opening-time')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('19. accepts all-day (00:00-23:59) and closed-all-day (00:00-00:00) representations', () => {
    const allDay = entity({
      id: 'oh1',
      types: ['OpeningHoursSpecification'],
      properties: [gProp('dayOfWeek', 'Monday'), gProp('opens', '00:00'), gProp('closes', '23:59')],
    });
    const closedAllDay = entity({
      id: 'oh2',
      types: ['OpeningHoursSpecification'],
      properties: [gProp('dayOfWeek', 'Sunday'), gProp('opens', '00:00'), gProp('closes', '00:00')],
    });
    const r = withHours([allDay, closedAllDay]);
    expect(has(r, 'google-local-business-invalid-opening-time')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('20. accepts valid seasonal validFrom and validThrough dates in YYYY-MM-DD', () => {
    const spec = entity({
      id: 'oh1',
      types: ['OpeningHoursSpecification'],
      properties: [
        gProp('validFrom', '2026-06-01'),
        gProp('validThrough', '2026-08-31'),
        gProp('opens', '09:00'),
        gProp('closes', '20:00'),
      ],
    });
    const r = withHours([spec]);
    expect(has(r, 'google-local-business-invalid-opening-hours-date')).toHaveLength(0);
    expect(has(r, 'google-local-business-invalid-opening-hours-date-range')).toHaveLength(0);
  });

  it('21. reports invalid seasonal dates and inverted date ranges', () => {
    const inverted = entity({
      id: 'oh1',
      types: ['OpeningHoursSpecification'],
      properties: [gProp('validFrom', '2026-12-31'), gProp('validThrough', '2026-01-01')],
    });
    const rInv = withHours([inverted]);
    expect(has(rInv, 'google-local-business-invalid-opening-hours-date-range')).toHaveLength(1);

    const badCal = entity({
      id: 'oh1',
      types: ['OpeningHoursSpecification'],
      properties: [gProp('validFrom', '2026-02-30')],
    });
    const rBad = withHours([badCal]);
    expect(has(rBad, 'google-local-business-invalid-opening-hours-date')).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Departments, isolation, URLs, priceRange, telephone, servesCuisine
// ---------------------------------------------------------------------------

describe('local business validator - departments, scope, scalar fields & integration', () => {
  it('22. validates single and multiple nested departments with naming guidance and without fabricating required fields', () => {
    const pharmacy = entity({
      id: 'dept1',
      types: ['Pharmacy'],
      properties: [gProp('name', 'gMart Pharmacy'), gProp('telephone', '+1-555-0101')],
    });
    const geekSquad = entity({
      id: 'dept2',
      types: ['LocalBusiness'],
      properties: [gProp('name', 'Geek Squad')],
    });
    const store = localBusiness(
      [
        gProp('name', 'gMart'),
        nested('address', 'addr1'),
        nested('department', 'dept1'),
        nested('department', 'dept2'),
      ],
      { types: ['Store'] }
    );
    const r = run([postalAddress(), pharmacy, geekSquad, store]);
    // Neither department fails for lacking address; gMart Pharmacy includes store name cleanly;
    // Geek Squad gets informational notMeasured naming guidance.
    expect(has(r, 'google-local-business-missing-address')).toHaveLength(0);
    expect(has(r, 'google-local-business-department-unexpected-type')).toHaveLength(0);
    const naming = has(r, 'google-local-business-department-naming-not-measured');
    expect(naming).toHaveLength(1);
    expect(naming[0]!.id).toContain('dept2');
    expect(naming[0]!.measurementState.kind).toBe('notMeasured');
    expect(r.status).toBe('passed');

    const badDept = entity({ id: 'dept3', types: ['Product'], properties: [gProp('name', 'Not a Dept')] });
    const rBad = run([
      postalAddress(),
      badDept,
      localBusiness([gProp('name', 'gMart'), nested('address', 'addr1'), nested('department', 'dept3')]),
    ]);
    expect(has(rBad, 'google-local-business-department-unexpected-type')).toHaveLength(1);
  });

  it('23. keeps nested entity resolution isolated to format and graph scope', () => {
    const addrOtherScope = postalAddress(undefined, { id: 'addr1', graphScope: 'block1:default' });
    const rScope = run([addrOtherScope, localBusiness()]);
    expect(has(rScope, 'google-local-business-address-nested-unresolvable')).toHaveLength(1);
    expect(rScope.status).toBe('partial');

    const addrOtherFormat = postalAddress(undefined, {
      id: 'addr2',
      format: 'microdata',
      graphScope: 'document',
    });
    const deptOtherFormat = entity({
      id: 'dept1',
      format: 'microdata',
      graphScope: 'document',
      types: ['Pharmacy'],
      properties: [gProp('name', 'gMart Pharmacy'), nested('address', 'addr2')],
    });
    const rFmt = run([
      postalAddress(),
      addrOtherFormat,
      deptOtherFormat,
      localBusiness([gProp('name', 'gMart'), nested('address', 'addr1'), nested('department', 'dept1')]),
    ]);
    expect(has(rFmt, 'google-local-business-department-nested-unresolvable')).toHaveLength(1);
    expect(rFmt.status).toBe('partial');
  });

  it('24. validates menu and business URL syntax without fetching', () => {
    const rValid = run([
      postalAddress(),
      localBusiness(
        [
          gProp('name', 'Bistro'),
          nested('address', 'addr1'),
          urlProp('url', 'https://example.com/bistro'),
          urlProp('menu', 'https://example.com/menu'),
        ],
        { types: ['Restaurant'] }
      ),
    ]);
    expect(has(rValid, 'google-local-business-invalid-business-url')).toHaveLength(0);
    expect(has(rValid, 'google-local-business-invalid-menu-url')).toHaveLength(0);

    const rInvalid = run([
      postalAddress(),
      localBusiness(
        [
          gProp('name', 'Bistro'),
          nested('address', 'addr1'),
          gProp('url', '/relative-url'),
          gProp('menu', 'ftp://example.com/menu.pdf'),
        ],
        { types: ['Restaurant'] }
      ),
    ]);
    expect(has(rInvalid, 'google-local-business-invalid-business-url')).toHaveLength(1);
    expect(has(rInvalid, 'google-local-business-invalid-menu-url')).toHaveLength(1);
    expect(rInvalid.status).toBe('passed');
  });

  it('25. enforces priceRange length boundary at 99 vs 100 characters', () => {
    const r99 = run([
      postalAddress(),
      localBusiness([gProp('name', 'Shop'), nested('address', 'addr1'), gProp('priceRange', '$'.repeat(99))]),
    ]);
    expect(has(r99, 'google-local-business-price-range-too-long')).toHaveLength(0);

    const r100 = run([
      postalAddress(),
      localBusiness([gProp('name', 'Shop'), nested('address', 'addr1'), gProp('priceRange', '$'.repeat(100))]),
    ]);
    const f = has(r100, 'google-local-business-price-range-too-long');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(r100.status).toBe('passed');
  });

  it('26. preserves international telephone formats without country-specific assumptions', () => {
    for (const tel of ['+1-800-555-0199', '+44 20 7946 0921', '+81-3-1234-5678', '(555) 123-4567']) {
      const r = run([postalAddress(), localBusiness([gProp('name', 'Shop'), nested('address', 'addr1'), gProp('telephone', tel)])]);
      expect(has(r, 'google-local-business-empty-telephone')).toHaveLength(0);
    }

    const rEmpty = run([
      postalAddress(),
      localBusiness([gProp('name', 'Shop'), nested('address', 'addr1'), gProp('telephone', '   ')]),
    ]);
    expect(has(rEmpty, 'google-local-business-empty-telephone')).toHaveLength(1);
  });

  it('27. handles servesCuisine for FoodEstablishment subtypes without requiring it on unrelated types', () => {
    const restaurant = localBusiness(
      [
        gProp('name', 'Pasta Place'),
        nested('address', 'addr1'),
        gProp('servesCuisine', 'Italian'),
        gProp('servesCuisine', 'Mediterranean'),
      ],
      { types: ['Restaurant'] }
    );
    const rFood = run([postalAddress(), restaurant]);
    expect(has(rFood, 'google-local-business-empty-serves-cuisine')).toHaveLength(0);

    // Unrelated LocalBusiness subtype (Store) does not get recommended-property-missing for servesCuisine or menu
    const store = localBusiness([gProp('name', 'Hardware Store'), nested('address', 'addr1')], { types: ['Store'] });
    const rStore = run([postalAddress(), store]);
    const missingRecs = has(rStore, 'google-local-business-recommended-property-missing').map((f) => f.propertyPath ?? f.selector);
    expect(missingRecs).not.toContain('servesCuisine');
    expect(missingRecs).not.toContain('menu');
  });

  it('28. integrates Review and AggregateRating without duplicate findings', () => {
    const rev = entity({
      id: 'rev1',
      types: ['Review'],
      properties: [
        nested('author', 'auth1'),
        nested('reviewRating', 'rat1'),
        gProp('datePublished', '2026-01-10'),
      ],
    });
    const auth = entity({ id: 'auth1', types: ['Person'], properties: [gProp('name', 'Alice')] });
    const rat = entity({ id: 'rat1', types: ['Rating'], properties: [gProp('ratingValue', '5')] });
    const agg = entity({
      id: 'agg1',
      types: ['AggregateRating'],
      properties: [gProp('ratingValue', '4.6'), gProp('ratingCount', '42')],
    });
    const biz = localBusiness([
      gProp('name', "Dave's Steak House"),
      nested('address', 'addr1'),
      nested('review', 'rev1'),
      nested('aggregateRating', 'agg1'),
    ]);

    const result = crawl([p([postalAddress(), auth, rat, rev, agg, biz])]);
    const findings = googleFeatureRule(ctx(result));
    // LocalBusiness checks entity types cleanly; Review Snippet runs Review/AggregateRating & self-serving check
    expect(findings.some((f) => f.rule === 'google-local-business-review-unexpected-type')).toBe(false);
    expect(findings.some((f) => f.rule === 'google-local-business-aggregate-rating-unexpected-type')).toBe(false);
    expect(findings.some((f) => f.rule === 'google-review-snippet-review-self-serving-not-measured')).toBe(true);
    const ids = findings.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('29. keeps omitted and malformed recommended properties advisory (status remains passed)', () => {
    const r = run([
      postalAddress(),
      localBusiness([
        gProp('name', 'Minimal Bistro'),
        nested('address', 'addr1'),
        gProp('url', 'not-a-url'),
        gProp('priceRange', '$'.repeat(120)),
      ], { types: ['Restaurant'] }),
    ]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-local-business-recommended-property-missing').every((f) => f.severity === 'info')).toBe(true);
  });

  it('30. supports JSON-LD, Microdata, and RDFa formats through the shared engine', () => {
    for (const [format, scope, types] of [
      ['json-ld', 'block0:default', ['Restaurant']],
      ['microdata', 'document', ['https://schema.org/LocalBusiness']],
      ['rdfa', 'document', ['https://schema.org/Store']],
    ] as const) {
      const addr = postalAddress(undefined, { format, graphScope: scope });
      const biz = localBusiness([gProp('name', 'Test Biz'), nested('address', 'addr1')], {
        format,
        graphScope: scope,
        types: [...types],
      });
      const result = crawl([p([addr, biz])]);
      const findings = googleFeatureRule(ctx(result));
      expect(findings.some((f) => f.rule === 'google-local-business-missing-name')).toBe(false);
      expect(findings.some((f) => f.rule === 'google-local-business-missing-address')).toBe(false);
      expect(findings.some((f) => f.rule.startsWith('google-local-business-'))).toBe(true);
    }
  });

  it('31. validates multiple independent LocalBusiness entities separately', () => {
    const addr1 = postalAddress(undefined, { id: 'addr1' });
    const lb1 = localBusiness([gProp('name', 'Shop One'), nested('address', 'addr1')], { id: 'lb1' });
    const lb2 = localBusiness([gProp('name', 'Shop Two')], { id: 'lb2' });
    const r = run([addr1, lb1, lb2]);
    const missingAddr = has(r, 'google-local-business-missing-address');
    expect(missingAddr).toHaveLength(1);
    expect(missingAddr[0]!.id).toContain('lb2');
    expect(r.status).toBe('issues');
  });

  it('32. does not impose Restaurant carousel or image requirements on standard LocalBusiness', () => {
    const rest = localBusiness([gProp('name', 'Bistro'), nested('address', 'addr1')], { types: ['Restaurant'] });
    const r = run([postalAddress(), rest]);
    expect(r.status).toBe('passed');
    expect(r.findings.some((f) => f.propertyPath === 'image' || f.rule.includes('carousel'))).toBe(false);
  });

  it('33. handles end-to-end HTML extraction for JSON-LD numeric vs string geo precision and bounded Microdata', () => {
    const html = `
      <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "@type": "Restaurant",
          "name": "Bistro",
          "address": { "@type": "PostalAddress", "addressLocality": "Chicago" },
          "geo": { "@type": "GeoCoordinates", "latitude": 41.88100, "longitude": -87.62300 }
        }
      </script>
      <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "@type": "Store",
          "name": "Corner Shop",
          "address": { "@type": "PostalAddress", "addressLocality": "Seattle" },
          "geo": { "@type": "GeoCoordinates", "latitude": "47.60620", "longitude": "-122.33210" }
        }
      </script>
    `;
    const extracted = extractStructuredData(html, 'https://example.com/');
    const r = localBusinessValidator.validate({
      page: { finalUrl: 'https://example.com/' },
      observations: extracted.observations,
      byId: new Map(extracted.observations.map((o) => [o.id, o])),
      registry: DEFAULT_REGISTRY,
      signal: new AbortController().signal,
    });
    expect(r.status).toBe('passed');
    // JSON-LD numbers stripped trailing zeros -> notMeasured; JSON-LD string kept 5 decimals -> no precision findings
    expect(has(r, 'google-local-business-geo-precision-not-measured')).toHaveLength(2);
    expect(has(r, 'google-local-business-geo-low-precision')).toHaveLength(0);

    // Real Microdata extraction with nested itemscope yields partial/notMeasured rather than fabricated missing-address
    const mdHtml = `
      <div itemscope itemtype="https://schema.org/Store">
        <span itemprop="name">Corner Shop</span>
        <div itemprop="address" itemscope itemtype="https://schema.org/PostalAddress">
          <span itemprop="addressLocality">Seattle</span>
        </div>
      </div>
    `;
    const mdExtracted = extractStructuredData(mdHtml, 'https://example.com/');
    const rMd = localBusinessValidator.validate({
      page: { finalUrl: 'https://example.com/' },
      observations: mdExtracted.observations,
      byId: new Map(mdExtracted.observations.map((o) => [o.id, o])),
      registry: DEFAULT_REGISTRY,
      signal: new AbortController().signal,
    });
    expect(rMd.status).toBe('partial');
    expect(has(rMd, 'google-local-business-missing-address')).toHaveLength(0);
    expect(has(rMd, 'google-local-business-address-nested-unresolvable')).toHaveLength(1);
  });

  it('34. supports nested Country inside PostalAddress.addressCountry', () => {
    const country = entity({ id: 'c1', types: ['Country'], properties: [gProp('name', 'US')] });
    const addr = postalAddress([gProp('addressLocality', 'Austin'), nested('addressCountry', 'c1')]);
    const r = run([country, addr, localBusiness()]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-local-business-empty-address-field')).toHaveLength(0);
  });
});
