/**
 * Google JobPosting feature validator tests (Phase 5B.2.4).
 *
 * Offline tests using local fixtures and the pinned Schema.org registry.
 * No internet access required.
 */
import { describe, it, expect } from 'vitest';
import type { CrawlResult, StructuredDataObservation, StructuredDataResult } from '@open-seo-agent-kit/crawler';
import { DEFAULT_REGISTRY } from '../../src/structured-data/vocabulary/registry.js';
import { jobPostingValidator } from '../../src/structured-data/google/validators/job-posting.js';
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
  return jobPostingValidator.validate({
    page: { finalUrl: result.pages[0]!.finalUrl, documentSignals: result.pages[0]!.documentSignals },
    observations,
    byId: new Map(observations.map((o) => [o.id, o])),
    registry: DEFAULT_REGISTRY,
    signal: new AbortController().signal,
  });
};

// Shared fixtures -----------------------------------------------------------

const address = (country: string | null = 'US', o: Partial<StructuredDataObservation> = {}) =>
  entity({
    id: 'addr1',
    types: ['PostalAddress'],
    properties: [
      gProp('streetAddress', '1 Main St'),
      gProp('addressLocality', 'Springfield'),
      ...(country !== null ? [gProp('addressCountry', country)] : []),
    ],
    ...o,
  });

const place = (addrId: string | null = 'addr1', name: string | null = 'HQ', o: Partial<StructuredDataObservation> = {}) =>
  entity({
    id: 'place1',
    types: ['Place'],
    properties: [...(name !== null ? [gProp('name', name)] : []), ...(addrId !== null ? [nested('address', addrId)] : [])],
    ...o,
  });

const org = (name: string | null = 'Acme', o: Partial<StructuredDataObservation> = {}) =>
  entity({
    id: 'org1',
    types: ['Organization'],
    properties: name !== null ? [gProp('name', name)] : [],
    ...o,
  });

/** Legacy remote declaration: jobLocation.additionalProperty PropertyValue. */
const legacyPlace = (
  propertyName: string | null = 'Telecommute',
  propertyValue = 'TELECOMMUTE',
  propertyId = 'pv1'
) => {
  const pv = entity({
    id: propertyId,
    types: ['PropertyValue'],
    properties: [
      ...(propertyName !== null ? [gProp('name', propertyName)] : []),
      gProp('value', propertyValue),
    ],
  });
  const placeWithLegacy = entity({
    id: 'place1',
    types: ['Place'],
    properties: [gProp('name', 'HQ'), nested('address', 'addr1'), nested('additionalProperty', propertyId)],
  });
  return { pv, placeWithLegacy };
};

const job = (props: StructuredDataObservation['properties'], o: Partial<StructuredDataObservation> = {}) =>
  entity({ id: 'job1', types: ['JobPosting'], properties: props, ...o });

const requiredProps = (extra: StructuredDataObservation['properties'] = []) => [
  gProp('title', 'Software Engineer'),
  gProp('datePosted', '2026-12-01'),
  gProp('description', '<p>Build reliable software.</p>'),
  nested('hiringOrganization', 'org1'),
  nested('jobLocation', 'place1'),
  ...extra,
];

const physical = (extra: StructuredDataObservation['properties'] = []) => [address(), place(), org(), job(requiredProps(extra))];

const has = (r: ReturnType<typeof run>, rule: string) => byRule(r.findings, rule);

