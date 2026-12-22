/**
 * Google Discussion Forum structured data validator tests (Phase 5B.2.9).
 *
 * Offline tests using local fixtures and the pinned Schema.org registry.
 * No internet access required.
 */
import { describe, it, expect } from 'vitest';
import { extractStructuredData } from '@open-seo-agent-kit/crawler';
import type { CrawlResult, StructuredDataObservation, StructuredDataResult } from '@open-seo-agent-kit/crawler';
import { DEFAULT_REGISTRY } from '../../src/structured-data/vocabulary/registry.js';
import { discussionForumValidator } from '../../src/structured-data/google/validators/discussion-forum.js';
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
  sourcePageUrl: 'https://forum.example.com/threads/1',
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

const run = (
  observations: StructuredDataObservation[],
  pageUrl = 'https://forum.example.com/threads/1'
) => {
  const p = page({ finalUrl: pageUrl, structuredData: sd(observations) });
  const result: CrawlResult = crawl([p]);
  return discussionForumValidator.validate({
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

const forumPost = (
  props: StructuredDataObservation['properties'] = [
    nested('author', 'auth1'),
    gProp('datePublished', '2026-03-01T08:34:34+02:00'),
    gProp('text', 'How did you prepare for the marathon?'),
  ],
  o: Partial<StructuredDataObservation> = {}
) => entity({ id: 'post1', types: ['DiscussionForumPosting'], properties: props, ...o });

const has = (r: ReturnType<typeof run>, rule: string) => byRule(r.findings, rule);

// ---------------------------------------------------------------------------
// Core post matching, required properties, and DateTime handling
// ---------------------------------------------------------------------------

describe('discussion-forum validator - core post requirements', () => {
  it('1. accepts a valid DiscussionForumPosting', () => {
    const r = run([person(), forumPost()]);
    expect(r.status).toBe('passed');
    expect(r.label).toBe('Google documented technical checks passed');
    expect(has(r, 'google-discussion-forum-missing-author')).toHaveLength(0);
    expect(has(r, 'google-discussion-forum-missing-date-published')).toHaveLength(0);
    expect(has(r, 'google-discussion-forum-missing-post-content')).toHaveLength(0);
    expect(has(r, 'google-discussion-forum-ugc-eligibility-not-measured')[0]!.measurementState.kind).toBe('notMeasured');
  });

  it('2. accepts SocialMediaPosting and does not flag omitted headline', () => {
    const social = forumPost(
      [nested('author', 'auth1'), gProp('datePublished', '2026-03-01T09:00:00Z'), gProp('text', 'Social status update')],
      { types: ['SocialMediaPosting'] }
    );
    const r = run([person(), social]);
    expect(r.status).toBe('passed');
    const missingRecs = has(r, 'google-discussion-forum-recommended-property-missing');
    expect(missingRecs.some((f) => f.selector === 'post.headline')).toBe(false);

    // By contrast, DiscussionForumPosting notes missing recommended headline as advisory info
    const forumMissingHeadline = run([person(), forumPost()]);
    expect(has(forumMissingHeadline, 'google-discussion-forum-recommended-property-missing').some((f) => f.selector === 'post.headline')).toBe(true);
  });

  it('3. validates multiple independent posts on one page without requiring mainEntity', () => {
    const a2 = person('Bob', [], 'auth2');
    const p1 = forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T09:00:00Z'), gProp('text', 'Post 1')], { id: 'p1' });
    const p2 = forumPost([nested('author', 'auth2'), gProp('datePublished', '2026-03-01T10:00:00Z'), gProp('text', 'Post 2')], { id: 'p2' });
    const r = run([person(), a2, p1, p2]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-discussion-forum-missing-author')).toHaveLength(0);
  });

  it('4. reports missing, non-entity, invalid-type, and unresolved author references (including null nestedEntityId)', () => {
    const rMissing = run([forumPost([gProp('datePublished', '2026-03-01T09:00:00Z'), gProp('text', 'Hi')])]);
    expect(has(rMissing, 'google-discussion-forum-missing-author')).toHaveLength(1);
    expect(rMissing.status).toBe('issues');

    const rScalar = run([forumPost([gProp('author', 'Katie'), gProp('datePublished', '2026-03-01T09:00:00Z'), gProp('text', 'Hi')])]);
    expect(has(rScalar, 'google-discussion-forum-author-not-entity')).toHaveLength(1);
    expect(rScalar.status).toBe('issues');

    const wrongAuthor = entity({ id: 'auth1', types: ['Product'], properties: [gProp('name', 'Widget')] });
    const rInvalidType = run([wrongAuthor, forumPost()]);
    expect(has(rInvalidType, 'google-discussion-forum-invalid-author-type')).toHaveLength(1);
    expect(rInvalidType.status).toBe('issues');

    const rUnresolved = run([forumPost()]);
    expect(has(rUnresolved, 'google-discussion-forum-author-nested-unresolvable')).toHaveLength(1);
    expect(has(rUnresolved, 'google-discussion-forum-missing-author-name')).toHaveLength(0);
    expect(rUnresolved.status).toBe('partial');

    const rNullNested = run([
      forumPost([
        gProp('author', null, { valueKind: 'nested', nestedEntityId: null }),
        gProp('datePublished', '2026-03-01T09:00:00Z'),
        gProp('text', 'Hi'),
      ]),
    ]);
    expect(has(rNullNested, 'google-discussion-forum-author-nested-unresolvable')).toHaveLength(1);
    expect(rNullNested.status).toBe('partial');
  });

  it('5. supports both Person and Organization authors', () => {
    const org = entity({ id: 'auth1', types: ['Organization'], properties: [gProp('name', 'Forum Community Team')] });
    const r = run([org, forumPost()]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-discussion-forum-invalid-author-type')).toHaveLength(0);
  });

  it('6. rejects missing, empty, and whitespace-only author.name', () => {
    for (const badAuth of [
      entity({ id: 'auth1', types: ['Person'], properties: [] }),
      entity({ id: 'auth1', types: ['Person'], properties: [gProp('name', '')] }),
      entity({ id: 'auth1', types: ['Person'], properties: [gProp('name', '  \t ')] }),
    ]) {
      const r = run([badAuth, forumPost()]);
      expect(has(r, 'google-discussion-forum-missing-author-name')).toHaveLength(1);
      expect(r.status).toBe('issues');
    }
  });

  it('7. rejects missing and malformed datePublished', () => {
    const rMissing = run([person(), forumPost([nested('author', 'auth1'), gProp('text', 'No date')])]);
    expect(has(rMissing, 'google-discussion-forum-missing-date-published')).toHaveLength(1);
    expect(rMissing.status).toBe('issues');

    for (const badDate of ['not-a-date', '2026-02-30T10:00:00Z', '2026-03-01T25:00:00Z']) {
      const rBad = run([
        person(),
        forumPost([nested('author', 'auth1'), gProp('datePublished', badDate), gProp('text', 'Bad date')]),
      ]);
      expect(has(rBad, 'google-discussion-forum-invalid-date-published')).toHaveLength(1);
      expect(rBad.status).toBe('issues');
    }
  });

  it('8. accepts timezone-qualified and timezone-unspecified DateTime without assuming UTC', () => {
    for (const dt of ['2026-03-01T08:34:34+02:00', '2026-03-01T08:34:34Z', '2026-03-01T08:34:34', '2026-03-01T08:34']) {
      const r = run([person(), forumPost([nested('author', 'auth1'), gProp('datePublished', dt), gProp('text', 'Post')])]);
      expect(r.status).toBe('passed');
    }
  });

  it('9. rejects date-only input for required DateTime datePublished', () => {
    const r = run([
      person(),
      forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01'), gProp('text', 'Date only')]),
    ]);
    expect(has(r, 'google-discussion-forum-date-published-missing-time')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });
});

// ---------------------------------------------------------------------------
// Content representations, media & pagination exception
// ---------------------------------------------------------------------------

describe('discussion-forum validator - content & pagination exception', () => {
  it('10. accepts valid text-only post', () => {
    const r = run([person(), forumPost()]);
    expect(r.status).toBe('passed');
  });

  it('11. accepts valid image-only post (URL and ImageObject)', () => {
    const rUrl = run([
      person(),
      forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:00:00Z'), urlProp('image', 'https://example.com/photo.jpg')]),
    ]);
    expect(rUrl.status).toBe('passed');

    const img = entity({ id: 'img1', types: ['ImageObject'], properties: [urlProp('contentUrl', 'https://example.com/photo.jpg')] });
    const rObj = run([
      person(),
      img,
      forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:00:00Z'), nested('image', 'img1')]),
    ]);
    expect(rObj.status).toBe('passed');
  });

  it('12. accepts valid video-only post (VideoObject or URL reference)', () => {
    const vid = entity({ id: 'vid1', types: ['VideoObject'], properties: [gProp('name', 'Clip'), urlProp('embedUrl', 'https://example.com/v')] });
    const rObj = run([
      person(),
      vid,
      forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:00:00Z'), nested('video', 'vid1')]),
    ]);
    expect(rObj.status).toBe('passed');

    const rUrl = run([
      person(),
      forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:00:00Z'), urlProp('video', 'https://example.com/video.mp4')]),
    ]);
    expect(rUrl.status).toBe('passed');
  });

  it('13. fails when all content representations (text, image, video) and external url are missing', () => {
    const r = run([person(), forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:00:00Z')])]);
    expect(has(r, 'google-discussion-forum-missing-post-content')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('14. handles invalid and unresolved media references properly', () => {
    const wrongImg = entity({ id: 'img1', types: ['Person'], properties: [gProp('name', 'Not an image')] });
    const rWrong = run([
      person(),
      wrongImg,
      forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:00:00Z'), nested('image', 'img1')]),
    ]);
    expect(has(rWrong, 'google-discussion-forum-invalid-image-type')).toHaveLength(1);
    expect(has(rWrong, 'google-discussion-forum-missing-post-content')).toHaveLength(1);
    expect(rWrong.status).toBe('issues');

    const rBadUrl = run([
      person(),
      forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:00:00Z'), gProp('video', 'bad-video-url')]),
    ]);
    expect(has(rBadUrl, 'google-discussion-forum-invalid-video-url')).toHaveLength(1);
    expect(rBadUrl.status).toBe('issues');

    const rUnresolved = run([
      person(),
      forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:00:00Z'), nested('image', 'missing-img')]),
    ]);
    expect(has(rUnresolved, 'google-discussion-forum-image-nested-unresolvable')).toHaveLength(1);
    expect(has(rUnresolved, 'google-discussion-forum-missing-post-content')).toHaveLength(0);
    expect(rUnresolved.status).toBe('partial');
  });

  it('15. accepts paginated-post external canonical url exception on later/listing pages', () => {
    const post = forumPost([
      nested('author', 'auth1'),
      gProp('datePublished', '2026-03-01T10:00:00Z'),
      urlProp('url', 'https://forum.example.com/threads/1'),
    ]);
    const r = run([person(), post], 'https://forum.example.com/threads/1?page=2');
    expect(r.status).toBe('passed');
    expect(has(r, 'google-discussion-forum-missing-post-content')).toHaveLength(0);
    expect(has(r, 'google-discussion-forum-pagination-content-exception-applied')[0]!.measurementState.kind).toBe('notMeasured');
  });

  it('16. fails missing, invalid, or same-page url under pagination exception', () => {
    const invalidUrlPost = forumPost([
      nested('author', 'auth1'),
      gProp('datePublished', '2026-03-01T10:00:00Z'),
      gProp('url', 'not-a-valid-url'),
    ]);
    const rInvalid = run([person(), invalidUrlPost], 'https://forum.example.com/threads/1?page=2');
    expect(has(rInvalid, 'google-discussion-forum-invalid-url')).toHaveLength(1);
    expect(has(rInvalid, 'google-discussion-forum-missing-post-content')).toHaveLength(1);
    expect(rInvalid.status).toBe('issues');

    const sameUrlPost = forumPost([
      nested('author', 'auth1'),
      gProp('datePublished', '2026-03-01T10:00:00Z'),
      urlProp('url', 'https://forum.example.com/threads/1#top'),
    ]);
    const rSame = run([person(), sameUrlPost], 'https://forum.example.com/threads/1');
    expect(has(rSame, 'google-discussion-forum-missing-post-content')).toHaveLength(1);
    expect(rSame.status).toBe('issues');
  });

  it('17. does not falsely fail when page context cannot verify pagination/category status', () => {
    const post = forumPost([
      nested('author', 'auth1'),
      gProp('datePublished', '2026-03-01T10:00:00Z'),
      urlProp('url', 'https://forum.example.com/threads/original'),
    ]);
    const r = run([person(), post], 'https://forum.example.com/unknown-container');
    expect(r.status).toBe('passed');
    expect(has(r, 'google-discussion-forum-missing-post-content')).toHaveLength(0);
    expect(has(r, 'google-discussion-forum-post-content-pagination-exception-not-measured')[0]!.measurementState.kind).toBe('notMeasured');
  });

  it('18. does not fail when mainEntity is omitted on WebPage/discussion page', () => {
    const r = run([person(), forumPost()]);
    expect(r.status).toBe('passed');
  });

  it('19. validates multiple primary DiscussionForumPosting observations on a category/thread page', () => {
    const auth2 = person('Bob', [], 'auth2');
    const p1 = forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:00:00Z'), urlProp('url', 'https://forum.example.com/t/1')], { id: 'p1' });
    const p2 = forumPost([nested('author', 'auth2'), gProp('datePublished', '2026-03-01T11:00:00Z'), urlProp('url', 'https://forum.example.com/t/2')], { id: 'p2' });
    const r = run([person(), auth2, p1, p2], 'https://forum.example.com/category/running');
    expect(r.status).toBe('passed');
    expect(has(r, 'google-discussion-forum-pagination-content-exception-applied')).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// Comment, InteractionCounter, sharedContent, digitalSourceType & boundaries
// ---------------------------------------------------------------------------

describe('discussion-forum validator - comments, interactions, sharedContent & boundaries', () => {
  it('20. validates Comment.author requirements', () => {
    const badC = entity({ id: 'c1', types: ['Comment'], properties: [gProp('datePublished', '2026-03-01T11:00:00Z'), gProp('text', 'Reply')] });
    const r = run([
      person(),
      badC,
      forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:00:00Z'), gProp('text', 'Op'), nested('comment', 'c1')]),
    ]);
    expect(has(r, 'google-discussion-forum-missing-author')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('21. validates Comment.datePublished as required ISO 8601 DateTime', () => {
    const auth2 = person('Bob', [], 'auth2');
    const badC = entity({ id: 'c1', types: ['Comment'], properties: [nested('author', 'auth2'), gProp('datePublished', '2026-03-01'), gProp('text', 'Reply')] });
    const r = run([
      person(),
      auth2,
      badC,
      forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:00:00Z'), gProp('text', 'Op'), nested('comment', 'c1')]),
    ]);
    expect(has(r, 'google-discussion-forum-date-published-missing-time')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('22. accepts Comment text, image, or video; does not apply post pagination exception to Comment', () => {
    const auth2 = person('Bob', [], 'auth2');
    const cImg = entity({ id: 'c1', types: ['Comment'], properties: [nested('author', 'auth2'), gProp('datePublished', '2026-03-01T11:00:00Z'), urlProp('image', 'https://example.com/c.jpg')] });
    const cVid = entity({ id: 'c2', types: ['Comment'], properties: [nested('author', 'auth2'), gProp('datePublished', '2026-03-01T11:05:00Z'), urlProp('video', 'https://example.com/c.mp4')] });
    const rGood = run([
      person(),
      auth2,
      cImg,
      cVid,
      forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:00:00Z'), gProp('text', 'Op'), nested('comment', 'c1'), nested('comment', 'c2')]),
    ]);
    expect(rGood.status).toBe('passed');

    const cUrlOnly = entity({ id: 'c3', types: ['Comment'], properties: [nested('author', 'auth2'), gProp('datePublished', '2026-03-01T11:10:00Z'), urlProp('url', 'https://forum.example.com/c/3')] });
    const rBad = run(
      [person(), auth2, cUrlOnly, forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:00:00Z'), gProp('text', 'Op'), nested('comment', 'c3')])],
      'https://forum.example.com/threads/1?page=2'
    );
    expect(has(rBad, 'google-discussion-forum-missing-comment-content')).toHaveLength(1);
    expect(rBad.status).toBe('issues');
  });

  it('23. validates nested and threaded comments while preserving source order', () => {
    const auth2 = person('Bob', [], 'auth2');
    const reply = entity({
      id: 'c2',
      types: ['Comment'],
      properties: [nested('author', 'auth1'), gProp('datePublished', '2026-03-01T12:00:00Z'), gProp('text', '')],
    });
    const top1 = entity({
      id: 'c1',
      types: ['Comment'],
      properties: [nested('author', 'auth2'), gProp('datePublished', '2026-03-01T11:00:00Z'), gProp('text', 'First reply'), nested('comment', 'c2')],
    });
    const top2 = entity({
      id: 'c3',
      types: ['Comment'],
      properties: [nested('author', 'auth2'), gProp('datePublished', '2026-03-01T11:30:00Z'), gProp('text', 'Second reply')],
    });
    const r = run([
      person(),
      auth2,
      reply,
      top1,
      top2,
      forumPost([
        nested('author', 'auth1'),
        gProp('datePublished', '2026-03-01T10:00:00Z'),
        gProp('text', 'Op'),
        nested('comment', 'c1'),
        nested('comment', 'c3'),
      ]),
    ]);
    expect(has(r, 'google-discussion-forum-missing-comment-content')).toHaveLength(1);
    expect(r.status).toBe('issues');
  });

  it('24. handles cyclic comments safely without infinite recursion', () => {
    const auth2 = person('Bob', [], 'auth2');
    const c1 = entity({
      id: 'c1',
      types: ['Comment'],
      properties: [nested('author', 'auth2'), gProp('datePublished', '2026-03-01T11:00:00Z'), gProp('text', ''), nested('comment', 'c2')],
    });
    const c2 = entity({
      id: 'c2',
      types: ['Comment'],
      properties: [nested('author', 'auth1'), gProp('datePublished', '2026-03-01T12:00:00Z'), gProp('text', 'Reply'), nested('comment', 'c1')],
    });
    const r = run([
      person(),
      auth2,
      c1,
      c2,
      forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:00:00Z'), gProp('text', 'Op'), nested('comment', 'c1')]),
    ]);
    expect(has(r, 'google-discussion-forum-missing-comment-content')).toHaveLength(1);
    const ids = r.findings.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('25. prevents duplicate findings on repeated comment or author references without hiding errors', () => {
    const badSharedAuthor = entity({ id: 'auth2', types: ['Person'], properties: [] });
    const badSharedComment = entity({
      id: 'c1',
      types: ['Comment'],
      properties: [nested('author', 'auth2'), gProp('datePublished', '2026-03-01T11:00:00Z'), gProp('text', '')],
    });
    const p1 = forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:00:00Z'), gProp('text', 'P1'), nested('comment', 'c1')], { id: 'p1' });
    const p2 = forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:05:00Z'), gProp('text', 'P2'), nested('comment', 'c1')], { id: 'p2' });
    const r = run([person(), badSharedAuthor, badSharedComment, p1, p2]);
    expect(has(r, 'google-discussion-forum-missing-author-name')).toHaveLength(1);
    expect(has(r, 'google-discussion-forum-missing-comment-content')).toHaveLength(1);
  });

  it('26. enforces graph-scope isolation', () => {
    const authOtherScope = person('Katie', [], 'auth1', { graphScope: 'block1:default' });
    const r = run([authOtherScope, forumPost()]);
    expect(has(r, 'google-discussion-forum-author-nested-unresolvable')).toHaveLength(1);
    expect(r.status).toBe('partial');
  });

  it('27. enforces format isolation', () => {
    const cOtherFormat = entity({
      id: 'c1',
      format: 'microdata',
      graphScope: 'document',
      types: ['Comment'],
      properties: [gProp('text', 'Cross format')],
    });
    const r = run([
      person(),
      cOtherFormat,
      forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:00:00Z'), gProp('text', 'Op'), nested('comment', 'c1')]),
    ]);
    expect(has(r, 'google-discussion-forum-comment-nested-unresolvable')).toHaveLength(1);
    expect(r.status).toBe('partial');
  });

  it('28. validates InteractionCounter counts (accepts 0 and non-negative ints; rejects negative/fractional/malformed)', () => {
    const icGood = entity({
      id: 'ic1',
      types: ['InteractionCounter'],
      properties: [urlProp('interactionType', 'https://schema.org/LikeAction'), numProp('userInteractionCount', '0')],
    });
    const rGood = run([
      person(),
      icGood,
      forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:00:00Z'), gProp('text', 'Op'), nested('interactionStatistic', 'ic1')]),
    ]);
    expect(has(rGood, 'google-discussion-forum-invalid-user-interaction-count')).toHaveLength(0);
    expect(has(rGood, 'google-discussion-forum-interaction-authenticity-not-measured')).toHaveLength(1);

    const icBad = entity({
      id: 'ic2',
      types: ['InteractionCounter'],
      properties: [urlProp('interactionType', 'https://schema.org/LikeAction'), gProp('userInteractionCount', '-3')],
    });
    const rBad = run([
      person(),
      icBad,
      forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:00:00Z'), gProp('text', 'Op'), nested('interactionStatistic', 'ic2')]),
    ]);
    expect(has(rBad, 'google-discussion-forum-invalid-user-interaction-count')).toHaveLength(1);
  });

  it('29. enforces property-specific interactionType values for posts, comments, and authors (rejects arbitrary Action subtypes)', () => {
    const postStatValid = entity({
      id: 'ic-post-ok',
      types: ['InteractionCounter'],
      properties: [urlProp('interactionType', 'https://schema.org/ReplyAction'), numProp('userInteractionCount', '12')],
    });
    const postStatInvalidAction = entity({
      id: 'ic-post-bad',
      types: ['InteractionCounter'],
      properties: [urlProp('interactionType', 'https://schema.org/WriteAction'), numProp('userInteractionCount', '5')],
    });
    const authorAgentStatValid = entity({
      id: 'ic-author-agent-ok',
      types: ['InteractionCounter'],
      properties: [urlProp('interactionType', 'https://schema.org/WriteAction'), numProp('userInteractionCount', '42')],
    });
    const authorIncomingStatValid = entity({
      id: 'ic-author-in-ok',
      types: ['InteractionCounter'],
      properties: [urlProp('interactionType', 'https://schema.org/FollowAction'), numProp('userInteractionCount', '100')],
    });
    const authorStatArbitrary = entity({
      id: 'ic-author-bad',
      types: ['InteractionCounter'],
      properties: [urlProp('interactionType', 'https://schema.org/TradeAction'), numProp('userInteractionCount', '1')],
    });

    const auth = person('Katie', [
      nested('agentInteractionStatistic', 'ic-author-agent-ok'),
      nested('interactionStatistic', 'ic-author-in-ok'),
      nested('interactionStatistic', 'ic-author-bad'),
    ]);

    const r = run([
      auth,
      postStatValid,
      postStatInvalidAction,
      authorAgentStatValid,
      authorIncomingStatValid,
      authorStatArbitrary,
      forumPost([
        nested('author', 'auth1'),
        gProp('datePublished', '2026-03-01T10:00:00Z'),
        gProp('text', 'Op'),
        nested('interactionStatistic', 'ic-post-ok'),
        nested('interactionStatistic', 'ic-post-bad'),
      ]),
    ]);
    expect(has(r, 'google-discussion-forum-invalid-interaction-type')).toHaveLength(2);
    expect(r.status).toBe('passed');
  });

  it('30. validates supported and unsupported digitalSourceType values without assuming AI/human authorship', () => {
    const rGood = run([
      person(),
      forumPost([
        nested('author', 'auth1'),
        gProp('datePublished', '2026-03-01T10:00:00Z'),
        gProp('text', 'Op'),
        urlProp('digitalSourceType', 'https://schema.org/TrainedAlgorithmicMediaDigitalSource'),
      ]),
    ]);
    expect(has(rGood, 'google-discussion-forum-invalid-digital-source-type')).toHaveLength(0);

    const rBad = run([
      person(),
      forumPost([
        nested('author', 'auth1'),
        gProp('datePublished', '2026-03-01T10:00:00Z'),
        gProp('text', 'Op'),
        gProp('digitalSourceType', 'CustomSource'),
      ]),
    ]);
    expect(has(rBad, 'google-discussion-forum-invalid-digital-source-type')).toHaveLength(1);
  });

  it('31. supports creativeWorkStatus including Deleted without failing and flags empty creativeWorkStatus', () => {
    const rDeleted = run([
      person(),
      forumPost([
        nested('author', 'auth1'),
        gProp('datePublished', '2026-03-01T10:00:00Z'),
        gProp('text', '[deleted]'),
        gProp('creativeWorkStatus', 'Deleted'),
      ]),
    ]);
    expect(has(rDeleted, 'google-discussion-forum-invalid-creative-work-status')).toHaveLength(0);
    expect(rDeleted.status).toBe('passed');

    const rEmpty = run([
      person(),
      forumPost([
        nested('author', 'auth1'),
        gProp('datePublished', '2026-03-01T10:00:00Z'),
        gProp('text', 'Op'),
        gProp('creativeWorkStatus', '   '),
      ]),
    ]);
    expect(has(rEmpty, 'google-discussion-forum-invalid-creative-work-status')).toHaveLength(1);
  });

  it('32. validates supported sharedContent types (WebPage, ImageObject, VideoObject, DiscussionForumPosting, Comment) and rejects unsupported CreativeWork types', () => {
    const scWeb = entity({ id: 'sc1', types: ['WebPage'], properties: [urlProp('url', 'https://example.com/news')] });
    const scPost = entity({ id: 'sc2', types: ['DiscussionForumPosting'], properties: [urlProp('url', 'https://forum.example.com/orig')] });
    const rGood = run([
      person(),
      scWeb,
      scPost,
      forumPost([
        nested('author', 'auth1'),
        gProp('datePublished', '2026-03-01T10:00:00Z'),
        gProp('text', 'Sharing both'),
        nested('sharedContent', 'sc1'),
        nested('sharedContent', 'sc2'),
      ]),
    ]);
    expect(has(rGood, 'google-discussion-forum-invalid-shared-content-type')).toHaveLength(0);
    expect(has(rGood, 'google-discussion-forum-missing-author')).toHaveLength(0);
    expect(rGood.status).toBe('passed');

    const scUnsupported = entity({ id: 'sc3', types: ['Article'], properties: [urlProp('url', 'https://example.com/art')] });
    const rBad = run([
      person(),
      scUnsupported,
      forumPost([
        nested('author', 'auth1'),
        gProp('datePublished', '2026-03-01T10:00:00Z'),
        gProp('text', 'Sharing article'),
        nested('sharedContent', 'sc3'),
      ]),
    ]);
    expect(has(rBad, 'google-discussion-forum-invalid-shared-content-type')).toHaveLength(1);
  });

  it('33. validates post, author, and isPartOf URLs syntactically without external fetching', () => {
    const board = entity({ id: 'board1', types: ['CreativeWork'], properties: [gProp('name', 'Board'), gProp('url', 'invalid-board-url')] });
    const auth = person('Katie', [gProp('url', 'bad-author-url')]);
    const r = run([
      auth,
      board,
      forumPost([
        nested('author', 'auth1'),
        gProp('datePublished', '2026-03-01T10:00:00Z'),
        gProp('text', 'Op'),
        gProp('url', 'not-http'),
        nested('isPartOf', 'board1'),
      ]),
    ]);
    expect(has(r, 'google-discussion-forum-invalid-author-url')).toHaveLength(1);
    expect(has(r, 'google-discussion-forum-invalid-url')).toHaveLength(1);
    expect(has(r, 'google-discussion-forum-invalid-is-part-of-url')).toHaveLength(1);
  });

  it('34. does not match QAPage, FAQPage, Review, Question, or standalone Comment/InteractionCounter', () => {
    const obs = [
      entity({ id: 'qa1', types: ['QAPage'], properties: [] }),
      entity({ id: 'faq1', types: ['FAQPage'], properties: [] }),
      entity({ id: 'rev1', types: ['Review'], properties: [] }),
      entity({ id: 'q1', types: ['Question'], properties: [gProp('name', 'Q?')] }),
      entity({ id: 'c1', types: ['Comment'], properties: [gProp('text', 'Standalone')] }),
      entity({ id: 'ic1', types: ['InteractionCounter'], properties: [numProp('userInteractionCount', '1')] }),
    ];
    const result = crawl([page({ structuredData: sd(obs) })]);
    const findings = googleFeatureRule(ctx(result));
    expect(findings.filter((f) => f.rule.startsWith('google-discussion-forum-'))).toHaveLength(0);
  });

  it('35. does not match Article or BlogPosting even when they contain comments', () => {
    const c = entity({ id: 'c1', types: ['Comment'], properties: [gProp('text', 'Article comment')] });
    const art = entity({ id: 'art1', types: ['Article'], properties: [gProp('headline', 'News'), nested('comment', 'c1')] });
    const blog = entity({ id: 'blog1', types: ['BlogPosting'], properties: [gProp('headline', 'Blog'), nested('comment', 'c1')] });
    const multiBlog = entity({ id: 'blog2', types: ['SocialMediaPosting', 'BlogPosting'], properties: [gProp('headline', 'Blog')] });

    const result = crawl([page({ structuredData: sd([c, art, blog, multiBlog]) })]);
    const findings = googleFeatureRule(ctx(result));
    expect(findings.filter((f) => f.rule.startsWith('google-discussion-forum-'))).toHaveLength(0);
  });

  it('36. supports JSON-LD, Microdata, and RDFa through the shared extraction pipeline and engine', () => {
    const html = `
      <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "@type": "DiscussionForumPosting",
          "headline": "Favorite running shoes?",
          "text": "What shoes work best for marathon training?",
          "datePublished": "2026-03-01T08:34:34+02:00",
          "author": {
            "@type": "Person",
            "name": "Katie",
            "url": "https://forum.example.com/users/katie"
          },
          "comment": {
            "@type": "Comment",
            "text": "I prefer cushioned trainers for long runs.",
            "datePublished": "2026-03-01T09:15:00+02:00",
            "author": {
              "@type": "Person",
              "name": "Saul"
            }
          }
        }
      </script>
    `;
    const extracted = extractStructuredData(html, 'https://forum.example.com/threads/shoes');
    const engine = buildGoogleFeatureEngine(new AbortController().signal);
    const res = engine.validatePage({
      page: { finalUrl: 'https://forum.example.com/threads/shoes' },
      observations: extracted.observations,
      byId: new Map(extracted.observations.map((o) => [o.id, o])),
      registry: DEFAULT_REGISTRY,
      signal: new AbortController().signal,
    });
    const dfRes = res.find((x) => x.featureId === 'discussion-forum');
    expect(dfRes).toBeDefined();
    expect(dfRes!.status).toBe('passed');

    for (const [format, scope, postType, personType] of [
      ['microdata', 'document', 'https://schema.org/DiscussionForumPosting', 'https://schema.org/Person'],
      ['rdfa', 'document', 'https://schema.org/SocialMediaPosting', 'https://schema.org/Person'],
    ] as const) {
      const a = person('Katie', [], 'auth1', { format, graphScope: scope, types: [personType] });
      const post = forumPost(
        [nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:00:00Z'), gProp('text', 'Post text')],
        { format, graphScope: scope, types: [postType] }
      );
      const result = crawl([page({ finalUrl: 'https://forum.example.com/t/1', structuredData: sd([a, post]) })]);
      const findings = googleFeatureRule(ctx(result));
      expect(findings.some((f) => f.rule.startsWith('google-discussion-forum-'))).toBe(true);
      expect(findings.some((f) => f.rule === 'google-discussion-forum-missing-author')).toBe(false);
    }
  });

  it('37. ensures omitted recommended properties never independently fail validation', () => {
    const r = run([person(), forumPost()]);
    expect(r.status).toBe('passed');
    const recs = has(r, 'google-discussion-forum-recommended-property-missing');
    expect(recs.length).toBeGreaterThan(0);
    expect(recs.every((f) => f.severity === 'info' && f.measurementState.kind === 'notMeasured')).toBe(true);
  });

  it('38. validates multiple independent observations across scopes and leaves Education Q&A unimplemented', () => {
    const authB = person('Saul', [], 'auth2', { graphScope: 'block1:default' });
    const postB = forumPost(
      [nested('author', 'auth2'), gProp('datePublished', '2026-03-02T10:00:00Z'), gProp('text', 'Second graph post')],
      { id: 'post2', graphScope: 'block1:default' }
    );
    const r = run([person(), forumPost(), authB, postB]);
    expect(r.status).toBe('passed');
    expect(getFeature('discussion-forum')?.validatorStatus).toBe('implemented');
    expect(getFeature('education-qa')?.validatorStatus).toBe('not-implemented');
  });

  it('39. accepts ShareAction for author agentInteractionStatistic per ProfilePage guidance while still rejecting arbitrary agent actions', () => {
    const agentShare = entity({
      id: 'ic-agent-share',
      types: ['InteractionCounter'],
      properties: [urlProp('interactionType', 'https://schema.org/ShareAction'), numProp('userInteractionCount', '7')],
    });
    const agentBad = entity({
      id: 'ic-agent-bad',
      types: ['InteractionCounter'],
      properties: [urlProp('interactionType', 'https://schema.org/TradeAction'), numProp('userInteractionCount', '1')],
    });
    const auth = person('Katie', [
      nested('agentInteractionStatistic', 'ic-agent-share'),
      nested('agentInteractionStatistic', 'ic-agent-bad'),
    ]);
    const r = run([
      auth,
      agentShare,
      agentBad,
      forumPost([nested('author', 'auth1'), gProp('datePublished', '2026-03-01T10:00:00Z'), gProp('text', 'Op')]),
    ]);
    const invalid = has(r, 'google-discussion-forum-invalid-interaction-type');
    expect(invalid).toHaveLength(1); // only the arbitrary TradeAction is rejected; ShareAction is accepted
    expect(invalid[0]!.selector).toContain('agentInteractionStatistic');
    expect(r.status).toBe('passed'); // all remaining findings are advisory (info)
  });
});
