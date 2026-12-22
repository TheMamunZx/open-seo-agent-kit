/**
 * Google Discussion Forum structured data validator (Phase 5B.2.9).
 *
 * Documentation:
 * https://developers.google.com/search/docs/appearance/structured-data/discussion-forum
 *
 * Supports:
 *   - DiscussionForumPosting (and active subtypes)
 *   - SocialMediaPosting (excluding BlogPosting and its subtypes)
 *   - Nested/threaded Comment entities (cycle-safe, source-order traversal)
 *   - InteractionCounter properties (post/comment interactionStatistic and author interaction statistics)
 *   - sharedContent (WebPage, ImageObject, VideoObject, DiscussionForumPosting, Comment)
 *
 * Out of scope:
 *   - QAPage (`qa`), Education Q&A (`education-qa`), Carousel (`carousel`)
 *   - Standalone Comment or InteractionCounter observations without an owning post
 *   - Article / BlogPosting entities even when they include comments
 *
 * Everything here is derived from bounded structured-data observations. No
 * external URLs, profiles, images, or videos are fetched; technical validation
 * never implies UGC authenticity, visible-page parity, or Google appearance.
 */

import type { CrawlPageResult, StructuredDataObservation } from '@open-seo-agent-kit/crawler';
import type { Finding } from '@open-seo-agent-kit/core';
import {
  computeStatus,
  getEntityTypeNames,
  getFirstProperty,
  getPropertyValues,
  makeGoogleFeatureFinding,
} from './shared.js';
import { parseIsoDate } from './event.js';
import type { FeatureValidator } from './shared.js';
import type { FeatureValidationContext, GoogleFeatureResult } from '../feature-types.js';
import type { VocabularyRegistry } from '../../vocabulary/registry.js';

const FEATURE_ID = 'discussion-forum';

const APPLICABLE_TYPES = ['DiscussionForumPosting', 'SocialMediaPosting'];

const POST_COMMENT_INTERACTION_TYPES = new Set([
  'LikeAction',
  'DislikeAction',
  'ViewAction',
  'CommentAction',
  'ReplyAction',
  'ShareAction',
]);

const AUTHOR_INTERACTION_TYPES = new Set(['FollowAction', 'LikeAction', 'BefriendAction']);
const AUTHOR_AGENT_INTERACTION_TYPES = new Set(['WriteAction', 'FollowAction', 'LikeAction', 'ShareAction']);

const DIGITAL_SOURCE_TYPES = new Set([
  'TrainedAlgorithmicMediaDigitalSource',
  'AlgorithmicMediaDigitalSource',
]);

const SHARED_CONTENT_TYPES = [
  'WebPage',
  'ImageObject',
  'VideoObject',
  'DiscussionForumPosting',
  'Comment',
] as const;

const FORUM_POST_RECOMMENDED = ['headline', 'url', 'comment', 'commentCount', 'interactionStatistic'] as const;
const SOCIAL_POST_RECOMMENDED = ['url', 'comment', 'commentCount', 'interactionStatistic'] as const;
const COMMENT_RECOMMENDED = ['url', 'interactionStatistic'] as const;

type InteractionContextKind = 'post-or-comment' | 'author-incoming' | 'author-agent';

function firstType(obs: StructuredDataObservation): string | null {
  const names = getEntityTypeNames(obs);
  return names.length ? names[0] ?? null : null;
}

/** Read a bounded property as trimmed text, or null when absent/empty. */
function textOf(obs: StructuredDataObservation, name: string): string | null {
  const p = getFirstProperty(obs, name);
  if (!p || p.boundedValue === null) return null;
  const v = String(p.boundedValue).trim();
  return v === '' ? null : v;
}

/** True if typeName equals target or is reliably established as its active subtype in registry. */
function isTypeOrEstablishedSubtype(
  typeName: string,
  target: string,
  registry: VocabularyRegistry
): boolean {
  if (typeName === target) return true;
  if (registry.lookupType(typeName).status !== 'active') return false;
  return registry.isSubtypeOf(typeName, target) === true;
}

/**
 * True when an observation is a DiscussionForumPosting (or established subtype)
 * or a SocialMediaPosting excluding BlogPosting/its subtypes.
 */
function isDiscussionPostEntity(obs: StructuredDataObservation, registry: VocabularyRegistry): boolean {
  const types = getEntityTypeNames(obs);
  const isForum = types.some((t) => isTypeOrEstablishedSubtype(t, 'DiscussionForumPosting', registry));
  if (isForum) return true;

  const isBlog = types.some((t) => isTypeOrEstablishedSubtype(t, 'BlogPosting', registry));
  if (isBlog) return false;

  return types.includes('SocialMediaPosting');
}

/** Resolve a nested entity by ID strictly within the owner's format and graph scope. */
function resolveInScope(
  owner: StructuredDataObservation,
  nestedEntityId: string | null,
  ctx: FeatureValidationContext
): StructuredDataObservation | undefined {
  if (!nestedEntityId) return undefined;
  const target = ctx.byId.get(nestedEntityId);
  if (!target) return undefined;
  if (target.format !== owner.format || target.graphScope !== owner.graphScope) {
    return undefined;
  }
  return target;
}

/** Parse a non-negative safe integer from trimmed decimal digits. */
function parseNonNegativeInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/** True for a valid absolute HTTP(S) URL (never fetched). */
function isValidHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Normalize an HTTP(S) URL for same-page comparison (stripping fragment). */
function normalizeComparableUrl(value: string): string | null {
  try {
    const u = new URL(value);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}

/** Heuristic on exposed page URL alone for paginated forum/category URLs. */
function isPaginatedUrl(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    for (const key of ['page', 'p', 'pg', 'paged', 'offset', 'start']) {
      const val = u.searchParams.get(key);
      if (val !== null && /^\d+$/.test(val.trim())) return true;
    }
    return /\/page\/\d+\/?$/i.test(u.pathname) || /\/p\d+\/?$/i.test(u.pathname);
  } catch {
    return false;
  }
}

/** Normalize a Schema.org term value (full URL or schema: prefix) preserving case. */
function localTerm(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/schema\.org\//i, '')
    .replace(/^schema:/i, '');
}