describe('job posting validator', () => {
  it('accepts a valid physical JobPosting', () => {
    const r = run(physical());
    expect(has(r, 'google-job-posting-missing-title')).toHaveLength(0);
    expect(has(r, 'google-job-posting-missing-date-posted')).toHaveLength(0);
    expect(has(r, 'google-job-posting-missing-description')).toHaveLength(0);
    expect(has(r, 'google-job-posting-missing-hiring-organization')).toHaveLength(0);
    expect(has(r, 'google-job-posting-missing-job-location')).toHaveLength(0);
    expect(r.status).toBe('passed');
    expect(r.label).toBe('Google documented technical checks passed');
  });

  it('reports a missing title and does not accept name as a substitute', () => {
    const j = job([
      gProp('name', 'Software Engineer'),
      gProp('datePosted', '2026-12-01'),
      gProp('description', '<p>x</p>'),
      nested('hiringOrganization', 'org1'),
      nested('jobLocation', 'place1'),
    ]);
    const r = run([address(), place(), org(), j]);
    const f = has(r, 'google-job-posting-missing-title');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('reports a missing datePosted', () => {
    const j = job([gProp('title', 'Eng'), gProp('description', '<p>x</p>'), nested('hiringOrganization', 'org1'), nested('jobLocation', 'place1')]);
    const r = run([address(), place(), org(), j]);
    expect(has(r, 'google-job-posting-missing-date-posted')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it.each([
    ['2026/12/01', 'non-ISO separator'],
    ['next week', 'prose'],
    ['2026-02-30', 'invalid calendar date'],
    ['2026-12-01T25:00', 'hour out of range'],
  ])('reports an invalid datePosted (%s)', (value) => {
    const j = job([gProp('title', 'Eng'), gProp('datePosted', value), gProp('description', '<p>x</p>'), nested('hiringOrganization', 'org1'), nested('jobLocation', 'place1')]);
    const r = run([address(), place(), org(), j]);
    expect(has(r, 'google-job-posting-invalid-date-posted')).toHaveLength(1);
  });

  it.each([
    ['2026-12-01', 'date-only'],
    ['2026-12-01T09:00:00-05:00', 'timezone-qualified date-time'],
    ['2026-12-01T09:00:00Z', 'UTC date-time'],
  ])('accepts a valid datePosted (%s)', (value) => {
    const j = job([gProp('title', 'Eng'), gProp('datePosted', value), gProp('description', '<p>x</p>'), nested('hiringOrganization', 'org1'), nested('jobLocation', 'place1')]);
    const r = run([address(), place(), org(), j]);
    expect(has(r, 'google-job-posting-invalid-date-posted')).toHaveLength(0);
  });

  it('reports a missing description', () => {
    const j = job([gProp('title', 'Eng'), gProp('datePosted', '2026-12-01'), nested('hiringOrganization', 'org1'), nested('jobLocation', 'place1')]);
    const r = run([address(), place(), org(), j]);
    expect(has(r, 'google-job-posting-missing-description')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('reports a description identical to the title', () => {
    const j = job([gProp('title', 'Engineer'), gProp('datePosted', '2026-12-01'), gProp('description', 'Engineer'), nested('hiringOrganization', 'org1'), nested('jobLocation', 'place1')]);
    const r = run([address(), place(), org(), j]);
    expect(has(r, 'google-job-posting-description-duplicates-title')).toHaveLength(1);
  });

  it('reports a description without paragraph breaks', () => {
    const j = job([gProp('title', 'Eng'), gProp('datePosted', '2026-12-01'), gProp('description', 'Plain text with no breaks at all'), nested('hiringOrganization', 'org1'), nested('jobLocation', 'place1')]);
    const r = run([address(), place(), org(), j]);
    expect(has(r, 'google-job-posting-description-lacks-paragraph-breaks')).toHaveLength(1);
  });

  it.each([['<p>a</p>'], ['<ul><li>a</li></ul>'], ['line one\nline two'], ['a<br>b']])(
    'accepts a description with recognized breaks (%j)',
    (value) => {
      const j = job([gProp('title', 'Eng'), gProp('datePosted', '2026-12-01'), gProp('description', value), nested('hiringOrganization', 'org1'), nested('jobLocation', 'place1')]);
      const r = run([address(), place(), org(), j]);
      expect(has(r, 'google-job-posting-description-lacks-paragraph-breaks')).toHaveLength(0);
    }
  );

  it('reports a missing hiringOrganization', () => {
    const j = job([gProp('title', 'Eng'), gProp('datePosted', '2026-12-01'), gProp('description', '<p>x</p>'), nested('jobLocation', 'place1')]);
    const r = run([address(), place(), j]);
    expect(has(r, 'google-job-posting-missing-hiring-organization')).toHaveLength(1);
  });

  it('accepts a valid nested Organization', () => {
    const r = run(physical());
    expect(has(r, 'google-job-posting-missing-organization-name')).toHaveLength(0);
    expect(has(r, 'google-job-posting-hiring-organization-unexpected-type')).toHaveLength(0);
  });

  it('accepts "confidential" as an organization name', () => {
    const r = run([address(), place(), org('confidential'), job(requiredProps())]);
    expect(has(r, 'google-job-posting-missing-organization-name')).toHaveLength(0);
  });

  it('reports a missing Organization.name', () => {
    const r = run([address(), place(), org(null), job(requiredProps())]);
    const f = has(r, 'google-job-posting-missing-organization-name');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
  });

  it('reports a missing physical jobLocation', () => {
    const j = job([gProp('title', 'Eng'), gProp('datePosted', '2026-12-01'), gProp('description', '<p>x</p>'), nested('hiringOrganization', 'org1')]);
    const r = run([org(), j]);
    expect(has(r, 'google-job-posting-missing-job-location')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('accepts a valid Place and PostalAddress', () => {
    const r = run(physical());
    expect(has(r, 'google-job-posting-missing-postal-address')).toHaveLength(0);
    expect(has(r, 'google-job-posting-missing-address-country')).toHaveLength(0);
  });

  it('reports a missing addressCountry', () => {
    const r = run([address(null), place(), org(), job(requiredProps())]);
    expect(has(r, 'google-job-posting-missing-address-country')).toHaveLength(1);
  });

  it('supports multiple physical job locations', () => {
    const addr2 = entity({ id: 'addr2', types: ['PostalAddress'], properties: [gProp('addressCountry', 'CA')] });
    const place2 = entity({ id: 'place2', types: ['Place'], properties: [gProp('name', 'Branch'), nested('address', 'addr2')] });
    const j = job(requiredProps([nested('jobLocation', 'place2')]));
    const r = run([address(), place(), addr2, place2, org(), j]);
    expect(has(r, 'google-job-posting-missing-job-location')).toHaveLength(0);
    expect(has(r, 'google-job-posting-missing-address-country')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts a remote-only JobPosting with valid requirements', () => {
    const country = entity({ id: 'country1', types: ['Country'], properties: [gProp('name', 'United States')] });
    const j = job([
      gProp('title', 'Eng'),
      gProp('datePosted', '2026-12-01'),
      gProp('description', '<p>x</p>'),
      nested('hiringOrganization', 'org1'),
      gProp('jobLocationType', 'TELECOMMUTE'),
      nested('applicantLocationRequirements', 'country1'),
    ]);
    const r = run([org(), country, j]);
    expect(has(r, 'google-job-posting-remote-missing-applicant-location')).toHaveLength(0);
    expect(has(r, 'google-job-posting-missing-job-location')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('treats a posting without jobLocationType or jobLocation as missing a location', () => {
    // Remote-only cannot be inferred without the declaration.
    const j = job([
      gProp('title', 'Eng'),
      gProp('datePosted', '2026-12-01'),
      gProp('description', '<p>x</p>'),
      nested('hiringOrganization', 'org1'),
      gProp('applicantLocationRequirements', 'United States'),
    ]);
    const r = run([org(), j]);
    expect(has(r, 'google-job-posting-missing-job-location')).toHaveLength(1);
  });

  it('reports a remote-only posting missing geographic requirements', () => {
    const j = job([
      gProp('title', 'Eng'),
      gProp('datePosted', '2026-12-01'),
      gProp('description', '<p>x</p>'),
      nested('hiringOrganization', 'org1'),
      gProp('jobLocationType', 'TELECOMMUTE'),
    ]);
    const r = run([org(), j]);
    expect(has(r, 'google-job-posting-remote-missing-applicant-location')).toHaveLength(1);
    expect(has(r, 'google-job-posting-missing-job-location')).toHaveLength(0);
    expect(r.status).toBe('issues');
  });

  it('accepts a hybrid JobPosting (physical location + remote declaration)', () => {
    const j = job(requiredProps([gProp('jobLocationType', 'TELECOMMUTE')]));
    const r = run([address(), place(), org(), j]);
    expect(has(r, 'google-job-posting-missing-job-location')).toHaveLength(0);
    // applicantLocationRequirements is optional for hybrid jobs.
    expect(has(r, 'google-job-posting-remote-missing-applicant-location')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports an invalid jobLocationType value', () => {
    const j = job(requiredProps([gProp('jobLocationType', 'telecommute')]));
    const r = run([address(), place(), org(), j]);
    expect(has(r, 'google-job-posting-invalid-job-location-type')).toHaveLength(1);
  });

  it('accepts the legacy TELECOMMUTE value without a PropertyValue name', () => {
    const { pv, placeWithLegacy } = legacyPlace(null);
    const j = job(requiredProps());
    const r = run([address(), placeWithLegacy, pv, org(), j]);
    expect(has(r, 'google-job-posting-missing-job-location')).toHaveLength(0);
    expect(has(r, 'google-job-posting-remote-missing-applicant-location')).toHaveLength(0);
    expect(has(r, 'google-job-posting-job-location-type-conflict')).toHaveLength(0);
    expect(has(r, 'google-job-posting-remote-description-not-measured')).toHaveLength(1);
    expect(r.status).toBe('passed');
  });

  it('accepts the legacy TELECOMMUTE value with name Telecommute', () => {
    const { pv, placeWithLegacy } = legacyPlace('Telecommute');
    const j = job(requiredProps());
    const r = run([address(), placeWithLegacy, pv, org(), j]);
    expect(has(r, 'google-job-posting-missing-job-location')).toHaveLength(0);
    expect(has(r, 'google-job-posting-remote-missing-applicant-location')).toHaveLength(0);
    expect(has(r, 'google-job-posting-job-location-type-conflict')).toHaveLength(0);
    expect(has(r, 'google-job-posting-remote-description-not-measured')).toHaveLength(1);
    expect(r.status).toBe('passed');
  });

  it('accepts the legacy TELECOMMUTE value with another PropertyValue name', () => {
    const { pv, placeWithLegacy } = legacyPlace('Work arrangement');
    const j = job(requiredProps());
    const r = run([address(), placeWithLegacy, pv, org(), j]);
    expect(has(r, 'google-job-posting-job-location-type-conflict')).toHaveLength(0);
    expect(has(r, 'google-job-posting-remote-description-not-measured')).toHaveLength(1);
    expect(r.status).toBe('passed');
  });

  it('accepts the root-level jobLocationType TELECOMMUTE representation', () => {
    const country = entity({ id: 'country1', types: ['Country'], properties: [gProp('name', 'United States')] });
    const j = job(requiredProps([
      gProp('jobLocationType', 'TELECOMMUTE'),
      nested('applicantLocationRequirements', 'country1'),
    ]).filter((prop) => prop.name !== 'jobLocation'));
    const r = run([org(), country, j]);
    expect(has(r, 'google-job-posting-missing-job-location')).toHaveLength(0);
    expect(has(r, 'google-job-posting-remote-missing-applicant-location')).toHaveLength(0);
    expect(has(r, 'google-job-posting-job-location-type-conflict')).toHaveLength(0);
    expect(has(r, 'google-job-posting-remote-description-not-measured')).toHaveLength(1);
    expect(r.status).toBe('passed');
  });

  it('does not duplicate findings when both representations declare TELECOMMUTE', () => {
    const { pv, placeWithLegacy } = legacyPlace();
    const j = job(requiredProps([gProp('jobLocationType', 'TELECOMMUTE')]));
    const r = run([address(), placeWithLegacy, pv, org(), j]);
    expect(has(r, 'google-job-posting-job-location-type-conflict')).toHaveLength(0);
    expect(has(r, 'google-job-posting-remote-missing-applicant-location')).toHaveLength(0);
    expect(has(r, 'google-job-posting-remote-description-not-measured')).toHaveLength(1);
    expect(r.status).toBe('passed');
  });

  it('reports a conflict between root-level and legacy remote declarations', () => {
    const { pv, placeWithLegacy } = legacyPlace('Telecommute', 'ONSITE');
    const j = job(requiredProps([gProp('jobLocationType', 'TELECOMMUTE')]));
    const r = run([address(), placeWithLegacy, pv, org(), j]);
    const f = has(r, 'google-job-posting-job-location-type-conflict');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    // Conflicting declarations are not silently resolved as remote.
    expect(has(r, 'google-job-posting-remote-description-not-measured')).toHaveLength(0);
    expect(r.status).toBe('issues');
  });

  it('records an unresolved legacy PropertyValue as notMeasured and partial', () => {
    const placeWithMissingLegacy = entity({
      id: 'place1',
      types: ['Place'],
      properties: [
        gProp('name', 'HQ'),
        nested('address', 'addr1'),
        nested('additionalProperty', 'missing-pv'),
      ],
    });
    const r = run([address(), placeWithMissingLegacy, org(), job(requiredProps())]);
    expect(has(r, 'google-job-posting-legacy-job-location-type-unresolvable')).toHaveLength(1);
    expect(has(r, 'google-job-posting-missing-job-location')).toHaveLength(0);
    expect(r.status).toBe('partial');
  });

  it.each([
    ['Telecommute', 'telecommute', 'lowercase value'],
    ['Parking', 'ONSITE', 'ordinary additionalProperty value'],
    [null, 'true', 'missing name and non-exact value'],
  ])('does not treat %s=%s as TELECOMMUTE (%s)', (propertyName, propertyValue) => {
    const { pv, placeWithLegacy } = legacyPlace(propertyName, propertyValue);
    const r = run([address(), placeWithLegacy, pv, org(), job(requiredProps())]);
    expect(has(r, 'google-job-posting-job-location-type-conflict')).toHaveLength(0);
    expect(has(r, 'google-job-posting-remote-description-not-measured')).toHaveLength(0);
    expect(has(r, 'google-job-posting-remote-missing-applicant-location')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it.each([
    ['FULL_TIME', 0],
    ['PART_TIME', 0],
    ['CONTRACTOR', 0],
    ['TEMPORARY', 0],
    ['INTERN', 0],
    ['VOLUNTEER', 0],
    ['PER_DIEM', 0],
    ['OTHER', 0],
    ['full_time', 1],
    ['Full Time', 1],
  ])('validates employmentType %s', (value, expected) => {
    const j = job(requiredProps([gProp('employmentType', value)]));
    const r = run([address(), place(), org(), j]);
    expect(has(r, 'google-job-posting-invalid-employment-type')).toHaveLength(expected);
  });

  it('supports an array of employmentType values', () => {
    const j = job(requiredProps([gProp('employmentType', 'FULL_TIME, PART_TIME')]));
    const r = run([address(), place(), org(), j]);
    expect(has(r, 'google-job-posting-invalid-employment-type')).toHaveLength(0);
  });

  it.each([
    ['2026-12-31', 0],
    ['2026-12-31T23:59:59Z', 0],
    ['not-a-date', 1],
  ])('validates validThrough %s', (value, invalid) => {
    const j = job(requiredProps([gProp('validThrough', value)]));
    const r = run([address(), place(), org(), j]);
    expect(has(r, 'google-job-posting-invalid-valid-through')).toHaveLength(invalid);
    // Expiration status is notMeasured without a stable audit timestamp (only when the value is valid).
    expect(has(r, 'google-job-posting-expiration-not-measured')).toHaveLength(invalid === 0 ? 1 : 0);
  });

  it('accepts a baseSalary with a single value', () => {
    const salary = entity({ id: 'sal1', types: ['QuantitativeValue'], properties: [gProp('value', '100000'), gProp('unitText', 'YEAR')] });
    const r = run([address(), place(), org(), salary, job(requiredProps([nested('baseSalary', 'sal1')]))]);
    expect(has(r, 'google-job-posting-invalid-salary-value')).toHaveLength(0);
    expect(has(r, 'google-job-posting-invalid-salary-unit')).toHaveLength(0);
    expect(has(r, 'google-job-posting-salary-source-not-measured')).toHaveLength(1);
  });

  it('accepts a valid salary range', () => {
    const salary = entity({ id: 'sal1', types: ['MonetaryAmount'], properties: [gProp('minValue', '80000'), gProp('maxValue', '120000'), gProp('unitText', 'YEAR')] });
    const r = run([address(), place(), org(), salary, job(requiredProps([nested('baseSalary', 'sal1')]))]);
    expect(has(r, 'google-job-posting-invalid-salary-range')).toHaveLength(0);
  });

  it('reports an invalid salary range', () => {
    const salary = entity({ id: 'sal1', types: ['MonetaryAmount'], properties: [gProp('minValue', '120000'), gProp('maxValue', '80000')] });
    const r = run([address(), place(), org(), salary, job(requiredProps([nested('baseSalary', 'sal1')]))]);
    expect(has(r, 'google-job-posting-invalid-salary-range')).toHaveLength(1);
  });

  it('reports a non-numeric salary value', () => {
    const salary = entity({ id: 'sal1', types: ['QuantitativeValue'], properties: [gProp('value', 'lots')] });
    const r = run([address(), place(), org(), salary, job(requiredProps([nested('baseSalary', 'sal1')]))]);
    expect(has(r, 'google-job-posting-invalid-salary-value')).toHaveLength(1);
  });

  it.each([
    ['HOUR', 0],
    ['DAY', 0],
    ['WEEK', 0],
    ['MONTH', 0],
    ['YEAR', 0],
    ['yearly', 1],
  ])('validates salary unitText %s', (value, invalid) => {
    const salary = entity({ id: 'sal1', types: ['QuantitativeValue'], properties: [gProp('value', '100'), gProp('unitText', value)] });
    const r = run([address(), place(), org(), salary, job(requiredProps([nested('baseSalary', 'sal1')]))]);
    expect(has(r, 'google-job-posting-invalid-salary-unit')).toHaveLength(invalid);
  });

  it.each([
    ['true', 0],
    ['false', 0],
    ['yes', 1],
  ])('validates directApply %s', (value, invalid) => {
    const j = job(requiredProps([gProp('directApply', value)]));
    const r = run([address(), place(), org(), j]);
    expect(has(r, 'google-job-posting-invalid-direct-apply')).toHaveLength(invalid);
  });

  it('marks unresolved Organization and location references as notMeasured and partial', () => {
    const j = job([
      gProp('title', 'Eng'),
      gProp('datePosted', '2026-12-01'),
      gProp('description', '<p>x</p>'),
      nested('hiringOrganization', 'missing-org'),
      nested('jobLocation', 'missing-place'),
    ]);
    const r = run([j]);
    expect(has(r, 'google-job-posting-hiring-organization-nested-unresolvable')).toHaveLength(1);
    expect(has(r, 'google-job-posting-job-location-nested-unresolvable')).toHaveLength(1);
    // Unresolved is not the same as missing.
    expect(has(r, 'google-job-posting-missing-job-location')).toHaveLength(0);
    expect(r.status).toBe('partial');
  });

  it('keeps graph scopes isolated', () => {
    const j1 = job([gProp('datePosted', '2026-12-01'), gProp('description', '<p>x</p>'), nested('hiringOrganization', 'org1'), nested('jobLocation', 'place1')], { graphScope: 'block0:default' });
    const j2 = job(requiredProps(), { id: 'job2', graphScope: 'block1:default' });
    const r = run([address(), place(), org(), j1, j2]);
    const missingTitle = has(r, 'google-job-posting-missing-title');
    expect(missingTitle).toHaveLength(1);
    expect(missingTitle[0]!.id).toContain('job1');
  });

  it('supports Microdata and RDFa formats independently', () => {
    const md = physical().map((o) => ({ ...o, format: 'microdata' as const, graphScope: 'document' }));
    const rm = run(md);
    expect(rm.status).toBe('passed');

    const rdfaJob = job([gProp('datePosted', '2026-12-01'), gProp('description', '<p>x</p>'), nested('hiringOrganization', 'org1'), nested('jobLocation', 'place1')], { format: 'rdfa', graphScope: 'doc' });
    const rdfaAddr = entity({ id: 'addr1', types: ['PostalAddress'], properties: [gProp('addressCountry', 'US')], format: 'rdfa', graphScope: 'doc' });
    const rdfaPlace = entity({ id: 'place1', types: ['Place'], properties: [gProp('name', 'HQ'), nested('address', 'addr1')], format: 'rdfa', graphScope: 'doc' });
    const rdfaOrg = entity({ id: 'org1', types: ['Organization'], properties: [gProp('name', 'Acme')], format: 'rdfa', graphScope: 'doc' });
    const rr = run([rdfaAddr, rdfaPlace, rdfaOrg, rdfaJob]);
    expect(has(rr, 'google-job-posting-missing-title')).toHaveLength(1);
  });

  it('runs inside the shared engine without changing other validators', () => {
    const article = entity({ id: 'art1', types: ['Article'], properties: [] });
    const j = job([gProp('datePosted', '2026-12-01'), gProp('description', '<p>x</p>'), nested('hiringOrganization', 'org1'), nested('jobLocation', 'place1')]);
    const c = crawl([p([address(), place(), org(), j, article])]);
    const findings = googleFeatureRule(ctx(c));
    expect(findings.some((f) => f.rule.startsWith('google-job-posting-'))).toBe(true);
    expect(findings.some((f) => f.rule.startsWith('google-article-'))).toBe(true);
    const jobIds = findings.filter((f) => f.rule.startsWith('google-job-posting-')).map((f) => f.id);
    expect(new Set(jobIds).size).toBe(jobIds.length);
  });
});
