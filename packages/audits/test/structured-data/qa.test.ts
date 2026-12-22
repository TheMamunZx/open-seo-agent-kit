/**
 * Google Q&A (QAPage) structured data validator tests (Phase 5B.2.8).
 *
 * Offline tests using local fixtures and the pinned Schema.org registry.
 * No internet access required.
 */
import { describe, it, expect } from 'vitest';
import { extractStructuredData } from '@open-seo-agent-kit/crawler';
import type { CrawlResult, StructuredDataObservation, StructuredDataResult } from '@open-seo-agent-kit/crawler';
import { DEFAULT_REGISTRY } from '../../src/structured-data/vocabulary/registry.js';
import { qaValidator } from '../../src/structured-data/google/validators/qa.js';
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
  return qaValidator.validate({
    page: { finalUrl: result.pages[0]!.finalUrl, documentSignals: result.pages[0]!.documentSignals },
    observations,
    byId: new Map(observations.map((o) => [o.id, o])),
    registry: DEFAULT_REGISTRY,
    signal: new AbortController().signal,
  });
};

const answer = (
  text: string | null = 'You can reset it via Settings > Account.',
  extraProps: StructuredDataObservation['properties'] = [],
  o: Partial<StructuredDataObservation> = {}
) =>
  entity({
    id: 'ans1',
    types: ['Answer'],
    properties: [...(text !== null ? [gProp('text', text)] : []), ...extraProps],
    ...o,
  });

const question = (
  props: StructuredDataObservation['properties'] = [
    gProp('name', 'How do I reset my password?'),
    numProp('answerCount', '1'),
    nested('acceptedAnswer', 'ans1'),
  ],
  o: Partial<StructuredDataObservation> = {}
) => entity({ id: 'q1', types: ['Question'], properties: props, ...o });

const qaPage = (
  props: StructuredDataObservation['properties'] = [nested('mainEntity', 'q1')],
  o: Partial<StructuredDataObservation> = {}
) => entity({ id: 'qa1', types: ['QAPage'], properties: props, ...o });

const has = (r: ReturnType<typeof run>, rule: string) => byRule(r.findings, rule);

// ---------------------------------------------------------------------------
// QAPage & Question structure
// ---------------------------------------------------------------------------

