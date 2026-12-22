/**
 * Google ProfilePage structured data validator tests (Phase 5B.2.10).
 *
 * Offline tests using local fixtures and the pinned Schema.org registry.
 * No internet access required.
 */
import { describe, it, expect } from 'vitest';
import { extractStructuredData } from '@open-seo-agent-kit/crawler';
import type { CrawlResult, StructuredDataObservation, StructuredDataResult } from '@open-seo-agent-kit/crawler';
import { DEFAULT_REGISTRY } from '../../src/structured-data/vocabulary/registry.js';
import { profilePageValidator } from '../../src/structured-data/google/validators/profile-page.js';
import { buildGoogleFeatureEngine, googleFeatureRule } from '../../src/structured-data/google/index.js';
import { getFeature } from '../../src/structured-data/google/feature-registry.js';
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

const urlProp = (name: string, value: string) => gProp(name, value, { valueKind: 'url' });
const numProp = (name: string, value: string) => gProp(name, value, { valueKind: 'number' });
const nested = (name: string, id: string): StructuredDataObservation['properties'][number] =>
  gProp(name, null, { valueKind: 'nested', nestedEntityId: id });

const gObs = (o: Partial<StructuredDataObservation> = {}): StructuredDataObservation => ({
  id: 'o1',
  format: 'json-ld',
  sourcePageUrl: 'https://example.com/profile/katie',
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

const run = (observations: StructuredDataObservation[], pageUrl = 'https://example.com/profile/katie') => {
  const p = page({ finalUrl: pageUrl, structuredData: sd(observations) });
  const result: CrawlResult = crawl([p]);
  return profilePageValidator.validate({
    page: { finalUrl: result.pages[0]!.finalUrl, documentSignals: result.pages[0]!.documentSignals },
    observations,
    byId: new Map(observations.map((o) => [o.id, o])),
    registry: DEFAULT_REGISTRY,
    signal: new AbortController().signal,
  });
};

const person = (name = 'Katie', extraProps: StructuredDataObservation['properties'] = [], id = 'auth1', o: Partial<StructuredDataObservation> = {}) =>
  entity({
    id,
    types: ['Person'],
    properties: [...(name !== '' ? [gProp('name', name)] : []), ...extraProps],
    ...o,
  });

const organization = (name = 'Acme Corp', extraProps: StructuredDataObservation['properties'] = [], id = 'org1', o: Partial<StructuredDataObservation> = {}) =>
  entity({
    id,
    types: ['Organization'],
    properties: [...(name !== '' ? [gProp('name', name)] : []), ...extraProps],
    ...o,
  });

const profilePage = (
  props: StructuredDataObservation['properties'] = [nested('mainEntity', 'auth1')],
  o: Partial<StructuredDataObservation> = {}
) => entity({ id: 'profile1', types: ['ProfilePage'], properties: props, ...o });

const interactionCounter = (
  id: string,
  interactionType: string,
  count: string,
  o: Partial<StructuredDataObservation> = {}
) =>
  entity({
    id,
    types: ['InteractionCounter'],
    properties: [urlProp('interactionType', `https://schema.org/${interactionType}`), numProp('userInteractionCount', count)],
    ...o,
  });

const has = (r: ReturnType<typeof run>, rule: string) => byRule(r.findings, rule);

// ---------------------------------------------------------------------------
// ProfilePage matching & mainEntity
// ---------------------------------------------------------------------------

describe('profile-page validator - ProfilePage and mainEntity', () => {
  it('1. accepts a valid ProfilePage with Person mainEntity', () => {
    const r = run([person(), profilePage()]);
    expect(r.status).toBe('passed');
    expect(r.label).toBe('Google documented technical checks passed');
    expect(has(r, 'google-profile-page-missing-main-entity')).toHaveLength(0);
    expect(has(r, 'google-profile-page-missing-profile-identity')).toHaveLength(0);
    expect(has(r, 'google-profile-page-page-eligibility-not-measured')[0]!.measurementState.kind).toBe('notMeasured');
  });

  it('2. accepts a valid ProfilePage with Organization mainEntity', () => {
    const r = run([organization('Acme Corp', [], 'auth1'), profilePage()]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-profile-page-missing-main-entity')).toHaveLength(0);
    expect(has(r, 'google-profile-page-missing-profile-identity')).toHaveLength(0);
  });

  it('3. accepts an established active Person subtype (Patient) as mainEntity', () => {
    const patient = entity({ id: 'auth1', types: ['Patient'], properties: [gProp('name', 'Katie')] });
    const r = run([patient, profilePage()]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-profile-page-main-entity-unexpected-type')).toHaveLength(0);
  });

  it('4. accepts an established active Organization subtype (Corporation) as mainEntity', () => {
    const corp = entity({ id: 'org1', types: ['Corporation'], properties: [gProp('name', 'Acme Corp')] });
    const r = run([corp, profilePage([nested('mainEntity', 'org1')])]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-profile-page-main-entity-unexpected-type')).toHaveLength(0);
  });

  it('5. rejects unsupported mainEntity types (Product)', () => {
    const product = entity({ id: 'auth1', types: ['Product'], properties: [gProp('name', 'Widget')] });
    const r = run([product, profilePage()]);
    expect(has(r, 'google-profile-page-main-entity-unexpected-type')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('6. reports missing mainEntity', () => {
    const r = run([person(), profilePage([])]);
    expect(has(r, 'google-profile-page-missing-main-entity')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('7. reports multiple mainEntity values', () => {
    const r = run([
      person(),
      organization(),
      profilePage([nested('mainEntity', 'auth1'), nested('mainEntity', 'org1')]),
    ]);
    expect(has(r, 'google-profile-page-multiple-main-entity')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('8. reports a non-nested (empty/scalar) mainEntity', () => {
    const r = run([person(), profilePage([gProp('mainEntity', 'not-an-entity')])]);
    expect(has(r, 'google-profile-page-main-entity-not-entity')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('9. reports an unresolved nested mainEntity reference as partial and notMeasured', () => {
    const r = run([person(), profilePage([nested('mainEntity', 'missing-person')])]);
    expect(has(r, 'google-profile-page-main-entity-nested-unresolvable')).toHaveLength(1);
    expect(has(r, 'google-profile-page-missing-profile-identity')).toHaveLength(0);
    expect(r.status).toBe('partial');
  });

  it('10. reports a null nestedEntityId on mainEntity as partial', () => {
    const r = run([
      person(),
      profilePage([gProp('mainEntity', null, { valueKind: 'nested', nestedEntityId: null })]),
    ]);
    expect(has(r, 'google-profile-page-main-entity-nested-unresolvable')).toHaveLength(1);
    expect(r.status).toBe('partial');
  });

  it('11. rejects cross-format mainEntity resolution', () => {
    const personOtherFormat = entity({
      id: 'auth1',
      format: 'microdata',
      graphScope: 'document',
      types: ['Person'],
      properties: [gProp('name', 'Katie')],
    });
    const r = run([personOtherFormat, profilePage()]);
    expect(has(r, 'google-profile-page-main-entity-nested-unresolvable')).toHaveLength(1);
    expect(r.status).toBe('partial');
  });

  it('12. rejects cross-graph mainEntity resolution', () => {
    const personOtherScope = person('Katie', [], 'auth1', { graphScope: 'block1:default' });
    const r = run([personOtherScope, profilePage()]);
    expect(has(r, 'google-profile-page-main-entity-nested-unresolvable')).toHaveLength(1);
    expect(r.status).toBe('partial');
  });
});

// ---------------------------------------------------------------------------
// Identity: name / alternateName
// ---------------------------------------------------------------------------

describe('profile-page validator - identity', () => {
  it('13. accepts a valid Person.name', () => {
    const r = run([person('Katie'), profilePage()]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-profile-page-missing-profile-identity')).toHaveLength(0);
  });

  it('14. accepts a valid Organization.name', () => {
    const r = run([organization('Acme Corp'), profilePage([nested('mainEntity', 'org1')])]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-profile-page-missing-profile-identity')).toHaveLength(0);
  });

  it('15. accepts missing name when alternateName is present', () => {
    const handle = entity({
      id: 'auth1',
      types: ['Person'],
      properties: [gProp('alternateName', '@katie')],
    });
    const r = run([handle, profilePage()]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-profile-page-missing-profile-identity')).toHaveLength(0);
  });

  it('16. reports missing profile identity when both name and alternateName are absent', () => {
    const anon = entity({ id: 'auth1', types: ['Person'], properties: [] });
    const r = run([anon, profilePage()]);
    expect(has(r, 'google-profile-page-missing-profile-identity')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('17. reports empty and whitespace-only identity properties', () => {
    for (const bad of [
      entity({ id: 'auth1', types: ['Person'], properties: [gProp('name', ''), gProp('alternateName', '')] }),
      entity({ id: 'auth1', types: ['Person'], properties: [gProp('name', '  \t ')] }),
    ]) {
      const r = run([bad, profilePage()]);
      expect(has(r, 'google-profile-page-missing-profile-identity')).toHaveLength(1);
      expect(r.status).toBe('issues');
    }
  });

  it('17b. accepts a later non-empty identity value when an earlier value is empty', () => {
    for (const props of [
      [gProp('name', ''), gProp('name', 'Katie')],
      [gProp('alternateName', ''), gProp('alternateName', '@katie')],
    ]) {
      const multi = entity({ id: 'auth1', types: ['Person'], properties: props });
      const r = run([multi, profilePage()]);
      expect(has(r, 'google-profile-page-missing-profile-identity')).toHaveLength(0);
      expect(r.status).toBe('passed');
    }
  });
});

// ---------------------------------------------------------------------------
// Recommended dates
// ---------------------------------------------------------------------------

describe('profile-page validator - recommended dates', () => {
  it('18. accepts valid dateCreated and dateModified', () => {
    const r = run([
      person(),
      profilePage([
        nested('mainEntity', 'auth1'),
        gProp('dateCreated', '2026-01-01T00:00:00Z'),
        gProp('dateModified', '2026-03-01T10:00:00+02:00'),
      ]),
    ]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-profile-page-invalid-dateCreated')).toHaveLength(0);
    expect(has(r, 'google-profile-page-invalid-dateModified')).toHaveLength(0);
  });

  it('19. rejects invalid supplied date values', () => {
    const rBadCreated = run([
      person(),
      profilePage([nested('mainEntity', 'auth1'), gProp('dateCreated', 'not-a-date')]),
    ]);
    expect(has(rBadCreated, 'google-profile-page-invalid-dateCreated')).toHaveLength(1);
    expect(rBadCreated.status).toBe('passed');

    const rBadModified = run([
      person(),
      profilePage([nested('mainEntity', 'auth1'), gProp('dateModified', '2026-02-30')]),
    ]);
    expect(has(rBadModified, 'google-profile-page-invalid-dateModified')).toHaveLength(1);
    expect(rBadModified.status).toBe('passed');
  });

  it('20. accepts timezone-qualified DateTime values without assuming UTC', () => {
    for (const dt of ['2026-03-01T08:34:34+02:00', '2026-03-01T08:34:34Z']) {
      const r = run([
        person(),
        profilePage([nested('mainEntity', 'auth1'), gProp('dateModified', dt)]),
      ]);
      expect(r.status).toBe('passed');
      expect(has(r, 'google-profile-page-invalid-dateModified')).toHaveLength(0);
    }
  });

  it('21. accepts timezone-unspecified DateTime values', () => {
    const r = run([
      person(),
      profilePage([nested('mainEntity', 'auth1'), gProp('dateCreated', '2026-03-01T08:34:34')]),
    ]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-profile-page-invalid-dateCreated')).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// InteractionCounter action-specific validation
// ---------------------------------------------------------------------------

describe('profile-page validator - InteractionCounter actions', () => {
  it('22. accepts agentInteractionStatistic FollowAction', () => {
    const auth = person('Katie', [nested('agentInteractionStatistic', 'ic-agent')]);
    const r = run([
      auth,
      interactionCounter('ic-agent', 'FollowAction', '5'),
      profilePage([nested('mainEntity', 'auth1')]),
    ]);
    expect(has(r, 'google-profile-page-invalid-interaction-type')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('23. accepts agentInteractionStatistic LikeAction', () => {
    const auth = person('Katie', [nested('agentInteractionStatistic', 'ic-agent')]);
    const r = run([
      auth,
      interactionCounter('ic-agent', 'LikeAction', '12'),
      profilePage([nested('mainEntity', 'auth1')]),
    ]);
    expect(has(r, 'google-profile-page-invalid-interaction-type')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('24. accepts agentInteractionStatistic WriteAction', () => {
    const auth = person('Katie', [nested('agentInteractionStatistic', 'ic-agent')]);
    const r = run([
      auth,
      interactionCounter('ic-agent', 'WriteAction', '3'),
      profilePage([nested('mainEntity', 'auth1')]),
    ]);
    expect(has(r, 'google-profile-page-invalid-interaction-type')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('25. accepts agentInteractionStatistic ShareAction', () => {
    const auth = person('Katie', [nested('agentInteractionStatistic', 'ic-agent')]);
    const r = run([
      auth,
      interactionCounter('ic-agent', 'ShareAction', '7'),
      profilePage([nested('mainEntity', 'auth1')]),
    ]);
    expect(has(r, 'google-profile-page-invalid-interaction-type')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('26. accepts interactionStatistic FollowAction', () => {
    const auth = person('Katie', [nested('interactionStatistic', 'ic-in')]);
    const r = run([
      auth,
      interactionCounter('ic-in', 'FollowAction', '100'),
      profilePage([nested('mainEntity', 'auth1')]),
    ]);
    expect(has(r, 'google-profile-page-invalid-interaction-type')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('27. accepts interactionStatistic LikeAction', () => {
    const auth = person('Katie', [nested('interactionStatistic', 'ic-in')]);
    const r = run([
      auth,
      interactionCounter('ic-in', 'LikeAction', '50'),
      profilePage([nested('mainEntity', 'auth1')]),
    ]);
    expect(has(r, 'google-profile-page-invalid-interaction-type')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('28. accepts interactionStatistic BefriendAction', () => {
    const auth = person('Katie', [nested('interactionStatistic', 'ic-in')]);
    const r = run([
      auth,
      interactionCounter('ic-in', 'BefriendAction', '10'),
      profilePage([nested('mainEntity', 'auth1')]),
    ]);
    expect(has(r, 'google-profile-page-invalid-interaction-type')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('29. rejects action types not allowed for each property (sets kept separate)', () => {
    const agentTrade = interactionCounter('ic-agent-bad', 'TradeAction', '1');
    const incomingShare = interactionCounter('ic-in-bad', 'ShareAction', '1');
    const auth = person('Katie', [
      nested('agentInteractionStatistic', 'ic-agent-bad'),
      nested('interactionStatistic', 'ic-in-bad'),
    ]);
    const r = run([
      agentTrade,
      incomingShare,
      auth,
      profilePage([nested('mainEntity', 'auth1')]),
    ]);
    const invalid = has(r, 'google-profile-page-invalid-interaction-type');
    expect(invalid).toHaveLength(2);
    expect(r.status).toBe('passed');
  });

  it('30. accepts 0 and rejects invalid userInteractionCount values', () => {
    const authZero = person('Katie', [nested('agentInteractionStatistic', 'ic-zero')]);
    const rZero = run([
      authZero,
      interactionCounter('ic-zero', 'FollowAction', '0'),
      profilePage([nested('mainEntity', 'auth1')]),
    ]);
    expect(has(rZero, 'google-profile-page-invalid-user-interaction-count')).toHaveLength(0);
    expect(rZero.status).toBe('passed');

    for (const bad of ['-3', '1.5', 'abc', 'Infinity', 'NaN']) {
      const authBad = person('Katie', [nested('agentInteractionStatistic', 'ic-bad')]);
      const rBad = run([
        authBad,
        interactionCounter('ic-bad', 'FollowAction', bad),
        profilePage([nested('mainEntity', 'auth1')]),
      ]);
      expect(has(rBad, 'google-profile-page-invalid-user-interaction-count')).toHaveLength(1);
      expect(rBad.status).toBe('passed');
    }
  });

  it('31. missing interaction counters remain advisory (never fail validation)', () => {
    const r = run([person(), profilePage()]);
    expect(r.status).toBe('passed');
    const recs = has(r, 'google-profile-page-recommended-property-missing');
    expect(recs.some((f) => f.selector === 'mainEntity.agentInteractionStatistic')).toBe(true);
    expect(recs.some((f) => f.selector === 'mainEntity.interactionStatistic')).toBe(true);
    expect(recs.every((f) => f.severity === 'info' && f.measurementState.kind === 'notMeasured')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Other Person/Organization recommended properties
// ---------------------------------------------------------------------------

describe('profile-page validator - other recommended properties', () => {
  it('32. accepts valid description, identifier and alternateName', () => {
    const r = run([
      person('Katie', [
        gProp('description', 'Runner and forum moderator.'),
        gProp('identifier', 'https://example.com/users/katie#id'),
        gProp('alternateName', '@katie'),
      ]),
      profilePage(),
    ]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-profile-page-invalid-text-property')).toHaveLength(0);
  });

  it('33. accepts valid image URLs and rejects invalid ones', () => {
    const rGood = run([
      person('Katie', [urlProp('image', 'https://example.com/avatar.jpg')]),
      profilePage(),
    ]);
    expect(has(rGood, 'google-profile-page-invalid-image-url')).toHaveLength(0);
    expect(rGood.status).toBe('passed');

    const rBad = run([
      person('Katie', [gProp('image', 'not-a-url')]),
      profilePage(),
    ]);
    expect(has(rBad, 'google-profile-page-invalid-image-url')).toHaveLength(1);
    expect(rBad.status).toBe('passed');
  });

  it('34. accepts valid ImageObject image references', () => {
    const img = entity({ id: 'img1', types: ['ImageObject'], properties: [urlProp('contentUrl', 'https://example.com/avatar.jpg')] });
    const r = run([
      img,
      person('Katie', [nested('image', 'img1')]),
      profilePage(),
    ]);
    expect(has(r, 'google-profile-page-invalid-image-type')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('35. accepts multiple sameAs URLs', () => {
    const r = run([
      person('Katie', [
        urlProp('sameAs', 'https://example.com/users/katie'),
        urlProp('sameAs', 'https://social.example.com/katie'),
      ]),
      profilePage(),
    ]);
    expect(has(r, 'google-profile-page-invalid-sameAs-url')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('36. rejects invalid sameAs URLs', () => {
    const r = run([
      person('Katie', [gProp('sameAs', 'not-a-url')]),
      profilePage(),
    ]);
    expect(has(r, 'google-profile-page-invalid-sameAs-url')).toHaveLength(1);
    expect(r.status).toBe('passed');
  });

  it('37. treats hasPart as optional activity references', () => {
    const rAbsent = run([person(), profilePage()]);
    expect(rAbsent.status).toBe('passed');
    expect(has(rAbsent, 'google-profile-page-hasPart-nested-unresolvable')).toHaveLength(0);

    const rPresent = run([
      person(),
      profilePage([nested('mainEntity', 'auth1'), urlProp('hasPart', 'https://example.com/posts/1')]),
    ]);
    expect(rPresent.status).toBe('passed');

    const rUnresolved = run([
      person(),
      profilePage([nested('mainEntity', 'auth1'), nested('hasPart', 'missing-activity')]),
    ]);
    expect(has(rUnresolved, 'google-profile-page-hasPart-nested-unresolvable')).toHaveLength(1);
    expect(rUnresolved.status).toBe('partial');
  });
});

// ---------------------------------------------------------------------------
// Boundaries, formats, and isolation
// ---------------------------------------------------------------------------

describe('profile-page validator - boundaries and formats', () => {
  it('38. supports multiple independent ProfilePage observations in separate scopes', () => {
    const authB = person('Saul', [], 'auth2', { graphScope: 'block1:default' });
    const profileB = profilePage([nested('mainEntity', 'auth2')], { id: 'profile2', graphScope: 'block1:default' });
    const r = run([person(), profilePage(), authB, profileB]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-profile-page-multiple-profile-page')).toHaveLength(0);
  });

  it('39. supports JSON-LD, Microdata, and RDFa through the shared engine', () => {
    const jsonLdHtml = `
      <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "@type": "ProfilePage",
          "mainEntity": {
            "@type": "Person",
            "name": "Katie",
            "url": "https://example.com/users/katie"
          }
        }
      </script>
    `;
    const extracted = extractStructuredData(jsonLdHtml, 'https://example.com/profile/katie');
    const engine = buildGoogleFeatureEngine(new AbortController().signal);
    const res = engine.validatePage({
      page: { finalUrl: 'https://example.com/profile/katie' },
      observations: extracted.observations,
      byId: new Map(extracted.observations.map((o) => [o.id, o])),
      registry: DEFAULT_REGISTRY,
      signal: new AbortController().signal,
    });
    const ppRes = res.find((x) => x.featureId === 'profile-page');
    expect(ppRes).toBeDefined();
    expect(ppRes!.status).toBe('passed');

    for (const [format, scope, pageType, personType] of [
      ['microdata', 'document', 'https://schema.org/ProfilePage', 'https://schema.org/Person'],
      ['rdfa', 'document', 'https://schema.org/ProfilePage', 'https://schema.org/Person'],
    ] as const) {
      const a = person('Katie', [], 'auth1', { format, graphScope: scope, types: [personType] });
      const pp = profilePage([nested('mainEntity', 'auth1')], { id: 'profile1', format, graphScope: scope, types: [pageType] });
      const result = crawl([page({ finalUrl: 'https://example.com/profile/katie', structuredData: sd([a, pp]) })]);
      const findings = googleFeatureRule(ctx(result));
      expect(findings.some((f) => f.rule.startsWith('google-profile-page-'))).toBe(true);
      expect(findings.some((f) => f.rule === 'google-profile-page-missing-main-entity')).toBe(false);
    }
  });

  it('40. does not match standalone Person or Organization', () => {
    const obs = [
      entity({ id: 'p1', types: ['Person'], properties: [gProp('name', 'Katie')] }),
      entity({ id: 'o1', types: ['Organization'], properties: [gProp('name', 'Acme')] }),
    ];
    const result = crawl([page({ structuredData: sd(obs) })]);
    const findings = googleFeatureRule(ctx(result));
    expect(findings.filter((f) => f.rule.startsWith('google-profile-page-'))).toHaveLength(0);
  });

  it('41. QAPage and DiscussionForum validators remain unaffected', () => {
    const obs = [
      entity({ id: 'qa1', types: ['QAPage'], properties: [] }),
      entity({ id: 'df1', types: ['DiscussionForumPosting'], properties: [gProp('text', 'Post')] }),
    ];
    const result = crawl([page({ structuredData: sd(obs) })]);
    const findings = googleFeatureRule(ctx(result));
    expect(findings.filter((f) => f.rule.startsWith('google-profile-page-'))).toHaveLength(0);
    expect(getFeature('profile-page')?.validatorStatus).toBe('implemented');
  });

  it('42. recommended property omissions never independently fail validation', () => {
    const r = run([person(), profilePage()]);
    expect(r.status).toBe('passed');
    const recs = has(r, 'google-profile-page-recommended-property-missing');
    expect(recs.length).toBeGreaterThan(0);
    expect(recs.every((f) => f.severity === 'info' && f.measurementState.kind === 'notMeasured')).toBe(true);
  });

  it('43. unverifiable page eligibility remains notMeasured', () => {
    const r = run([person(), profilePage()]);
    const f = has(r, 'google-profile-page-page-eligibility-not-measured')[0]!;
    expect(f.measurementState.kind).toBe('notMeasured');
    expect(f.severity).toBe('info');
    expect(r.status).toBe('passed');
  });
});