/** Validate required or optional ISO 8601 DateTime (time component required; UTC never assumed). */
function validateDateTimeField(
  obs: StructuredDataObservation,
  field: 'datePublished' | 'dateModified',
  required: boolean,
  ctx: FeatureValidationContext,
  prefix: string
): Finding[] {
  const findings: Finding[] = [];
  const prop = getFirstProperty(obs, field);

  if (!prop || prop.boundedValue === null || String(prop.boundedValue).trim() === '') {
    if (required) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-date-published',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: `${prefix}.${field}`,
            observedValue: prop?.boundedValue ?? null,
            expected: 'ISO 8601 DateTime (YYYY-MM-DDThh:mm[:ss][Z|±hh:mm])',
            severity: 'low',
            recommendation: `Provide a valid ISO 8601 DateTime with time component for ${field}.`,
            measurementState: {
              kind: 'measured',
              evidence: { content: `${prefix}.${field} not observed or empty`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
    return findings;
  }

  const raw = String(prop.boundedValue).trim();
  const parsed = parseIsoDate(raw);
  const sev = required ? 'low' : 'info';

  if (!parsed.valid) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: field === 'datePublished' ? 'invalid-date-published' : 'invalid-date-modified',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: `${prefix}.${field}`,
          observedValue: prop.boundedValue,
          expected: 'ISO 8601 DateTime (YYYY-MM-DDThh:mm[:ss][Z|±hh:mm])',
          severity: sev,
          recommendation: `Provide a valid ISO 8601 DateTime for ${field} (${parsed.reason ?? 'invalid syntax'}).`,
          measurementState: {
            kind: 'measured',
            evidence: { content: `${field}=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  } else if (!parsed.hasTime) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: field === 'datePublished' ? 'date-published-missing-time' : 'date-modified-missing-time',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: `${prefix}.${field}`,
          observedValue: prop.boundedValue,
          expected: 'ISO 8601 DateTime including time component (not date-only)',
          severity: sev,
          recommendation: `Include a time component on ${field} (Google documents DateTime, not date-only).`,
          measurementState: {
            kind: 'measured',
            evidence: { content: `${field}=${raw} (date-only)`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  return findings;
}

/** Validate optional digitalSourceType against Google's documented values. */
function validateDigitalSourceType(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext,
  prefix: string
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;

  for (const prop of getPropertyValues(obs, 'digitalSourceType')) {
    if (prop.valueKind === 'nested') {
      const target = resolveInScope(obs, prop.nestedEntityId, ctx);
      if (!target) {
        partial = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'digital-source-type-nested-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: `${prefix}.digitalSourceType`,
              observedValue: null,
              expected: 'TrainedAlgorithmicMediaDigitalSource or AlgorithmicMediaDigitalSource',
              severity: 'info',
              recommendation:
                'The digitalSourceType nested-entity relationship could not be resolved from the bounded extraction.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'digitalSourceType nested-entity relationship is not resolvable from the current extraction.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
        continue;
      }

      const candidates = [
        ...(target.itemId ? [localTerm(target.itemId)] : []),
        ...getEntityTypeNames(target),
      ];
      if (!candidates.some((c) => DIGITAL_SOURCE_TYPES.has(c))) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'invalid-digital-source-type',
              pageUrl: ctx.page.finalUrl,
              format: target.format,
              entityType: firstType(target),
              entityId: target.id,
              graphScope: target.graphScope,
              propertyPath: `${prefix}.digitalSourceType`,
              observedValue: candidates.join(', ') || 'none',
              expected: [...DIGITAL_SOURCE_TYPES].join(' or '),
              severity: 'info',
              recommendation:
                'Use TrainedAlgorithmicMediaDigitalSource or AlgorithmicMediaDigitalSource for digitalSourceType.',
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: `digitalSourceType=${candidates.join(', ') || 'none'}`,
                  sourceUrl: ctx.page.finalUrl,
                  retrievedAt: new Date(),
                },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
      continue;
    }

    const raw = prop.boundedValue !== null ? String(prop.boundedValue).trim() : '';
    const normalized = localTerm(raw);
    if (raw === '' || !DIGITAL_SOURCE_TYPES.has(normalized)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-digital-source-type',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: `${prefix}.digitalSourceType`,
            observedValue: prop.boundedValue,
            expected: [...DIGITAL_SOURCE_TYPES].join(' or '),
            severity: 'info',
            recommendation:
              'Use TrainedAlgorithmicMediaDigitalSource or AlgorithmicMediaDigitalSource for digitalSourceType.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `digitalSourceType=${raw || 'empty'}`,
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  return { findings, partial };
}

/** Validate InteractionCounter statistics for post/comment or author properties. */
function validateInteractionStatistics(
  owner: StructuredDataObservation,
  propName: 'interactionStatistic' | 'agentInteractionStatistic',
  kind: InteractionContextKind,
  ctx: FeatureValidationContext,
  prefix: string,
  statsState: { observedValidCounter: boolean }
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;

  const allowedTypes =
    kind === 'post-or-comment'
      ? POST_COMMENT_INTERACTION_TYPES
      : kind === 'author-incoming'
        ? AUTHOR_INTERACTION_TYPES
        : AUTHOR_AGENT_INTERACTION_TYPES;
  const propPath = `${prefix}.${propName}`;

  for (const prop of getPropertyValues(owner, propName)) {
    if (prop.valueKind !== 'nested') {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'interaction-statistic-not-entity',
            pageUrl: ctx.page.finalUrl,
            format: owner.format,
            entityType: firstType(owner),
            entityId: owner.id,
            graphScope: owner.graphScope,
            propertyPath: propPath,
            observedValue: prop.boundedValue,
            expected: 'InteractionCounter entity',
            severity: 'info',
            recommendation: `Represent ${propName} as a nested InteractionCounter entity.`,
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `${propName}=${prop.boundedValue ?? 'none'}`,
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    const ic = resolveInScope(owner, prop.nestedEntityId, ctx);
    if (!ic) {
      partial = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'interaction-statistic-nested-unresolvable',
            pageUrl: ctx.page.finalUrl,
            format: owner.format,
            entityType: firstType(owner),
            entityId: owner.id,
            graphScope: owner.graphScope,
            propertyPath: propPath,
            observedValue: null,
            expected: 'resolvable InteractionCounter entity',
            severity: 'info',
            recommendation:
              `The ${propName} nested-entity relationship could not be resolved from the bounded extraction.`,
            measurementState: {
              kind: 'notMeasured',
              reason: `${propName} nested-entity relationship is not resolvable from the current extraction.`,
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    const icTypes = getEntityTypeNames(ic);
    if (!icTypes.some((t) => isTypeOrEstablishedSubtype(t, 'InteractionCounter', ctx.registry))) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'interaction-statistic-unexpected-type',
            pageUrl: ctx.page.finalUrl,
            format: ic.format,
            entityType: firstType(ic),
            entityId: ic.id,
            graphScope: ic.graphScope,
            propertyPath: propPath,
            observedValue: icTypes.join(', ') || 'none',
            expected: 'InteractionCounter',
            severity: 'info',
            recommendation: `Use an InteractionCounter entity for ${propName}.`,
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `${propName} types=${icTypes.join(', ') || 'none'}`,
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    // Validate userInteractionCount (non-negative integer)
    const countProp = getFirstProperty(ic, 'userInteractionCount');
    let countValid = false;
    if (!countProp || countProp.boundedValue === null || String(countProp.boundedValue).trim() === '') {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-user-interaction-count',
            pageUrl: ctx.page.finalUrl,
            format: ic.format,
            entityType: firstType(ic),
            entityId: ic.id,
            graphScope: ic.graphScope,
            propertyPath: `${propPath}.userInteractionCount`,
            observedValue: countProp?.boundedValue ?? null,
            expected: 'non-negative integer',
            severity: 'info',
            recommendation: 'Provide userInteractionCount as a non-negative integer on InteractionCounter.',
            measurementState: {
              kind: 'measured',
              evidence: { content: 'userInteractionCount not observed or empty', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    } else {
      const rawCount = String(countProp.boundedValue).trim();
      if (parseNonNegativeInt(rawCount) === null) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'invalid-user-interaction-count',
              pageUrl: ctx.page.finalUrl,
              format: ic.format,
              entityType: firstType(ic),
              entityId: ic.id,
              graphScope: ic.graphScope,
              propertyPath: `${propPath}.userInteractionCount`,
              observedValue: countProp.boundedValue,
              expected: 'non-negative integer',
              severity: 'info',
              recommendation: 'Provide a valid non-negative integer for userInteractionCount.',
              measurementState: {
                kind: 'measured',
                evidence: { content: `userInteractionCount=${rawCount}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      } else {
        countValid = true;
      }
    }

    // Validate property-specific interactionType (exact documented action types only, never arbitrary Action subtypes)
    const typeProp = getFirstProperty(ic, 'interactionType');
    let typeValid = false;
    if (!typeProp) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-interaction-type',
            pageUrl: ctx.page.finalUrl,
            format: ic.format,
            entityType: firstType(ic),
            entityId: ic.id,
            graphScope: ic.graphScope,
            propertyPath: `${propPath}.interactionType`,
            observedValue: null,
            expected: [...allowedTypes].join(', '),
            severity: 'info',
            recommendation: `Provide a documented interactionType (${[...allowedTypes].join(', ')}) for ${propName}.`,
            measurementState: {
              kind: 'measured',
              evidence: { content: 'interactionType not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    } else if (typeProp.valueKind === 'nested') {
      const it = resolveInScope(ic, typeProp.nestedEntityId, ctx);
      if (!it) {
        partial = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'interaction-type-nested-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: ic.format,
              entityType: firstType(ic),
              entityId: ic.id,
              graphScope: ic.graphScope,
              propertyPath: `${propPath}.interactionType`,
              observedValue: null,
              expected: [...allowedTypes].join(', '),
              severity: 'info',
              recommendation:
                'The interactionType nested-entity relationship could not be resolved from the bounded extraction.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'interactionType nested-entity relationship is not resolvable from the current extraction.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      } else {
        const candidates = [
          ...getEntityTypeNames(it),
          ...(it.itemId ? [localTerm(it.itemId)] : []),
        ];
        if (!candidates.some((c) => allowedTypes.has(c))) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'invalid-interaction-type',
                pageUrl: ctx.page.finalUrl,
                format: it.format,
                entityType: firstType(it),
                entityId: it.id,
                graphScope: it.graphScope,
                propertyPath: `${propPath}.interactionType`,
                observedValue: candidates.join(', ') || 'none',
                expected: [...allowedTypes].join(', '),
                severity: 'info',
                recommendation: `Use a documented interactionType for ${propName}: ${[...allowedTypes].join(', ')}.`,
                measurementState: {
                  kind: 'measured',
                  evidence: {
                    content: `interactionType=${candidates.join(', ') || 'none'}`,
                    sourceUrl: ctx.page.finalUrl,
                    retrievedAt: new Date(),
                  },
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        } else {
          typeValid = true;
        }
      }
    } else {
      const rawType = typeProp.boundedValue !== null ? String(typeProp.boundedValue).trim() : '';
      const term = localTerm(rawType);
      if (term === '' || !allowedTypes.has(term)) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'invalid-interaction-type',
              pageUrl: ctx.page.finalUrl,
              format: ic.format,
              entityType: firstType(ic),
              entityId: ic.id,
              graphScope: ic.graphScope,
              propertyPath: `${propPath}.interactionType`,
              observedValue: typeProp.boundedValue,
              expected: [...allowedTypes].join(', '),
              severity: 'info',
              recommendation: `Use a documented interactionType for ${propName}: ${[...allowedTypes].join(', ')}.`,
              measurementState: {
                kind: 'measured',
                evidence: { content: `interactionType=${rawType || 'empty'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      } else {
        typeValid = true;
      }
    }

    if (countValid && typeValid) {
      statsState.observedValidCounter = true;
    }
  }

  return { findings, partial };
}

/** Validate required author (Person or Organization with non-empty name and optional url/stats). */
function validateRequiredAuthor(
  owner: StructuredDataObservation,
  ctx: FeatureValidationContext,
  prefix: string,
  visitedAuthors: Set<string>,
  statsState: { observedValidCounter: boolean }
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;
  const authorProps = getPropertyValues(owner, 'author');

  if (authorProps.length === 0) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-author',
          pageUrl: ctx.page.finalUrl,
          format: owner.format,
          entityType: firstType(owner),
          entityId: owner.id,
          graphScope: owner.graphScope,
          propertyPath: `${prefix}.author`,
          observedValue: null,
          expected: 'author (Person or Organization with name)',
          severity: 'low',
          recommendation: 'Provide an author (Person or Organization) with a non-empty name.',
          measurementState: {
            kind: 'measured',
            evidence: { content: `${prefix}.author not observed`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
    return { findings, partial };
  }

  for (const prop of authorProps) {
    if (prop.valueKind !== 'nested') {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'author-not-entity',
            pageUrl: ctx.page.finalUrl,
            format: owner.format,
            entityType: firstType(owner),
            entityId: owner.id,
            graphScope: owner.graphScope,
            propertyPath: `${prefix}.author`,
            observedValue: prop.boundedValue,
            expected: 'Person or Organization entity',
            severity: 'low',
            recommendation: 'Represent author as a Person or Organization entity with a non-empty name.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `${prefix}.author=${prop.boundedValue ?? 'none'} (not a nested entity)`,
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    const author = resolveInScope(owner, prop.nestedEntityId, ctx);
    if (!author) {
      partial = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'author-nested-unresolvable',
            pageUrl: ctx.page.finalUrl,
            format: owner.format,
            entityType: firstType(owner),
            entityId: owner.id,
            graphScope: owner.graphScope,
            propertyPath: `${prefix}.author`,
            observedValue: null,
            expected: 'resolvable Person or Organization entity',
            severity: 'info',
            recommendation: 'The author nested-entity relationship could not be resolved from the bounded extraction.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'Author nested-entity relationship is not resolvable from the current extraction.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    if (visitedAuthors.has(author.id)) {
      continue;
    }
    visitedAuthors.add(author.id);

    const types = getEntityTypeNames(author);
    if (
      !types.some(
        (t) =>
          isTypeOrEstablishedSubtype(t, 'Person', ctx.registry) ||
          isTypeOrEstablishedSubtype(t, 'Organization', ctx.registry)
      )
    ) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-author-type',
            pageUrl: ctx.page.finalUrl,
            format: author.format,
            entityType: firstType(author),
            entityId: author.id,
            graphScope: author.graphScope,
            propertyPath: `${prefix}.author`,
            observedValue: types.join(', ') || 'none',
            expected: 'Person or Organization',
            severity: 'low',
            recommendation: 'Use a Person or Organization entity for author.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `author types=${types.join(', ') || 'none'}`,
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }

    if (textOf(author, 'name') === null) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-author-name',
            pageUrl: ctx.page.finalUrl,
            format: author.format,
            entityType: firstType(author),
            entityId: author.id,
            graphScope: author.graphScope,
            propertyPath: `${prefix}.author.name`,
            observedValue: getFirstProperty(author, 'name')?.boundedValue ?? null,
            expected: 'non-empty author name',
            severity: 'low',
            recommendation: 'Provide a non-empty name for the author entity.',
            measurementState: {
              kind: 'measured',
              evidence: { content: 'author.name not observed or empty', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }

    const authorUrls = getPropertyValues(author, 'url');
    if (authorUrls.length === 0) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'recommended-property-missing',
            pageUrl: ctx.page.finalUrl,
            format: author.format,
            entityType: firstType(author),
            entityId: author.id,
            graphScope: author.graphScope,
            propertyPath: `${prefix}.author.url`,
            observedValue: null,
            expected: 'author.url (recommended)',
            severity: 'info',
            recommendation: 'Consider adding a profile URL (author.url) for author attribution.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'Recommended property "author.url" is not observed; it is advisory, not required.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    } else {
      for (const urlProp of authorUrls) {
        const rawUrl = urlProp.boundedValue !== null ? String(urlProp.boundedValue).trim() : '';
        if (rawUrl === '' || !isValidHttpUrl(rawUrl)) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'invalid-author-url',
                pageUrl: ctx.page.finalUrl,
                format: author.format,
                entityType: firstType(author),
                entityId: author.id,
                graphScope: author.graphScope,
                propertyPath: `${prefix}.author.url`,
                observedValue: urlProp.boundedValue,
                expected: 'absolute http(s) URL',
                severity: 'info',
                recommendation: 'Provide a valid absolute http(s) URL for author.url.',
                measurementState: {
                  kind: 'measured',
                  evidence: { content: `author.url=${rawUrl || 'empty'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        }
      }
    }

    const incomingStats = validateInteractionStatistics(
      author,
      'interactionStatistic',
      'author-incoming',
      ctx,
      `${prefix}.author`,
      statsState
    );
    findings.push(...incomingStats.findings);
    if (incomingStats.partial) partial = true;

    const agentStats = validateInteractionStatistics(
      author,
      'agentInteractionStatistic',
      'author-agent',
      ctx,
      `${prefix}.author`,
      statsState
    );
    findings.push(...agentStats.findings);
    if (agentStats.partial) partial = true;
  }

  return { findings, partial };
}

/** Validate supplied image or video media values without fetching external URLs. */
function validateMediaValues(
  obs: StructuredDataObservation,
  propName: 'image' | 'video',
  expectedType: 'ImageObject' | 'VideoObject',
  ctx: FeatureValidationContext,
  prefix: string,
  requiredWhenNoText: boolean
): { findings: Finding[]; partial: boolean; validCount: number; hasUnresolved: boolean; hasInvalid: boolean } {
  const findings: Finding[] = [];
  let partial = false;
  let validCount = 0;
  let hasUnresolved = false;
  let hasInvalid = false;

  const props = getPropertyValues(obs, propName);
  const sev: Finding['severity'] = requiredWhenNoText ? 'low' : 'info';

  for (const prop of props) {
    if (prop.valueKind === 'nested') {
      const target = resolveInScope(obs, prop.nestedEntityId, ctx);
      if (!target) {
        partial = true;
        hasUnresolved = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: `${propName}-nested-unresolvable`,
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: `${prefix}.${propName}`,
              observedValue: null,
              expected: `resolvable ${expectedType} entity`,
              severity: 'info',
              recommendation:
                `The ${propName} nested-entity relationship could not be resolved from the bounded extraction.`,
              measurementState: {
                kind: 'notMeasured',
                reason: `${propName} nested-entity relationship is not resolvable from the current extraction.`,
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
        continue;
      }

      const types = getEntityTypeNames(target);
      if (!types.some((t) => isTypeOrEstablishedSubtype(t, expectedType, ctx.registry))) {
        hasInvalid = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: `invalid-${propName}-type`,
              pageUrl: ctx.page.finalUrl,
              format: target.format,
              entityType: firstType(target),
              entityId: target.id,
              graphScope: target.graphScope,
              propertyPath: `${prefix}.${propName}`,
              observedValue: types.join(', ') || 'none',
              expected: expectedType,
              severity: sev,
              recommendation: `Use a ${expectedType} entity or supported URL reference for ${propName}.`,
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: `${propName} types=${types.join(', ') || 'none'}`,
                  sourceUrl: ctx.page.finalUrl,
                  retrievedAt: new Date(),
                },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
        continue;
      }

      // Check optional URLs inside ImageObject/VideoObject if supplied
      let entityUrlInvalid = false;
      for (const urlField of propName === 'image' ? (['url', 'contentUrl'] as const) : (['url', 'contentUrl', 'embedUrl'] as const)) {
        for (const uProp of getPropertyValues(target, urlField)) {
          const rawUrl = uProp.boundedValue !== null ? String(uProp.boundedValue).trim() : '';
          if (rawUrl === '' || !isValidHttpUrl(rawUrl)) {
            entityUrlInvalid = true;
            hasInvalid = true;
            findings.push(
              makeGoogleFeatureFinding(
                {
                  featureId: FEATURE_ID,
                  ruleId: `invalid-${propName}-url`,
                  pageUrl: ctx.page.finalUrl,
                  format: target.format,
                  entityType: firstType(target),
                  entityId: target.id,
                  graphScope: target.graphScope,
                  propertyPath: `${prefix}.${propName}.${urlField}`,
                  observedValue: uProp.boundedValue,
                  expected: 'absolute http(s) URL',
                  severity: sev,
                  recommendation: `Provide a valid absolute http(s) URL for ${propName}.${urlField}.`,
                  measurementState: {
                    kind: 'measured',
                    evidence: { content: `${propName}.${urlField}=${rawUrl || 'empty'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
                  },
                },
                ctx.page as unknown as CrawlPageResult
              )
            );
          }
        }
      }
      if (!entityUrlInvalid) {
        validCount += 1;
      }
    } else {
      const raw = prop.boundedValue !== null ? String(prop.boundedValue).trim() : '';
      if (raw === '' || !isValidHttpUrl(raw)) {
        hasInvalid = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: `invalid-${propName}-url`,
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: `${prefix}.${propName}`,
              observedValue: prop.boundedValue,
              expected: `absolute http(s) URL or ${expectedType}`,
              severity: sev,
              recommendation: `Provide a valid absolute http(s) URL or ${expectedType} for ${propName}.`,
              measurementState: {
                kind: 'measured',
                evidence: { content: `${propName}=${raw || 'empty'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      } else {
        validCount += 1;
      }
    }
  }

  return { findings, partial, validCount, hasUnresolved, hasInvalid };
}

/** Validate optional sharedContent property against Google's documented types. */
function validateSharedContent(
  owner: StructuredDataObservation,
  ctx: FeatureValidationContext,
  prefix: string
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;

  for (const prop of getPropertyValues(owner, 'sharedContent')) {
    const scPath = `${prefix}.sharedContent`;
    if (prop.valueKind !== 'nested') {
      const raw = prop.boundedValue !== null ? String(prop.boundedValue).trim() : '';
      if (raw !== '' && isValidHttpUrl(raw)) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'shared-content-not-entity',
              pageUrl: ctx.page.finalUrl,
              format: owner.format,
              entityType: firstType(owner),
              entityId: owner.id,
              graphScope: owner.graphScope,
              propertyPath: scPath,
              observedValue: raw,
              expected: SHARED_CONTENT_TYPES.join(', '),
              severity: 'info',
              recommendation:
                'Prefer representing sharedContent as a typed entity (WebPage, ImageObject, VideoObject, DiscussionForumPosting, or Comment).',
              measurementState: {
                kind: 'notMeasured',
                reason: 'sharedContent is a plain URL reference without a resolvable entity type.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      } else {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'invalid-shared-content',
              pageUrl: ctx.page.finalUrl,
              format: owner.format,
              entityType: firstType(owner),
              entityId: owner.id,
              graphScope: owner.graphScope,
              propertyPath: scPath,
              observedValue: prop.boundedValue,
              expected: SHARED_CONTENT_TYPES.join(', '),
              severity: 'info',
              recommendation: `Represent sharedContent as one of: ${SHARED_CONTENT_TYPES.join(', ')}.`,
              measurementState: {
                kind: 'measured',
                evidence: { content: `sharedContent=${raw || 'empty'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
      continue;
    }

    const target = resolveInScope(owner, prop.nestedEntityId, ctx);
    if (!target) {
      partial = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'shared-content-nested-unresolvable',
            pageUrl: ctx.page.finalUrl,
            format: owner.format,
            entityType: firstType(owner),
            entityId: owner.id,
            graphScope: owner.graphScope,
            propertyPath: scPath,
            observedValue: null,
            expected: `resolvable ${SHARED_CONTENT_TYPES.join(', ')} entity`,
            severity: 'info',
            recommendation:
              'The sharedContent nested-entity relationship could not be resolved from the bounded extraction.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'sharedContent nested-entity relationship is not resolvable from the current extraction.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    const types = getEntityTypeNames(target);
    const isSupported = types.some((t) =>
      SHARED_CONTENT_TYPES.some((allowed) => isTypeOrEstablishedSubtype(t, allowed, ctx.registry))
    );
    if (!isSupported) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-shared-content-type',
            pageUrl: ctx.page.finalUrl,
            format: target.format,
            entityType: firstType(target),
            entityId: target.id,
            graphScope: target.graphScope,
            propertyPath: scPath,
            observedValue: types.join(', ') || 'none',
            expected: SHARED_CONTENT_TYPES.join(', '),
            severity: 'info',
            recommendation: `Use a Google-supported sharedContent type: ${SHARED_CONTENT_TYPES.join(', ')}.`,
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `sharedContent types=${types.join(', ') || 'none'}`,
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    for (const urlField of ['url', 'contentUrl', 'embedUrl'] as const) {
      for (const uProp of getPropertyValues(target, urlField)) {
        const rawUrl = uProp.boundedValue !== null ? String(uProp.boundedValue).trim() : '';
        if (rawUrl === '' || !isValidHttpUrl(rawUrl)) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'invalid-shared-content-url',
                pageUrl: ctx.page.finalUrl,
                format: target.format,
                entityType: firstType(target),
                entityId: target.id,
                graphScope: target.graphScope,
                propertyPath: `${scPath}.${urlField}`,
                observedValue: uProp.boundedValue,
                expected: 'absolute http(s) URL',
                severity: 'info',
                recommendation: `Provide a valid absolute http(s) URL for sharedContent.${urlField}.`,
                measurementState: {
                  kind: 'measured',
                  evidence: { content: `sharedContent.${urlField}=${rawUrl || 'empty'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        }
      }
    }
  }

  return { findings, partial };
}

/** Validate optional isPartOf (CreativeWork entity or HTTP(S) URL; never fetched). */
function validateIsPartOf(
  post: StructuredDataObservation,
  ctx: FeatureValidationContext,
  prefix: string
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;

  for (const prop of getPropertyValues(post, 'isPartOf')) {
    const propPath = `${prefix}.isPartOf`;
    if (prop.valueKind === 'nested') {
      const target = resolveInScope(post, prop.nestedEntityId, ctx);
      if (!target) {
        partial = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'is-part-of-nested-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: post.format,
              entityType: firstType(post),
              entityId: post.id,
              graphScope: post.graphScope,
              propertyPath: propPath,
              observedValue: null,
              expected: 'resolvable CreativeWork entity',
              severity: 'info',
              recommendation:
                'The isPartOf nested-entity relationship could not be resolved from the bounded extraction.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'isPartOf nested-entity relationship is not resolvable from the current extraction.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
        continue;
      }

      const types = getEntityTypeNames(target);
      if (!types.some((t) => isTypeOrEstablishedSubtype(t, 'CreativeWork', ctx.registry))) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'invalid-is-part-of-type',
              pageUrl: ctx.page.finalUrl,
              format: target.format,
              entityType: firstType(target),
              entityId: target.id,
              graphScope: target.graphScope,
              propertyPath: propPath,
              observedValue: types.join(', ') || 'none',
              expected: 'CreativeWork',
              severity: 'info',
              recommendation: 'Use a CreativeWork (or subtype such as DiscussionForum or WebSite) for isPartOf.',
              measurementState: {
                kind: 'measured',
                evidence: { content: `isPartOf types=${types.join(', ') || 'none'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }

      for (const uProp of getPropertyValues(target, 'url')) {
        const rawUrl = uProp.boundedValue !== null ? String(uProp.boundedValue).trim() : '';
        if (rawUrl === '' || !isValidHttpUrl(rawUrl)) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'invalid-is-part-of-url',
                pageUrl: ctx.page.finalUrl,
                format: target.format,
                entityType: firstType(target),
                entityId: target.id,
                graphScope: target.graphScope,
                propertyPath: `${propPath}.url`,
                observedValue: uProp.boundedValue,
                expected: 'absolute http(s) URL',
                severity: 'info',
                recommendation: 'Provide a valid absolute http(s) URL for isPartOf.url.',
                measurementState: {
                  kind: 'measured',
                  evidence: { content: `isPartOf.url=${rawUrl || 'empty'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        }
      }
    } else {
      const raw = prop.boundedValue !== null ? String(prop.boundedValue).trim() : '';
      if (raw === '' || !isValidHttpUrl(raw)) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'invalid-is-part-of-url',
              pageUrl: ctx.page.finalUrl,
              format: post.format,
              entityType: firstType(post),
              entityId: post.id,
              graphScope: post.graphScope,
              propertyPath: propPath,
              observedValue: prop.boundedValue,
              expected: 'CreativeWork entity or absolute http(s) URL',
              severity: 'info',
              recommendation: 'Provide a CreativeWork entity or valid absolute http(s) URL for isPartOf.',
              measurementState: {
                kind: 'measured',
                evidence: { content: `isPartOf=${raw || 'empty'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
    }
  }

  return { findings, partial };
}

/** Validate optional creativeWorkStatus without inventing unsupported enumerations. */
function validateCreativeWorkStatus(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext,
  prefix: string
): Finding[] {
  const findings: Finding[] = [];
  for (const prop of getPropertyValues(obs, 'creativeWorkStatus')) {
    const raw = prop.boundedValue !== null ? String(prop.boundedValue).trim() : '';
    if (raw === '') {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-creative-work-status',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: `${prefix}.creativeWorkStatus`,
            observedValue: prop.boundedValue,
            expected: 'non-empty creativeWorkStatus text (e.g. Deleted, Published)',
            severity: 'info',
            recommendation: 'Provide a non-empty value when specifying creativeWorkStatus.',
            measurementState: {
              kind: 'measured',
              evidence: { content: 'creativeWorkStatus empty', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }
  return findings;
}

/** Validate optional url property syntax (never fetched). Returns validated HTTP(S) URLs. */
function validateUrls(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext,
  prefix: string,
  severity: Finding['severity'] = 'info'
): { findings: Finding[]; validUrls: string[] } {
  const findings: Finding[] = [];
  const validUrls: string[] = [];

  for (const prop of getPropertyValues(obs, 'url')) {
    const raw = prop.boundedValue !== null ? String(prop.boundedValue).trim() : '';
    if (raw === '' || !isValidHttpUrl(raw)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-url',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: `${prefix}.url`,
            observedValue: prop.boundedValue,
            expected: 'absolute http(s) URL',
            severity,
            recommendation: 'Provide a valid absolute http(s) URL.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `${prefix}.url=${raw || 'empty'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    } else {
      validUrls.push(raw);
    }
  }

  return { findings, validUrls };
}

/** Validate optional commentCount and direct vs marked-up counts conservatively. */
function validateCommentCount(
  owner: StructuredDataObservation,
  resolvedDirectComments: number,
  hasUnresolvedComment: boolean,
  ctx: FeatureValidationContext,
  prefix: string
): Finding[] {
  const findings: Finding[] = [];
  const prop = getFirstProperty(owner, 'commentCount');
  if (!prop) return findings;

  const raw = prop.boundedValue !== null ? String(prop.boundedValue).trim() : '';
  const parsed = raw === '' ? null : parseNonNegativeInt(raw);
  if (parsed === null) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'invalid-comment-count',
          pageUrl: ctx.page.finalUrl,
          format: owner.format,
          entityType: firstType(owner),
          entityId: owner.id,
          graphScope: owner.graphScope,
          propertyPath: `${prefix}.commentCount`,
          observedValue: prop.boundedValue,
          expected: 'non-negative integer',
          severity: 'info',
          recommendation: 'Provide a valid non-negative integer for commentCount.',
          measurementState: {
            kind: 'measured',
            evidence: { content: `commentCount=${raw || 'empty'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
    return findings;
  }

  if (!hasUnresolvedComment && resolvedDirectComments > parsed) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'comment-count-below-marked-up-comments',
          pageUrl: ctx.page.finalUrl,
          format: owner.format,
          entityType: firstType(owner),
          entityId: owner.id,
          graphScope: owner.graphScope,
          propertyPath: `${prefix}.commentCount`,
          observedValue: String(parsed),
          expected: `commentCount >= ${resolvedDirectComments}`,
          severity: 'info',
          recommendation: 'Ensure commentCount reflects at least the number of marked-up comments.',
          measurementState: {
            kind: 'measured',
            evidence: {
              content: `commentCount=${parsed}; markedUpComments=${resolvedDirectComments}`,
              sourceUrl: ctx.page.finalUrl,
              retrievedAt: new Date(),
            },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  } else if (parsed > resolvedDirectComments || hasUnresolvedComment) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'comment-count-not-measured',
          pageUrl: ctx.page.finalUrl,
          format: owner.format,
          entityType: firstType(owner),
          entityId: owner.id,
          graphScope: owner.graphScope,
          propertyPath: `${prefix}.commentCount`,
          observedValue: String(parsed),
          expected: 'commentCount matching total platform replies',
          severity: 'info',
          recommendation:
            'No action; total commentCount cannot be verified against paginated or hidden comments.',
          measurementState: {
            kind: 'notMeasured',
            reason: 'Pagination or hidden comments may omit replies from bounded structured data.',
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  return findings;
}

/** Validate nested and threaded Comment entities in source order with cycle-safe traversal. */
function validateCommentTree(
  owner: StructuredDataObservation,
  ctx: FeatureValidationContext,
  prefix: string,
  visitedComments: Set<string>,
  visitedAuthors: Set<string>,
  statsState: { observedValidCounter: boolean }
): { findings: Finding[]; partial: boolean; resolvedCount: number; hasUnresolved: boolean } {
  const findings: Finding[] = [];
  let partial = false;
  let resolvedCount = 0;
  let hasUnresolved = false;

  for (const prop of getPropertyValues(owner, 'comment')) {
    const commentPath = `${prefix}.comment`;

    if (prop.valueKind !== 'nested') {
      hasUnresolved = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'comment-not-entity',
            pageUrl: ctx.page.finalUrl,
            format: owner.format,
            entityType: firstType(owner),
            entityId: owner.id,
            graphScope: owner.graphScope,
            propertyPath: commentPath,
            observedValue: prop.boundedValue,
            expected: 'Comment entity',
            severity: 'info',
            recommendation: 'Represent each comment as a nested Comment entity.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'comment is not a resolvable entity; Comment fields cannot be validated.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    const comment = resolveInScope(owner, prop.nestedEntityId, ctx);
    if (!comment) {
      partial = true;
      hasUnresolved = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'comment-nested-unresolvable',
            pageUrl: ctx.page.finalUrl,
            format: owner.format,
            entityType: firstType(owner),
            entityId: owner.id,
            graphScope: owner.graphScope,
            propertyPath: commentPath,
            observedValue: null,
            expected: 'resolvable Comment entity',
            severity: 'info',
            recommendation: 'The comment nested-entity relationship could not be resolved from the bounded extraction.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'Comment nested-entity relationship is not resolvable from the current extraction.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    const commentTypes = getEntityTypeNames(comment);
    if (!commentTypes.some((t) => isTypeOrEstablishedSubtype(t, 'Comment', ctx.registry))) {
      hasUnresolved = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'comment-unexpected-type',
            pageUrl: ctx.page.finalUrl,
            format: comment.format,
            entityType: firstType(comment),
            entityId: comment.id,
            graphScope: comment.graphScope,
            propertyPath: commentPath,
            observedValue: commentTypes.join(', ') || 'none',
            expected: 'Comment',
            severity: 'info',
            recommendation: 'Use a Comment entity for comment properties.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `comment types=${commentTypes.join(', ') || 'none'}`,
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    resolvedCount += 1;

    // Cycle-safe & repeated-reference guard
    if (visitedComments.has(comment.id)) {
      continue;
    }
    visitedComments.add(comment.id);

    // Required: author (Person/Organization with name)
    const authorRes = validateRequiredAuthor(comment, ctx, commentPath, visitedAuthors, statsState);
    findings.push(...authorRes.findings);
    if (authorRes.partial) partial = true;

    // Required: datePublished (ISO 8601 DateTime)
    findings.push(...validateDateTimeField(comment, 'datePublished', true, ctx, commentPath));

    // Required: at least one of text, image, or video (NO pagination exception for Comment)
    const hasText = getPropertyValues(comment, 'text').some(
      (p) => p.boundedValue !== null && String(p.boundedValue).trim() !== ''
    );
    const hasDeclaredEmptyText =
      !hasText && getPropertyValues(comment, 'text').length > 0;
    const imgRes = validateMediaValues(comment, 'image', 'ImageObject', ctx, commentPath, false);
    const vidRes = validateMediaValues(comment, 'video', 'VideoObject', ctx, commentPath, false);
    findings.push(...imgRes.findings, ...vidRes.findings);
    if (imgRes.partial) partial = true;
    if (vidRes.partial) partial = true;

    const hasValidMedia = imgRes.validCount > 0 || vidRes.validCount > 0;
    const hasUnresolvedMedia = imgRes.hasUnresolved || vidRes.hasUnresolved;
    const hasInvalidMedia = imgRes.hasInvalid || vidRes.hasInvalid;

    if (!hasText && !hasValidMedia && !hasUnresolvedMedia) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-comment-content',
            pageUrl: ctx.page.finalUrl,
            format: comment.format,
            entityType: firstType(comment),
            entityId: comment.id,
            graphScope: comment.graphScope,
            propertyPath: `${commentPath}.text`,
            observedValue: hasDeclaredEmptyText ? '' : null,
            expected: 'non-empty text, valid image, or valid video',
            severity: 'low',
            recommendation: 'Provide non-empty Comment.text, image, or video.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: hasInvalidMedia
                  ? 'Comment lacks valid text, image, or video (declared media was invalid)'
                  : 'Comment lacks text, image, and video',
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }

    // Advisory recommended checks on Comment
    const commentPresent = new Set(comment.propertyNames);
    for (const rec of COMMENT_RECOMMENDED) {
      if (!commentPresent.has(rec)) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'recommended-property-missing',
              pageUrl: ctx.page.finalUrl,
              format: comment.format,
              entityType: firstType(comment),
              entityId: comment.id,
              graphScope: comment.graphScope,
              propertyPath: `${commentPath}.${rec}`,
              observedValue: null,
              expected: `${rec} (recommended)`,
              severity: 'info',
              recommendation: `Consider adding the recommended "${rec}" property to the Comment entity.`,
              measurementState: {
                kind: 'notMeasured',
                reason: `Recommended property "${rec}" is not observed; it is advisory, not required.`,
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
    }

    findings.push(...validateUrls(comment, ctx, commentPath).findings);
    findings.push(...validateCreativeWorkStatus(comment, ctx, commentPath));
    findings.push(...validateDateTimeField(comment, 'dateModified', false, ctx, commentPath));

    const dstRes = validateDigitalSourceType(comment, ctx, commentPath);
    findings.push(...dstRes.findings);
    if (dstRes.partial) partial = true;

    const statsRes = validateInteractionStatistics(
      comment,
      'interactionStatistic',
      'post-or-comment',
      ctx,
      commentPath,
      statsState
    );
    findings.push(...statsRes.findings);
    if (statsRes.partial) partial = true;

    const sharedRes = validateSharedContent(comment, ctx, commentPath);
    findings.push(...sharedRes.findings);
    if (sharedRes.partial) partial = true;

    // Recurse into nested threaded comments
    const nestedRes = validateCommentTree(comment, ctx, commentPath, visitedComments, visitedAuthors, statsState);
    findings.push(...nestedRes.findings);
    if (nestedRes.partial) partial = true;

    findings.push(
      ...validateCommentCount(comment, nestedRes.resolvedCount, nestedRes.hasUnresolved, ctx, commentPath)
    );
  }

  return { findings, partial, resolvedCount, hasUnresolved };
}

/** Validate a single DiscussionForumPosting or SocialMediaPosting post. */
function validateDiscussionPost(
  post: StructuredDataObservation,
  ctx: FeatureValidationContext,
  totalPostsInScope: number,
  visitedComments: Set<string>,
  visitedAuthors: Set<string>
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;
  const statsState = { observedValidCounter: false };
  const prefix = 'post';

  // Required: author (Person/Organization with name)
  const authorRes = validateRequiredAuthor(post, ctx, prefix, visitedAuthors, statsState);
  findings.push(...authorRes.findings);
  if (authorRes.partial) partial = true;

  // Required: datePublished (ISO 8601 DateTime)
  findings.push(...validateDateTimeField(post, 'datePublished', true, ctx, prefix));

  // Content evaluation (text | image | video, plus paginated/category external canonical url exception)
  const hasText = getPropertyValues(post, 'text').some(
    (p) => p.boundedValue !== null && String(p.boundedValue).trim() !== ''
  );
  const hasDeclaredEmptyText = !hasText && getPropertyValues(post, 'text').length > 0;
  const imgRes = validateMediaValues(post, 'image', 'ImageObject', ctx, prefix, false);
  const vidRes = validateMediaValues(post, 'video', 'VideoObject', ctx, prefix, false);
  findings.push(...imgRes.findings, ...vidRes.findings);
  if (imgRes.partial) partial = true;
  if (vidRes.partial) partial = true;

  const hasValidMedia = imgRes.validCount > 0 || vidRes.validCount > 0;
  const hasUnresolvedMedia = imgRes.hasUnresolved || vidRes.hasUnresolved;
  const hasInvalidMedia = imgRes.hasInvalid || vidRes.hasInvalid;
  const hasValidContent = hasText || hasValidMedia;

  // Check url syntax (severity 'low' if no content exists so malformed url cannot silently pass pagination exception)
  const urlProps = getPropertyValues(post, 'url');
  const urlRes = validateUrls(post, ctx, prefix, hasValidContent || hasUnresolvedMedia ? 'info' : 'low');
  findings.push(...urlRes.findings);

  if (!hasValidContent && !hasUnresolvedMedia) {
    if (hasInvalidMedia || urlProps.length === 0 || urlRes.validUrls.length === 0) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-post-content',
            pageUrl: ctx.page.finalUrl,
            format: post.format,
            entityType: firstType(post),
            entityId: post.id,
            graphScope: post.graphScope,
            propertyPath: `${prefix}.text`,
            observedValue: hasDeclaredEmptyText ? '' : null,
            expected: 'text, image, video, or external canonical url on a paginated/category page',
            severity: 'low',
            recommendation:
              'Provide non-empty text, image, or video (or external canonical url when summarizing a post on a later/category page).',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: 'Post has no text, image, video, or valid canonical url',
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    } else {
      const pageUrlRaw = ctx.page.finalUrl ?? '';
      const normPageUrl = normalizeComparableUrl(pageUrlRaw);
      const anyExternalUrl =
        normPageUrl === null || urlRes.validUrls.some((u) => normalizeComparableUrl(u) !== normPageUrl);

      if (!anyExternalUrl) {
        // url points back to this exact page: cannot qualify as another-page canonical exception
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'missing-post-content',
              pageUrl: ctx.page.finalUrl,
              format: post.format,
              entityType: firstType(post),
              entityId: post.id,
              graphScope: post.graphScope,
              propertyPath: `${prefix}.text`,
              observedValue: urlRes.validUrls[0] ?? null,
              expected: 'text, image, or video (or external canonical url pointing to another page)',
              severity: 'low',
              recommendation:
                'Provide non-empty text, image, or video when the post url points to the current page itself.',
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: 'Post omits text/image/video and post.url matches current page finalUrl',
                  sourceUrl: ctx.page.finalUrl,
                  retrievedAt: new Date(),
                },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      } else {
        const docSignals = ctx.page.documentSignals as
          | { readonly canonical?: readonly { readonly resolved: string | null }[] }
          | undefined;
        const canonicalDiffers = Boolean(
          normPageUrl &&
            docSignals?.canonical?.some(
              (c) => c.resolved !== null && normalizeComparableUrl(c.resolved) !== normPageUrl
            )
        );
        const pageIsPaginatedOrListing =
          (pageUrlRaw !== '' && isPaginatedUrl(pageUrlRaw)) || totalPostsInScope > 1 || canonicalDiffers;

        if (pageIsPaginatedOrListing) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'pagination-content-exception-applied',
                pageUrl: ctx.page.finalUrl,
                format: post.format,
                entityType: firstType(post),
                entityId: post.id,
                graphScope: post.graphScope,
                propertyPath: `${prefix}.url`,
                observedValue: urlRes.validUrls[0] ?? null,
                expected: 'external canonical post url containing original post content',
                severity: 'info',
                recommendation:
                  'No action; content omission is permitted on paginated/category pages with an external canonical url, though the target page content cannot be fetched.',
                measurementState: {
                  kind: 'notMeasured',
                  reason:
                    'Original post content at the external canonical post URL is not fetched or verified from this crawl.',
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        } else {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'post-content-pagination-exception-not-measured',
                pageUrl: ctx.page.finalUrl,
                format: post.format,
                entityType: firstType(post),
                entityId: post.id,
                graphScope: post.graphScope,
                propertyPath: `${prefix}.url`,
                observedValue: urlRes.validUrls[0] ?? null,
                expected: 'paginated/category page context when omitting post content',
                severity: 'info',
                recommendation:
                  'No action; post omits text/image/video with an external url, and pagination/category-page status cannot be established from page context alone.',
                measurementState: {
                  kind: 'notMeasured',
                  reason:
                    'Whether this page is a later forum page or category page qualifying for the content-omission exception cannot be reliably determined from available context.',
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        }
      }
    }
  }

  // Advisory omitted recommended properties (headline excluded for SocialMediaPosting-only entities)
  const types = getEntityTypeNames(post);
  const isForumPosting = types.some((t) => isTypeOrEstablishedSubtype(t, 'DiscussionForumPosting', ctx.registry));
  const recommendedList = isForumPosting ? FORUM_POST_RECOMMENDED : SOCIAL_POST_RECOMMENDED;
  const present = new Set(post.propertyNames);

  for (const rec of recommendedList) {
    if (!present.has(rec)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'recommended-property-missing',
            pageUrl: ctx.page.finalUrl,
            format: post.format,
            entityType: firstType(post),
            entityId: post.id,
            graphScope: post.graphScope,
            propertyPath: `${prefix}.${rec}`,
            observedValue: null,
            expected: `${rec} (recommended)`,
            severity: 'info',
            recommendation: `Consider adding the recommended "${rec}" property to the post.`,
            measurementState: {
              kind: 'notMeasured',
              reason: `Recommended property "${rec}" is not observed; it is advisory, not required.`,
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  // Optional headline (validate non-empty when present on DiscussionForumPosting; advisory)
  for (const hProp of getPropertyValues(post, 'headline')) {
    if (hProp.boundedValue === null || String(hProp.boundedValue).trim() === '') {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'empty-headline',
            pageUrl: ctx.page.finalUrl,
            format: post.format,
            entityType: firstType(post),
            entityId: post.id,
            graphScope: post.graphScope,
            propertyPath: `${prefix}.headline`,
            observedValue: hProp.boundedValue,
            expected: 'non-empty headline',
            severity: 'info',
            recommendation: 'Provide non-empty headline text when headline is included.',
            measurementState: {
              kind: 'measured',
              evidence: { content: 'headline empty or whitespace', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  // Optional creativeWorkStatus, dateModified, digitalSourceType, isPartOf, sharedContent, interactionStatistic
  findings.push(...validateCreativeWorkStatus(post, ctx, prefix));
  findings.push(...validateDateTimeField(post, 'dateModified', false, ctx, prefix));

  const dstRes = validateDigitalSourceType(post, ctx, prefix);
  findings.push(...dstRes.findings);
  if (dstRes.partial) partial = true;

  const isPartOfRes = validateIsPartOf(post, ctx, prefix);
  findings.push(...isPartOfRes.findings);
  if (isPartOfRes.partial) partial = true;

  const sharedRes = validateSharedContent(post, ctx, prefix);
  findings.push(...sharedRes.findings);
  if (sharedRes.partial) partial = true;

  const statsRes = validateInteractionStatistics(
    post,
    'interactionStatistic',
    'post-or-comment',
    ctx,
    prefix,
    statsState
  );
  findings.push(...statsRes.findings);
  if (statsRes.partial) partial = true;

  // Nested comments
  const commentRes = validateCommentTree(post, ctx, prefix, visitedComments, visitedAuthors, statsState);
  findings.push(...commentRes.findings);
  if (commentRes.partial) partial = true;

  findings.push(
    ...validateCommentCount(post, commentRes.resolvedCount, commentRes.hasUnresolved, ctx, prefix)
  );

  // Unverifiable UGC, platform eligibility, visible-content parity, and count authenticity
  if (statsState.observedValidCounter) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'interaction-authenticity-not-measured',
          pageUrl: ctx.page.finalUrl,
          format: post.format,
          entityType: firstType(post),
          entityId: post.id,
          graphScope: post.graphScope,
          propertyPath: `${prefix}.interactionStatistic`,
          observedValue: null,
          expected: 'authentic user engagement metrics',
          severity: 'info',
          recommendation:
            'No action; interaction count authenticity cannot be verified from static structured data.',
          measurementState: {
            kind: 'notMeasured',
            reason: 'Whether interactionStatistic counts represent genuine user activity cannot be verified from markup.',
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  findings.push(
    makeGoogleFeatureFinding(
      {
        featureId: FEATURE_ID,
        ruleId: 'ugc-eligibility-not-measured',
        pageUrl: ctx.page.finalUrl,
        format: post.format,
        entityType: firstType(post),
        entityId: post.id,
        graphScope: post.graphScope,
        propertyPath: prefix,
        observedValue: null,
        expected: 'genuine UGC first-hand post, forum platform, and visible-page parity',
        severity: 'info',
        recommendation:
          'No action; UGC origin, first-hand perspective, forum platform status, visible-text match, and comment display order cannot be verified from static markup.',
        measurementState: {
          kind: 'notMeasured',
          reason:
            'User-generated origin, first-hand perspective, forum/social platform focus, visible content parity, and comment order cannot be verified from static structured data.',
        },
      },
      ctx.page as unknown as CrawlPageResult
    )
  );

  return { findings, partial };
}

export const discussionForumValidator: FeatureValidator = {
  featureId: FEATURE_ID,
  applicableTypes: APPLICABLE_TYPES,
  matches: isDiscussionPostEntity,
  validate(ctx: FeatureValidationContext): GoogleFeatureResult {
    const findings: Finding[] = [];
    let partial = false;

    // Identify stub posts referenced via sharedContent or isPartOf without standalone author/datePublished
    // so sharedContent references (e.g. `{ @type: "DiscussionForumPosting", url: "..." }`) are not
    // falsely subjected to top-level post required-property rules.
    const referencedStubIds = new Set<string>();
    for (const obs of ctx.byId.values()) {
      for (const propName of ['sharedContent', 'isPartOf'] as const) {
        for (const prop of getPropertyValues(obs, propName)) {
          if (prop.valueKind === 'nested' && prop.nestedEntityId && prop.nestedEntityId !== obs.id) {
            const target = resolveInScope(obs, prop.nestedEntityId, ctx);
            if (target && !getFirstProperty(target, 'author') && !getFirstProperty(target, 'datePublished')) {
              referencedStubIds.add(target.id);
            }
          }
        }
      }
    }

    const posts = ctx.observations.filter(
      (obs) => isDiscussionPostEntity(obs, ctx.registry) && !referencedStubIds.has(obs.id)
    );

    // Group posts by format + graphScope so unrelated graphs/formats never merge,
    // and track visitedComments / visitedAuthors per scope to prevent duplicate findings on shared references.
    const byScope = new Map<string, StructuredDataObservation[]>();
    for (const post of posts) {
      const key = `${post.format}:${post.graphScope}`;
      const list = byScope.get(key) ?? [];
      list.push(post);
      byScope.set(key, list);
    }

    for (const scopePosts of byScope.values()) {
      const visitedComments = new Set<string>();
      const visitedAuthors = new Set<string>();
      for (const post of scopePosts) {
        const res = validateDiscussionPost(post, ctx, scopePosts.length, visitedComments, visitedAuthors);
        findings.push(...res.findings);
        if (res.partial) partial = true;
      }
    }

    return {
      featureId: FEATURE_ID,
      status: computeStatus(findings, partial),
      label: 'Google documented technical checks passed',
      findings,
    };
  },
};
