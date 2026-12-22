/**
 * Google VideoObject feature validator tests (Phase 5B.2.5).
 *
 * Offline tests using local fixtures and the pinned Schema.org registry.
 * No internet access required.
 */
import { describe, it, expect } from 'vitest';
import type { CrawlResult, StructuredDataObservation, StructuredDataResult } from '@open-seo-agent-kit/crawler';
import { DEFAULT_REGISTRY } from '../../src/structured-data/vocabulary/registry.js';
import { videoObjectValidator } from '../../src/structured-data/google/validators/video-object.js';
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
  return videoObjectValidator.validate({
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
    id: 'creator1',
    types: ['Person'],
    properties: name !== null ? [gProp('name', name)] : [],
    ...o,
  });

const organization = (name: string | null = 'Acme', o: Partial<StructuredDataObservation> = {}) =>
  entity({
    id: 'creator1',
    types: ['Organization'],
    properties: name !== null ? [gProp('name', name)] : [],
    ...o,
  });

const interactionCounter = (
  interactionType = 'WatchAction',
  count = '5647018',
  o: Partial<StructuredDataObservation> = {}
) =>
  entity({
    id: 'ic1',
    types: ['InteractionCounter'],
    properties: [
      nested('interactionType', 'it1'),
      gProp('userInteractionCount', count),
    ],
    ...o,
  });

const interactionType = (type = 'WatchAction', o: Partial<StructuredDataObservation> = {}) =>
  entity({
    id: 'it1',
    types: [type],
    properties: [],
    ...o,
  });

const video = (props: StructuredDataObservation['properties'], o: Partial<StructuredDataObservation> = {}) =>
  entity({ id: 'video1', types: ['VideoObject'], properties: props, ...o });

const requiredProps = (extra: StructuredDataObservation['properties'] = []) => [
  gProp('name', 'Introducing the self-driving bicycle in the Netherlands'),
  gProp('thumbnailUrl', 'https://example.com/photos/1x1/photo.jpg'),
  gProp('uploadDate', '2024-03-31T08:00:00+08:00'),
  ...extra,
];

const validVideo = (extra: StructuredDataObservation['properties'] = []) => [
  interactionType('WatchAction'),
  interactionCounter('WatchAction', '5647018'),
  video(requiredProps(extra)),
];

const has = (r: ReturnType<typeof run>, rule: string) => byRule(r.findings, rule);