describe('qa validator - QAPage and Question', () => {
  it('1. accepts a valid QAPage with one Question and valid answers', () => {
    const r = run([answer(), question(), qaPage()]);
    expect(r.status).toBe('passed');
    expect(r.label).toBe('Google documented technical checks passed');
    expect(has(r, 'google-qa-missing-main-entity')).toHaveLength(0);
    expect(has(r, 'google-qa-missing-question-name')).toHaveLength(0);
    expect(has(r, 'google-qa-missing-answer-count')).toHaveLength(0);
    expect(has(r, 'google-qa-missing-answer')).toHaveLength(0);
    expect(has(r, 'google-qa-missing-answer-text')).toHaveLength(0);
    // Page eligibility & acceptedAnswer verification remain notMeasured
    expect(has(r, 'google-qa-page-eligibility-not-measured')[0]!.measurementState.kind).toBe('notMeasured');
    expect(has(r, 'google-qa-accepted-answer-verification-not-measured')[0]!.measurementState.kind).toBe('notMeasured');
  });

  it('2. reports missing mainEntity', () => {
    const r = run([qaPage([])]);
    const f = has(r, 'google-qa-missing-main-entity');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('3. reports incorrect mainEntity type and non-nested mainEntity', () => {
    const wrong = entity({ id: 'q1', types: ['Product'], properties: [gProp('name', 'Widget')] });
    const r1 = run([wrong, qaPage()]);
    const f1 = has(r1, 'google-qa-main-entity-unexpected-type');
    expect(f1).toHaveLength(1);
    expect(f1[0]!.severity).toBe('low');
    // Does not fabricate Question missing-property errors on non-Question entity
    expect(has(r1, 'google-qa-missing-answer-count')).toHaveLength(0);
    expect(r1.status).toBe('issues');

    const r2 = run([qaPage([gProp('mainEntity', 'Plain text question')])]);
    const f2 = has(r2, 'google-qa-main-entity-not-question');
    expect(f2).toHaveLength(1);
    expect(f2[0]!.severity).toBe('low');
    expect(r2.status).toBe('issues');
  });

  it('4. reports unresolved mainEntity (including null nestedEntityId) as partial and notMeasured', () => {
    const r1 = run([qaPage([nested('mainEntity', 'missing-q')])]);
    const f1 = has(r1, 'google-qa-main-entity-nested-unresolvable');
    expect(f1).toHaveLength(1);
    expect(f1[0]!.measurementState.kind).toBe('notMeasured');
    expect(has(r1, 'google-qa-missing-question-name')).toHaveLength(0);
    expect(r1.status).toBe('partial');

    const r2 = run([qaPage([gProp('mainEntity', null, { valueKind: 'nested', nestedEntityId: null })])]);
    expect(has(r2, 'google-qa-main-entity-nested-unresolvable')).toHaveLength(1);
    expect(r2.status).toBe('partial');
  });

  it('5. reports multiple QAPage definitions within the same page scope', () => {
    const r = run([
      answer(),
      question(),
      qaPage(undefined, { id: 'qa1' }),
      qaPage(undefined, { id: 'qa2' }),
    ]);
    const f = has(r, 'google-qa-duplicate-qa-page');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('6. reports multiple Question entities under mainEntity or within the same QAPage scope', () => {
    const q2 = question(
      [gProp('name', 'Second question?'), numProp('answerCount', '1'), nested('acceptedAnswer', 'ans1')],
      { id: 'q2' }
    );
    const rMultiMain = run([
      answer(),
      question(),
      q2,
      qaPage([nested('mainEntity', 'q1'), nested('mainEntity', 'q2')]),
    ]);
    expect(has(rMultiMain, 'google-qa-multiple-main-entity-questions')).toHaveLength(1);
    expect(rMultiMain.status).toBe('issues');

    const rMultiScope = run([answer(), question(), q2, qaPage()]);
    expect(has(rMultiScope, 'google-qa-multiple-questions-in-qa-scope')).toHaveLength(1);
    expect(rMultiScope.status).toBe('issues');
  });

  it('7. validates Question.name (missing, empty, whitespace, valid)', () => {
    for (const nameProp of [null, gProp('name', ''), gProp('name', '   ')]) {
      const qProps = [
        ...(nameProp ? [nameProp] : []),
        numProp('answerCount', '1'),
        nested('acceptedAnswer', 'ans1'),
      ];
      const r = run([answer(), question(qProps), qaPage()]);
      const f = has(r, 'google-qa-missing-question-name');
      expect(f).toHaveLength(1);
      expect(f[0]!.severity).toBe('low');
      expect(r.status).toBe('issues');
    }
  });

  it('8. reports missing answerCount', () => {
    const r = run([
      answer(),
      question([gProp('name', 'How?'), nested('acceptedAnswer', 'ans1')]),
      qaPage(),
    ]);
    const f = has(r, 'google-qa-missing-answer-count');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('9. accepts 0 and positive answerCount; rejects negative, fractional, and malformed answerCount', () => {
    for (const bad of ['-1', '1.5', 'abc', 'Infinity', 'NaN', '1,000']) {
      const r = run([
        answer(),
        question([gProp('name', 'How?'), gProp('answerCount', bad), nested('acceptedAnswer', 'ans1')]),
        qaPage(),
      ]);
      const f = has(r, 'google-qa-invalid-answer-count');
      expect(f).toHaveLength(1);
      expect(f[0]!.severity).toBe('low');
      expect(r.status).toBe('issues');
    }
  });

  it('10. treats unanswered question with answerCount=0 as structurally valid with notMeasured eligibility', () => {
    const r = run([
      question([gProp('name', 'Unanswered question?'), numProp('answerCount', '0')]),
      qaPage(),
    ]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-qa-missing-answer')).toHaveLength(0);
    const f = has(r, 'google-qa-unanswered-question-not-eligible');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('info');
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
  });

  it('11. reports positive answerCount without acceptedAnswer or suggestedAnswer', () => {
    const r = run([
      question([gProp('name', 'Answered somewhere?'), numProp('answerCount', '3')]),
      qaPage(),
    ]);
    const f = has(r, 'google-qa-missing-answer');
    expect(f).toHaveLength(1);
    expect(f[0]!.severity).toBe('low');
    expect(r.status).toBe('issues');
  });

  it('12. accepts valid acceptedAnswer', () => {
    const r = run([
      answer(),
      question([gProp('name', 'Q?'), numProp('answerCount', '1'), nested('acceptedAnswer', 'ans1')]),
      qaPage(),
    ]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-qa-accepted-answer-verification-not-measured')).toHaveLength(1);
  });

  it('13. accepts valid suggestedAnswer without acceptedAnswer', () => {
    const r = run([
      answer(),
      question([gProp('name', 'Q?'), numProp('answerCount', '1'), nested('suggestedAnswer', 'ans1')]),
      qaPage(),
    ]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-qa-missing-answer')).toHaveLength(0);
    expect(has(r, 'google-qa-accepted-answer-verification-not-measured')).toHaveLength(0);
  });

  it('14. validates multiple answer entities (acceptedAnswer + multiple suggestedAnswer)', () => {
    const a1 = answer('Accepted answer text', [], { id: 'ans1' });
    const a2 = answer('First suggested answer', [], { id: 'ans2' });
    const a3 = answer('Second suggested answer', [], { id: 'ans3' });
    const r = run([
      a1,
      a2,
      a3,
      question([
        gProp('name', 'Q?'),
        numProp('answerCount', '3'),
        nested('acceptedAnswer', 'ans1'),
        nested('suggestedAnswer', 'ans2'),
        nested('suggestedAnswer', 'ans3'),
      ]),
      qaPage(),
    ]);
    expect(r.status).toBe('passed');
  });
});

// ---------------------------------------------------------------------------
// Answer, Comment, Counts, Dates, Digital Source
// ---------------------------------------------------------------------------

describe('qa validator - Answer, Comment, counts, dates & digitalSourceType', () => {
  it('15. reports missing and empty Answer.text', () => {
    for (const txt of [null, '', '   ']) {
      const r = run([answer(txt), question(), qaPage()]);
      const f = has(r, 'google-qa-missing-answer-text');
      expect(f).toHaveLength(1);
      expect(f[0]!.severity).toBe('low');
      expect(r.status).toBe('issues');
    }
  });

  it('16. reports missing and empty Comment.text', () => {
    for (const txt of [null, '', '  \t ']) {
      const c = entity({
        id: 'c1',
        types: ['Comment'],
        properties: txt !== null ? [gProp('text', txt)] : [],
      });
      const r = run([c, answer('Answer text', [nested('comment', 'c1')]), question(), qaPage()]);
      const f = has(r, 'google-qa-missing-comment-text');
      expect(f).toHaveLength(1);
      expect(f[0]!.severity).toBe('low');
      expect(r.status).toBe('issues');
    }
  });

  it('17. validates nested and threaded comments', () => {
    const reply = entity({
      id: 'c2',
      types: ['Comment'],
      properties: [gProp('text', 'Nested reply text')],
    });
    const topComment = entity({
      id: 'c1',
      types: ['Comment'],
      properties: [gProp('text', 'Top comment text'), nested('comment', 'c2')],
    });
    const r = run([
      reply,
      topComment,
      answer('Answer text', [nested('comment', 'c1')]),
      question([
        gProp('name', 'Q?'),
        numProp('answerCount', '1'),
        nested('acceptedAnswer', 'ans1'),
        nested('comment', 'c1'),
      ]),
      qaPage(),
    ]);
    expect(has(r, 'google-qa-missing-comment-text')).toHaveLength(0);
    expect(r.status).toBe('passed');

    const badNested = entity({ id: 'c2', types: ['Comment'], properties: [gProp('text', '')] });
    const rBad = run([
      badNested,
      topComment,
      answer('Answer text', [nested('comment', 'c1')]),
      question(),
      qaPage(),
    ]);
    expect(has(rBad, 'google-qa-missing-comment-text')).toHaveLength(1);
    expect(rBad.status).toBe('issues');
  });

  it('18. reports invalid nested entity types for Answer, Comment, image, and video', () => {
    const wrongAns = entity({ id: 'ans1', types: ['Thing'], properties: [gProp('name', 'Not answer')] });
    const rAns = run([wrongAns, question(), qaPage()]);
    expect(has(rAns, 'google-qa-answer-unexpected-type')).toHaveLength(1);
    expect(rAns.status).toBe('issues');

    const wrongComment = entity({ id: 'c1', types: ['Product'], properties: [gProp('name', 'P')] });
    const wrongImg = entity({ id: 'img1', types: ['Person'], properties: [gProp('name', 'Bob')] });
    const wrongVid = entity({ id: 'vid1', types: ['Article'], properties: [gProp('headline', 'H')] });
    const rMedia = run([
      wrongComment,
      wrongImg,
      wrongVid,
      answer('A', [nested('comment', 'c1'), nested('image', 'img1'), nested('video', 'vid1')]),
      question(),
      qaPage(),
    ]);
    expect(has(rMedia, 'google-qa-comment-unexpected-type')).toHaveLength(1);
    expect(has(rMedia, 'google-qa-invalid-image-type')).toHaveLength(1);
    expect(has(rMedia, 'google-qa-invalid-video-type')).toHaveLength(1);
  });

  it('19. reports unresolved nested Answer and Comment references as partial and notMeasured', () => {
    const rAns = run([
      question([gProp('name', 'Q?'), numProp('answerCount', '1'), nested('acceptedAnswer', 'missing-ans')]),
      qaPage(),
    ]);
    expect(has(rAns, 'google-qa-answer-nested-unresolvable')).toHaveLength(1);
    expect(rAns.status).toBe('partial');

    const rCom = run([
      answer('Answer', [nested('comment', 'missing-c')]),
      question(),
      qaPage(),
    ]);
    expect(has(rCom, 'google-qa-comment-nested-unresolvable')).toHaveLength(1);
    expect(rCom.status).toBe('partial');
  });

  it('20. validates Person/Organization author references, missing names, invalid types, and string authors', () => {
    const goodAuthor = entity({ id: 'auth1', types: ['Person'], properties: [gProp('name', 'Jane Doe')] });
    const rGood = run([goodAuthor, answer('A', [nested('author', 'auth1')]), question(), qaPage()]);
    expect(has(rGood, 'google-qa-invalid-author-type')).toHaveLength(0);
    expect(has(rGood, 'google-qa-missing-author-name')).toHaveLength(0);

    const badAuthor = entity({ id: 'auth1', types: ['Product'], properties: [] });
    const rBad = run([badAuthor, answer('A', [nested('author', 'auth1')]), question(), qaPage()]);
    expect(has(rBad, 'google-qa-invalid-author-type')).toHaveLength(1);
    expect(has(rBad, 'google-qa-missing-author-name')).toHaveLength(1);

    const rText = run([answer('A', [gProp('author', 'Jane')]), question(), qaPage()]);
    const fText = has(rText, 'google-qa-author-not-measured');
    expect(fText).toHaveLength(1);
    expect(fText[0]!.measurementState.kind).toBe('notMeasured');
  });

  it('21. validates author.url syntax without external fetching', () => {
    const goodAuth = entity({
      id: 'auth1',
      types: ['Person'],
      properties: [gProp('name', 'Jane'), urlProp('url', 'https://example.com/users/jane')],
    });
    const rGood = run([goodAuth, answer('A', [nested('author', 'auth1')]), question(), qaPage()]);
    expect(has(rGood, 'google-qa-invalid-author-url')).toHaveLength(0);

    const badAuth = entity({
      id: 'auth1',
      types: ['Person'],
      properties: [gProp('name', 'Jane'), gProp('url', 'not-a-url')],
    });
    const rBad = run([badAuth, answer('A', [nested('author', 'auth1')]), question(), qaPage()]);
    expect(has(rBad, 'google-qa-invalid-author-url')).toHaveLength(1);
  });

  it('22. validates valid and invalid datePublished and dateModified', () => {
    const rGood = run([
      answer('A', [gProp('datePublished', '2026-02-01'), gProp('dateModified', '2026-02-02T10:15:30Z')]),
      question(),
      qaPage(),
    ]);
    expect(has(rGood, 'google-qa-invalid-date')).toHaveLength(0);

    const rBad = run([
      answer('A', [gProp('datePublished', '2026-02-30'), gProp('dateModified', 'yesterday')]),
      question(),
      qaPage(),
    ]);
    expect(has(rBad, 'google-qa-invalid-date')).toHaveLength(2);
  });

  it('23. accepts timezone-qualified and timezone-unspecified ISO 8601 DateTime values without assuming UTC', () => {
    const r = run([
      answer('A', [
        gProp('datePublished', '2026-05-10T14:30:00'),
        gProp('dateModified', '2026-05-10T16:30:00+02:00'),
      ]),
      question([
        gProp('name', 'Q?'),
        numProp('answerCount', '1'),
        nested('acceptedAnswer', 'ans1'),
        gProp('datePublished', '2026-05-10T09:00'),
      ]),
      qaPage(),
    ]);
    expect(has(r, 'google-qa-invalid-date')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('24. rejects invalid commentCount and upvoteCount values', () => {
    const r = run([
      answer('A', [gProp('upvoteCount', '-5'), gProp('commentCount', '2.5')]),
      question([
        gProp('name', 'Q?'),
        numProp('answerCount', '1'),
        nested('acceptedAnswer', 'ans1'),
        gProp('upvoteCount', 'many'),
      ]),
      qaPage(),
    ]);
    expect(has(r, 'google-qa-invalid-upvote-count')).toHaveLength(2);
    expect(has(r, 'google-qa-invalid-comment-count')).toHaveLength(1);
  });

  it('25. allows pagination where answerCount exceeds marked-up Answer entities', () => {
    const r = run([
      answer(),
      question([gProp('name', 'Q?'), numProp('answerCount', '25'), nested('acceptedAnswer', 'ans1')]),
      qaPage(),
    ]);
    expect(r.status).toBe('passed');
    expect(has(r, 'google-qa-answer-count-below-marked-up-answers')).toHaveLength(0);
    const f = has(r, 'google-qa-count-semantics-not-measured');
    expect(f).toHaveLength(1);
    expect(f[0]!.measurementState.kind).toBe('notMeasured');
  });

  it('26. validates answerCount/commentCount relationship when measurable and flags clear inconsistencies', () => {
    const c1 = entity({ id: 'c1', types: ['Comment'], properties: [gProp('text', 'C1')] });
    const c2 = entity({ id: 'c2', types: ['Comment'], properties: [gProp('text', 'C2')] });

    // Exact match: 1 answer + 1 comment, answerCount=1, commentCount=1 -> clean
    const rExact = run([
      c1,
      answer(),
      question([
        gProp('name', 'Q?'),
        numProp('answerCount', '1'),
        numProp('commentCount', '1'),
        nested('acceptedAnswer', 'ans1'),
        nested('comment', 'c1'),
      ]),
      qaPage(),
    ]);
    expect(has(rExact, 'google-qa-comment-count-below-marked-up-comments')).toHaveLength(0);
    expect(has(rExact, 'google-qa-answer-plus-comment-count-inconsistent')).toHaveLength(0);
    expect(has(rExact, 'google-qa-count-semantics-not-measured')).toHaveLength(0);

    // Marked-up comments exceed commentCount -> measured mismatch
    const rMismatch = run([
      c1,
      c2,
      answer(),
      question([
        gProp('name', 'Q?'),
        numProp('answerCount', '1'),
        numProp('commentCount', '1'),
        nested('acceptedAnswer', 'ans1'),
        nested('comment', 'c1'),
        nested('comment', 'c2'),
      ]),
      qaPage(),
    ]);
    expect(has(rMismatch, 'google-qa-comment-count-below-marked-up-comments')).toHaveLength(1);
  });

  it('27. keeps unverifiable paginated count semantics as notMeasured', () => {
    const c1 = entity({ id: 'c1', types: ['Comment'], properties: [gProp('text', 'C1')] });
    const r = run([
      c1,
      answer(),
      question([
        gProp('name', 'Q?'),
        numProp('answerCount', '10'),
        numProp('commentCount', '5'),
        nested('acceptedAnswer', 'ans1'),
        nested('comment', 'c1'),
      ]),
      qaPage(),
    ]);
    expect(has(r, 'google-qa-comment-count-below-marked-up-comments')).toHaveLength(0);
    expect(has(r, 'google-qa-answer-plus-comment-count-inconsistent')).toHaveLength(0);
    expect(has(r, 'google-qa-count-semantics-not-measured').every((f) => f.measurementState.kind === 'notMeasured')).toBe(true);
    expect(r.status).toBe('passed');
  });

  it('28. supports documented digitalSourceType values and flags unsupported ones', () => {
    const rGood = run([
      answer('AI answer', [urlProp('digitalSourceType', 'https://schema.org/TrainedAlgorithmicMediaDigitalSource')]),
      question([
        gProp('name', 'Q?'),
        numProp('answerCount', '1'),
        nested('acceptedAnswer', 'ans1'),
        gProp('digitalSourceType', 'AlgorithmicMediaDigitalSource'),
      ]),
      qaPage(),
    ]);
    expect(has(rGood, 'google-qa-invalid-digital-source-type')).toHaveLength(0);

    const rBad = run([
      answer('Answer', [gProp('digitalSourceType', 'CustomAISource')]),
      question(),
      qaPage(),
    ]);
    expect(has(rBad, 'google-qa-invalid-digital-source-type')).toHaveLength(1);
  });

  it('29. handles cyclic comment references safely without infinite recursion or duplicate findings', () => {
    const c1 = entity({
      id: 'c1',
      types: ['Comment'],
      properties: [gProp('text', ''), nested('comment', 'c2')],
    });
    const c2 = entity({
      id: 'c2',
      types: ['Comment'],
      properties: [gProp('text', 'Reply'), nested('comment', 'c1')],
    });
    const r = run([
      c1,
      c2,
      answer('A', [nested('comment', 'c1')]),
      question(),
      qaPage(),
    ]);
    expect(has(r, 'google-qa-missing-comment-text')).toHaveLength(1);
    const ids = r.findings.map((f) => f.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('30. enforces cross-graph and cross-format isolation', () => {
    const qOtherScope = question(undefined, { id: 'q1', graphScope: 'block1:default' });
    const rScope = run([answer(), qOtherScope, qaPage()]);
    expect(has(rScope, 'google-qa-main-entity-nested-unresolvable')).toHaveLength(1);
    expect(rScope.status).toBe('partial');

    const ansOtherFormat = answer('Microdata answer', [], {
      id: 'ans1',
      format: 'microdata',
      graphScope: 'document',
    });
    const rFmt = run([ansOtherFormat, question(), qaPage()]);
    expect(has(rFmt, 'google-qa-answer-nested-unresolvable')).toHaveLength(1);
    expect(rFmt.status).toBe('partial');
  });

  it('31. supports JSON-LD, Microdata, and RDFa through the shared engine and extractor', () => {
    const jsonLdHtml = `
      <script type="application/ld+json">
        {
          "@context": "https://schema.org",
          "@type": "QAPage",
          "mainEntity": {
            "@type": "Question",
            "name": "How many ounces in a pound?",
            "text": "I need to convert ounces to pounds.",
            "answerCount": 1,
            "acceptedAnswer": {
              "@type": "Answer",
              "text": "There are 16 ounces in a pound.",
              "upvoteCount": 5
            }
          }
        }
      </script>
    `;
    const extracted = extractStructuredData(jsonLdHtml, 'https://example.com/qa');
    const engine = buildGoogleFeatureEngine(new AbortController().signal);
    const res = engine.validatePage({
      page: { finalUrl: 'https://example.com/qa' },
      observations: extracted.observations,
      byId: new Map(extracted.observations.map((o) => [o.id, o])),
      registry: DEFAULT_REGISTRY,
      signal: new AbortController().signal,
    });
    const qaRes = res.find((x) => x.featureId === 'qa');
    expect(qaRes).toBeDefined();
    expect(qaRes!.status).toBe('passed');

    for (const [format, scope, qaType, qType, aType] of [
      ['microdata', 'document', 'https://schema.org/QAPage', 'https://schema.org/Question', 'https://schema.org/Answer'],
      ['rdfa', 'document', 'https://schema.org/QAPage', 'https://schema.org/Question', 'https://schema.org/Answer'],
    ] as const) {
      const a = answer('A', [], { format, graphScope: scope, types: [aType] });
      const q = question([gProp('name', 'Q?'), numProp('answerCount', '1'), nested('acceptedAnswer', 'ans1')], {
        format,
        graphScope: scope,
        types: [qType],
      });
      const qp = qaPage([nested('mainEntity', 'q1')], { format, graphScope: scope, types: [qaType] });
      const result = crawl([p([a, q, qp])]);
      const findings = googleFeatureRule(ctx(result));
      expect(findings.some((f) => f.rule.startsWith('google-qa-'))).toBe(true);
      expect(findings.some((f) => f.rule === 'google-qa-missing-main-entity')).toBe(false);
    }
  });

  it('32. validates multiple independent QAPage observations in separate scopes without false duplicates', () => {
    const a1 = answer('Ans 1', [], { id: 'a1', graphScope: 'block0:default' });
    const q1 = question([gProp('name', 'Q1'), numProp('answerCount', '1'), nested('acceptedAnswer', 'a1')], {
      id: 'q1',
      graphScope: 'block0:default',
    });
    const p1 = qaPage([nested('mainEntity', 'q1')], { id: 'qa1', graphScope: 'block0:default' });

    const a2 = answer('Ans 2', [], { id: 'a2', graphScope: 'block1:default' });
    const q2 = question([gProp('name', 'Q2'), numProp('answerCount', '1'), nested('acceptedAnswer', 'a2')], {
      id: 'q2',
      graphScope: 'block1:default',
    });
    const p2 = qaPage([nested('mainEntity', 'q2')], { id: 'qa2', graphScope: 'block1:default' });

    const r = run([a1, q1, p1, a2, q2, p2]);
    expect(has(r, 'google-qa-duplicate-qa-page')).toHaveLength(0);
    expect(has(r, 'google-qa-multiple-questions-in-qa-scope')).toHaveLength(0);
    expect(r.status).toBe('passed');
  });

  it('33. does not match DiscussionForumPosting, SocialMediaPosting, FAQPage, or standalone Question/Answer/Comment', () => {
    const obs = [
      entity({ id: 'df1', types: ['DiscussionForumPosting'], properties: [gProp('headline', 'Forum thread')] }),
      entity({ id: 'sm1', types: ['SocialMediaPosting'], properties: [gProp('text', 'Post')] }),
      entity({ id: 'faq1', types: ['FAQPage'], properties: [] }),
      entity({ id: 'q1', types: ['Question'], properties: [gProp('name', 'Standalone Q')] }),
      entity({ id: 'a1', types: ['Answer'], properties: [gProp('text', 'Standalone A')] }),
      entity({ id: 'c1', types: ['Comment'], properties: [gProp('text', 'Standalone C')] }),
    ];
    const result = crawl([p(obs)]);
    const findings = googleFeatureRule(ctx(result));
    expect(findings.filter((f) => f.rule.startsWith('google-qa-'))).toHaveLength(0);
    expect(getFeature('discussion-forum')?.validatorStatus).toBe('implemented');
  });

  it('34. keeps Education Q&A unimplemented and outside this validator', () => {
    expect(getFeature('education-qa')?.validatorStatus).toBe('not-implemented');
    expect(getFeature('qa')?.validatorStatus).toBe('implemented');
  });

  it('35. ensures omitted recommended properties never independently fail validation', () => {
    const r = run([
      answer('Minimal answer'),
      question([gProp('name', 'Minimal question?'), numProp('answerCount', '1'), nested('suggestedAnswer', 'ans1')]),
      qaPage(),
    ]);
    expect(r.status).toBe('passed');
    const recs = has(r, 'google-qa-recommended-property-missing');
    expect(recs.length).toBeGreaterThan(0);
    expect(recs.every((f) => f.severity === 'info' && f.measurementState.kind === 'notMeasured')).toBe(true);
  });

  it('36. validates image and video on Question and Comment (valid, invalid types/URLs, and unresolvable references)', () => {
    const goodImg = entity({ id: 'img1', types: ['ImageObject'], properties: [urlProp('url', 'https://example.com/q.png')] });
    const goodVid = entity({ id: 'vid1', types: ['VideoObject'], properties: [gProp('name', 'Demo')] });
    const cGood = entity({
      id: 'c1',
      types: ['Comment'],
      properties: [gProp('text', 'With media'), urlProp('image', 'https://example.com/c.png'), nested('video', 'vid1')],
    });
    const rGood = run([
      goodImg,
      goodVid,
      cGood,
      answer('A', [nested('comment', 'c1')]),
      question([
        gProp('name', 'Q?'),
        numProp('answerCount', '1'),
        nested('acceptedAnswer', 'ans1'),
        nested('image', 'img1'),
        urlProp('video', 'https://example.com/q.mp4'),
      ]),
      qaPage(),
    ]);
    expect(has(rGood, 'google-qa-invalid-image-type')).toHaveLength(0);
    expect(has(rGood, 'google-qa-invalid-video-type')).toHaveLength(0);
    expect(has(rGood, 'google-qa-invalid-image-url')).toHaveLength(0);
    expect(has(rGood, 'google-qa-invalid-video-url')).toHaveLength(0);
    expect(rGood.status).toBe('passed');

    const badImg = entity({ id: 'img-bad', types: ['Person'], properties: [gProp('name', 'Not image')] });
    const cBad = entity({
      id: 'c-bad',
      types: ['Comment'],
      properties: [gProp('text', 'Bad media'), nested('image', 'missing-img'), gProp('video', 'not-a-url')],
    });
    const rBad = run([
      badImg,
      cBad,
      answer('A', [nested('comment', 'c-bad')]),
      question([
        gProp('name', 'Q?'),
        numProp('answerCount', '1'),
        nested('acceptedAnswer', 'ans1'),
        nested('image', 'img-bad'),
        gProp('video', 'bad-video-url'),
      ]),
      qaPage(),
    ]);
    expect(has(rBad, 'google-qa-invalid-image-type')).toHaveLength(1);
    expect(has(rBad, 'google-qa-invalid-video-url')).toHaveLength(2);
    expect(has(rBad, 'google-qa-image-nested-unresolvable')).toHaveLength(1);
    expect(rBad.status).toBe('partial');
  });

  it('37. detects duplicate QAPage definitions across structured-data formats on the same page without cross-format entity leakage', () => {
    const mdA = answer('Microdata answer', [], { id: 'md-a1', format: 'microdata', graphScope: 'document' });
    const mdQ = question(
      [gProp('name', 'Microdata Q?'), numProp('answerCount', '1'), nested('acceptedAnswer', 'md-a1')],
      { id: 'md-q1', format: 'microdata', graphScope: 'document' }
    );
    const mdPage = qaPage([nested('mainEntity', 'md-q1')], {
      id: 'md-qa1',
      format: 'microdata',
      graphScope: 'document',
    });

    const r = run([answer(), question(), qaPage(), mdA, mdQ, mdPage]);
    const crossFmt = has(r, 'google-qa-cross-format-duplicate-qa-page');
    expect(crossFmt).toHaveLength(1);
    expect(crossFmt[0]!.severity).toBe('low');
    expect(crossFmt[0]!.measurementState.kind).toBe('measured');
    expect(r.status).toBe('issues');
  });

  it('38. keeps Question, Answer, and Comment commentCount ownership isolated and preserves errors on repeated Comment references', () => {
    const sharedBadComment = entity({ id: 'c1', types: ['Comment'], properties: [gProp('text', '')] });
    const r = run([
      sharedBadComment,
      answer('Answer', [numProp('commentCount', '1'), nested('comment', 'c1')]),
      question([
        gProp('name', 'Q?'),
        numProp('answerCount', '1'),
        numProp('commentCount', '1'),
        nested('acceptedAnswer', 'ans1'),
        nested('comment', 'c1'),
      ]),
      qaPage(),
    ]);
    expect(has(r, 'google-qa-missing-comment-text')).toHaveLength(1);
    expect(has(r, 'google-qa-comment-count-below-marked-up-comments')).toHaveLength(0);
    expect(has(r, 'google-qa-answer-plus-comment-count-inconsistent')).toHaveLength(0);
    expect(r.status).toBe('issues');
  });
});