describe('video object validator', () => {
  it('accepts a valid VideoObject', () => {
    const r = run(validVideo());
    expect(r.status).toBe('passed');
    expect(r.label).toBe('Google documented technical checks passed');
    expect(has(r, 'google-video-missing-name')).toHaveLength(0);
    expect(has(r, 'google-video-missing-thumbnail-url')).toHaveLength(0);
    expect(has(r, 'google-video-missing-upload-date')).toHaveLength(0);
  });

  it('reports a missing name', () => {
    const v = video([
      gProp('thumbnailUrl', 'https://example.com/photo.jpg'),
      gProp('uploadDate', '2024-03-31T08:00:00+08:00'),
    ]);
    const r = run([v]);
    const f = has(r, 'google-video-missing-name');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('reports a missing thumbnailUrl', () => {
    const v = video([
      gProp('name', 'Video'),
      gProp('uploadDate', '2024-03-31T08:00:00+08:00'),
    ]);
    const r = run([v]);
    expect(has(r, 'google-video-missing-thumbnail-url')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('reports an empty thumbnailUrl array', () => {
    const v = video([
      gProp('name', 'Video'),
      gProp('thumbnailUrl', ''),
      gProp('uploadDate', '2024-03-31T08:00:00+08:00'),
    ]);
    const r = run([v]);
    expect(has(r, 'google-video-missing-thumbnail-url')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('accepts multiple valid thumbnail URLs', () => {
    const v = video([
      gProp('name', 'Video'),
      gProp('thumbnailUrl', 'https://example.com/photos/1x1/photo.jpg'),
      gProp('thumbnailUrl', 'https://example.com/photos/4x3/photo.jpg'),
      gProp('thumbnailUrl', 'https://example.com/photos/16x9/photo.jpg'),
      gProp('uploadDate', '2024-03-31T08:00:00+08:00'),
    ]);
    const r = run([v]);
    expect(has(r, 'google-video-missing-thumbnail-url')).toHaveLength(0);
    expect(has(r, 'google-video-invalid-thumbnail-url')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports an invalid thumbnail URL', () => {
    const v = video([
      gProp('name', 'Video'),
      gProp('thumbnailUrl', 'not-a-url'),
      gProp('uploadDate', '2024-03-31T08:00:00+08:00'),
    ]);
    const r = run([v]);
    expect(has(r, 'google-video-invalid-thumbnail-url')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('reports a missing uploadDate', () => {
    const v = video([
      gProp('name', 'Video'),
      gProp('thumbnailUrl', 'https://example.com/photo.jpg'),
    ]);
    const r = run([v]);
    expect(has(r, 'google-video-missing-upload-date')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('accepts a valid timezone-qualified uploadDate', () => {
    const v = video([
      gProp('name', 'Video'),
      gProp('thumbnailUrl', 'https://example.com/photo.jpg'),
      gProp('uploadDate', '2024-03-31T08:00:00+08:00'),
    ]);
    const r = run([v]);
    expect(has(r, 'google-video-invalid-upload-date')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts a valid timezone-unspecified uploadDate', () => {
    const v = video([
      gProp('name', 'Video'),
      gProp('thumbnailUrl', 'https://example.com/photo.jpg'),
      gProp('uploadDate', '2024-03-31T08:00:00'),
    ]);
    const r = run([v]);
    expect(has(r, 'google-video-invalid-upload-date')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it.each([
    ['not-a-date', 'prose'],
    ['2024-02-30', 'invalid calendar date'],
    ['2024-03-31T25:00', 'hour out of range'],
  ])('reports an invalid uploadDate (%s)', (value) => {
    const v = video([
      gProp('name', 'Video'),
      gProp('thumbnailUrl', 'https://example.com/photo.jpg'),
      gProp('uploadDate', value),
    ]);
    const r = run([v]);
    expect(has(r, 'google-video-invalid-upload-date')).toHaveLength(1);
  });

  it('rejects a date-only uploadDate (not a complete DateTime)', () => {
    const v = video([
      gProp('name', 'Video'),
      gProp('thumbnailUrl', 'https://example.com/photo.jpg'),
      gProp('uploadDate', '2024-03-31'),
    ]);
    const r = run([v]);
    expect(has(r, 'google-video-invalid-upload-date')).toHaveLength(1);
  });

  it('accepts a valid contentUrl', () => {
    const v = video(requiredProps([gProp('contentUrl', 'https://www.example.com/video/123/file.mp4')]));
    const r = run([v]);
    expect(has(r, 'google-video-invalid-content-url')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports an invalid contentUrl', () => {
    const v = video(requiredProps([gProp('contentUrl', 'ftp://example.com/video.mp4')]));
    const r = run([v]);
    expect(has(r, 'google-video-invalid-content-url')).toHaveLength(1);
  });

  it('accepts a valid embedUrl', () => {
    const v = video(requiredProps([gProp('embedUrl', 'https://www.example.com/embed/123')]));
    const r = run([v]);
    expect(has(r, 'google-video-invalid-embed-url')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports an invalid embedUrl', () => {
    const v = video(requiredProps([gProp('embedUrl', '//example.com/embed')]));
    const r = run([v]);
    expect(has(r, 'google-video-invalid-embed-url')).toHaveLength(1);
  });

  it('accepts a nested Person creator', () => {
    const v = video(requiredProps([nested('creator', 'creator1')]));
    const r = run([person(), v]);
    expect(has(r, 'google-video-missing-creator-name')).toHaveLength(0);
    expect(has(r, 'google-video-creator-unexpected-type')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts a nested Organization creator', () => {
    const v = video(requiredProps([nested('creator', 'creator1')]));
    const r = run([organization(), v]);
    expect(has(r, 'google-video-missing-creator-name')).toHaveLength(0);
    expect(has(r, 'google-video-creator-unexpected-type')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('accepts an author alternative', () => {
    const v = video(requiredProps([nested('author', 'creator1')]));
    const r = run([person('Jane Doe'), v]);
    expect(has(r, 'google-video-missing-creator-name')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('reports a creator missing both name and alternateName', () => {
    const v = video(requiredProps([nested('creator', 'creator1')]));
    const r = run([person(null), v]);
    const f = has(r, 'google-video-missing-creator-name');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(r.status).toBe('passed');
  });

  it('reports an unresolved creator reference as notMeasured and partial', () => {
    const v = video(requiredProps([nested('creator', 'missing-creator')]));
    const r = run([v]);
    const f = has(r, 'google-video-creator-nested-unresolvable');
    expect(f).toHaveLength(1);
    expect(r.status).toBe('partial');
  });

  it('accepts a valid duration', () => {
    const v = video(requiredProps([gProp('duration', 'PT1M54S')]));
    const r = run([v]);
    expect(has(r, 'google-video-invalid-duration')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it.each([
    ['P10M', 0],
    ['P1W', 0],
    ['PT00H30M5S', 0],
    ['P1Y2M3DT4H5M6S', 0],
    ['not-a-duration', 1],
    ['P', 1],
    ['PT', 1],
  ])('validates duration %s', (value, invalid) => {
    const v = video(requiredProps([gProp('duration', value)]));
    const r = run([v]);
    expect(has(r, 'google-video-invalid-duration')).toHaveLength(invalid);
  });

  it('accepts a valid expires DateTime', () => {
    const v = video(requiredProps([gProp('expires', '2024-10-30T14:37:14+00:00')]));
    const r = run([v]);
    expect(has(r, 'google-video-invalid-expires')).toHaveLength(0);
    expect(has(r, 'google-video-expiration-not-measured')).toHaveLength(1);
    expect(r.status).toBe('passed');
  });

  it('reports an invalid expires DateTime', () => {
    const v = video(requiredProps([gProp('expires', 'not-a-date')]));
    const r = run([v]);
    expect(has(r, 'google-video-invalid-expires')).toHaveLength(1);
  });

  it('records expiration as notMeasured without a stable audit timestamp', () => {
    const v = video(requiredProps([gProp('expires', '2024-10-30T14:37:14+00:00')]));
    const r = run([v]);
    const f = has(r, 'google-video-expiration-not-measured');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
  });

  it.each([
    [['US'], ['NL'], 1],
    [['US'], [], 0],
    [[], ['NL'], 0],
    [[], [], 0],
  ])('checks ineligibleRegion/regionsAllowed consistency', (ineligible, allowed, expected) => {
    const extra: StructuredDataObservation['properties'] = [];
    for (const r of ineligible) extra.push(gProp('ineligibleRegion', r));
    for (const r of allowed) extra.push(gProp('regionsAllowed', r));
    const v = video(requiredProps(extra));
    const r = run([v]);
    expect(has(r, 'google-video-region-conflict')).toHaveLength(expected);
  });

  it('reports region verification as notMeasured when a region is present', () => {
    const v = video(requiredProps([gProp('regionsAllowed', 'US')]));
    const r = run([v]);
    const f = has(r, 'google-video-region-verification-not-measured');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
    expect(r.status).toBe('passed');
  });

  it.each([
    ['WatchAction', 0],
    ['LikeAction', 0],
    ['CommentAction', 0],
    ['ShareAction', 0],
    ['UnknownAction', 1],
  ])('validates interaction type %s', (type, invalid) => {
    const r = run([interactionType(type), interactionCounter(type), video(requiredProps([nested('interactionStatistic', 'ic1')]))]);
    expect(has(r, 'google-video-invalid-interaction-type')).toHaveLength(invalid);
  });

  it('reports an invalid interaction type', () => {
    const r = run([
      interactionType('UnknownAction'),
      interactionCounter('UnknownAction'),
      video(requiredProps([nested('interactionStatistic', 'ic1')])),
    ]);
    expect(has(r, 'google-video-invalid-interaction-type')).toHaveLength(1);
  });

  it.each([
    ['-1', 1],
    ['3.5', 1],
    ['abc', 1],
    ['0', 0],
    ['5647018', 0],
  ])('validates userInteractionCount %s', (count, invalid) => {
    const r = run([
      interactionType('WatchAction'),
      interactionCounter('WatchAction', count),
      video(requiredProps([nested('interactionStatistic', 'ic1')])),
    ]);
    expect(has(r, 'google-video-invalid-interaction-count')).toHaveLength(invalid);
  });

  it('reports an unresolved interactionStatistic reference as notMeasured and partial', () => {
    const v = video(requiredProps([nested('interactionStatistic', 'missing-ic')]));
    const r = run([v]);
    const f = has(r, 'google-video-interaction-statistic-nested-unresolvable');
    expect(f).toHaveLength(1);
    expect(r.status).toBe('partial');
  });

  it('validates multiple independent VideoObject observations', () => {
    const v1 = video([
      gProp('thumbnailUrl', 'https://example.com/photo.jpg'),
      gProp('uploadDate', '2024-03-31T08:00:00+08:00'),
    ], { id: 'video1' });
    const v2 = video([
      gProp('thumbnailUrl', 'https://example.com/photo.jpg'),
      gProp('uploadDate', '2024-03-31T08:00:00+08:00'),
    ], { id: 'video2' });
    const r = run([v1, v2]);
    // Both lack name → two missing-name findings, one per entity.
    const missing = has(r, 'google-video-missing-name');
    expect(missing).toHaveLength(2);
    // Each finding targets a different entity (entityId embedded in the finding id).
    expect(new Set(missing.map((f) => f.id)).size).toBe(2);
    expect(r.status).toBe('issues');
  });

  it('keeps graph scopes isolated', () => {
    const v1 = video([
      gProp('thumbnailUrl', 'https://example.com/photo.jpg'),
      gProp('uploadDate', '2024-03-31T08:00:00+08:00'),
    ], { id: 'video1', graphScope: 'block0:default' });
    const v2 = video(requiredProps(), { id: 'video2', graphScope: 'block1:default' });
    const r = run([v1, v2]);
    const missingName = has(r, 'google-video-missing-name');
    expect(missingName).toHaveLength(1);
    expect(missingName[0]!.id).toContain('video1');
  });

  it('supports JSON-LD and Microdata formats independently', () => {
    const md = validVideo().map((o) => ({ ...o, format: 'microdata' as const, graphScope: 'document' }));
    const rm = run(md);
    expect(rm.status).toBe('passed');

    const rdfa = validVideo().map((o) => ({ ...o, format: 'rdfa' as const, graphScope: 'doc' }));
    const rr = run(rdfa);
    expect(rr.status).toBe('passed');
  });

  it('does not fail validation when recommended properties are missing', () => {
    const v = video([
      gProp('name', 'Video'),
      gProp('thumbnailUrl', 'https://example.com/photo.jpg'),
      gProp('uploadDate', '2024-03-31T08:00:00+08:00'),
    ]);
    const r = run([v]);
    expect(r.status).toBe('passed');
    // Recommended omissions are informational, never failures.
    const low = r.findings.filter((f) => f.severity === 'low');
    expect(low).toHaveLength(0);
  });

  it('runs inside the shared engine without changing other validators', () => {
    const article = entity({ id: 'art1', types: ['Article'], properties: [] });
    const v = video(requiredProps());
    const c = crawl([p([v, article])]);
    const findings = googleFeatureRule(ctx(c));
    expect(findings.some((f) => f.rule.startsWith('google-video-'))).toBe(true);
    expect(findings.some((f) => f.rule.startsWith('google-article-'))).toBe(true);
    const videoIds = findings.filter((f) => f.rule.startsWith('google-video-')).map((f) => f.id);
    expect(new Set(videoIds).size).toBe(videoIds.length);
  });
});
