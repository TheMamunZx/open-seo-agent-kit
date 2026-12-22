/**
 * Google Review Snippet feature validator (Phase 5B.2.6).
 *
 * Documentation:
 * https://developers.google.com/search/docs/appearance/structured-data/review-snippet
 *
 * Supports Review and AggregateRating entities.
 *
 * Required for Review:
 *   - author (Person or Organization with non-empty name, < 100 chars)
 *   - itemReviewed (standalone only) with itemReviewed.name
 *   - reviewRating with reviewRating.ratingValue
 *     - Exception: rating may be omitted when author and datePublished are both present
 *
 * Required for AggregateRating:
 *   - itemReviewed (standalone only) with itemReviewed.name
 *   - ratingValue
 *   - At least one of ratingCount or reviewCount
 *
 * Recommended (advisory only, never fail validation):
 *   Review: datePublished, reviewRating.bestRating, reviewRating.worstRating
 *   AggregateRating: bestRating, worstRating
 *
 * Everything here is derived from bounded structured-data observations. We do
 * not fetch review content, author profiles, or item pages. Self-serving review
 * eligibility for LocalBusiness/Organization is reported as notMeasured.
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

const FEATURE_ID = 'review-snippet';

const APPLICABLE_TYPES = ['Review', 'AggregateRating'];

const SUPPORTED_ITEM_TYPES = new Set([
  'Book',
  'Course',
  'CreativeWorkSeason',
  'CreativeWorkSeries',
  'Episode',
  'Event',
  'Game',
  'HowTo',
  'LocalBusiness',
  'MediaObject',
  'Movie',
  'MusicPlaylist',
  'MusicRecording',
  'Organization',
  'Product',
  'Recipe',
  'SoftwareApplication',
]);

const AUTHOR_NAME_MAX_LENGTH = 100;

const DEFAULT_WORST_RATING = 1;
const DEFAULT_BEST_RATING = 5;

const STRICT_DECIMAL = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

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

/**
 * Resolve a nested entity by ID only within the same format and graph scope.
 */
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

/** True if typeName equals target or is reliably established as its subtype in registry. */
function isTypeOrEstablishedSubtype(
  typeName: string,
  target: string,
  registry: VocabularyRegistry
): boolean {
  if (typeName === target) return true;
  if (registry.lookupType(typeName).status !== 'active') return false;
  return registry.isSubtypeOf(typeName, target) === true;
}

/** True if the entity has one of Google's supported reviewed-item types (or an established subtype). */
function isSupportedItemType(obs: StructuredDataObservation, registry: VocabularyRegistry): boolean {
  const types = getEntityTypeNames(obs);
  for (const t of types) {
    if (SUPPORTED_ITEM_TYPES.has(t)) return true;
    if (registry.lookupType(t).status === 'active') {
      for (const supported of SUPPORTED_ITEM_TYPES) {
        if (registry.isSubtypeOf(t, supported) === true) return true;
      }
    }
  }
  return false;
}

/** Parse a strict decimal number (dot separator only, no comma or hex/scientific). */
function parseStrictDecimal(raw: string): number | null {
  const trimmed = raw.trim();
  if (!STRICT_DECIMAL.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

/** Parse a ratingValue into numeric value with explicit scale information. */
interface ParsedRatingValue {
  kind: 'numeric' | 'fraction' | 'percentage';
  value: number;
  scale?: number; // denominator for fraction, 100 for percentage
  raw: string;
}

function parseRatingValue(raw: string): ParsedRatingValue | null {
  const trimmed = raw.trim();
  if (trimmed === '') return null;

  // Percentage: 60%
  if (trimmed.endsWith('%')) {
    const numPart = trimmed.slice(0, -1).trim();
    const n = parseStrictDecimal(numPart);
    if (n === null) return null;
    return { kind: 'percentage', value: n, scale: 100, raw: trimmed };
  }

  // Fraction: 6 / 10
  const slashIndex = trimmed.indexOf('/');
  if (slashIndex !== -1) {
    if (trimmed.indexOf('/', slashIndex + 1) !== -1) return null;
    const numPart = trimmed.slice(0, slashIndex).trim();
    const denPart = trimmed.slice(slashIndex + 1).trim();
    const num = parseStrictDecimal(numPart);
    const den = parseStrictDecimal(denPart);
    if (num === null || den === null || den <= 0) return null;
    return { kind: 'fraction', value: num / den, scale: den, raw: trimmed };
  }

  // Numeric: 4.4 (dot separator only, no comma)
  const n = parseStrictDecimal(trimmed);
  if (n === null) return null;
  return { kind: 'numeric', value: n, raw: trimmed };
}

/** Read rating bounds (bestRating/worstRating) from an observation. */
interface RatingBounds {
  worstRating: number | null;
  bestRating: number | null;
  worstRaw: string | null;
  bestRaw: string | null;
  malformed: boolean;
}

function readRatingBounds(obs: StructuredDataObservation): RatingBounds {
  const worstRaw = textOf(obs, 'worstRating');
  const bestRaw = textOf(obs, 'bestRating');
  const worst = worstRaw !== null ? parseStrictDecimal(worstRaw) : null;
  const best = bestRaw !== null ? parseStrictDecimal(bestRaw) : null;
  const malformed = (worstRaw !== null && worst === null) || (bestRaw !== null && best === null);
  return {
    worstRating: worst,
    bestRating: best,
    worstRaw,
    bestRaw,
    malformed,
  };
}

/** Validate a rating value against bounds and return findings + validity. */
function validateRatingValue(
  obs: StructuredDataObservation,
  ratingValueRaw: string | null,
  bounds: RatingBounds,
  ctx: FeatureValidationContext,
  propertyPath: string
): { findings: Finding[]; valid: boolean } {
  const findings: Finding[] = [];
  let valid = false;
  const entityType = firstType(obs);

  if (ratingValueRaw === null) {
    return { findings, valid: false };
  }

  const parsed = parseRatingValue(ratingValueRaw);
  if (!parsed) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'invalid-rating-value',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType,
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath,
          observedValue: ratingValueRaw,
          expected: 'numeric rating value (e.g. 4.4), fraction (e.g. 6 / 10), or percentage (e.g. 60%)',
          severity: 'info',
          recommendation: 'Provide a valid ratingValue.',
          measurementState: {
            kind: 'measured',
            evidence: { content: `ratingValue=${ratingValueRaw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
    return { findings, valid: false };
  }

  const effectiveWorst = bounds.worstRating ?? DEFAULT_WORST_RATING;
  const effectiveBest = bounds.bestRating ?? DEFAULT_BEST_RATING;
  const boundariesInvalid = bounds.malformed || effectiveBest <= effectiveWorst;

  if (boundariesInvalid) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'invalid-rating-boundaries',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType,
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'bestRating/worstRating',
          observedValue: `bestRating=${bounds.bestRaw ?? effectiveBest}, worstRating=${bounds.worstRaw ?? effectiveWorst}`,
          expected: 'numeric bestRating > worstRating',
          severity: 'info',
          recommendation: 'Ensure bestRating and worstRating are valid numbers with bestRating > worstRating.',
          measurementState: {
            kind: 'measured',
            evidence: {
              content: `bestRating=${bounds.bestRaw ?? effectiveBest}, worstRating=${bounds.worstRaw ?? effectiveWorst}`,
              sourceUrl: ctx.page.finalUrl,
              retrievedAt: new Date(),
            },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  } else if (parsed.kind === 'numeric') {
    if (parsed.value < effectiveWorst || parsed.value > effectiveBest) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'rating-value-out-of-range',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType,
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath,
            observedValue: parsed.raw,
            expected: `rating value between ${effectiveWorst} and ${effectiveBest}`,
            severity: 'info',
            recommendation:
              bounds.bestRating !== null || bounds.worstRating !== null
                ? 'Provide a ratingValue within the specified bestRating/worstRating range.'
                : `Provide a ratingValue between ${DEFAULT_WORST_RATING} and ${DEFAULT_BEST_RATING}, or specify bestRating/worstRating.`,
            measurementState: {
              kind: 'measured',
              evidence: { content: `ratingValue=${parsed.raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  } else if (parsed.kind === 'fraction') {
    const scale = parsed.scale ?? 1;
    if (parsed.value < 0 || parsed.value > 1) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'rating-value-out-of-range',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType,
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath,
            observedValue: parsed.raw,
            expected: `rating value between 0 and ${scale}`,
            severity: 'info',
            recommendation: 'Provide a fraction ratingValue within its implied scale (0 to denominator).',
            measurementState: {
              kind: 'measured',
              evidence: { content: `ratingValue=${parsed.raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  } else if (parsed.kind === 'percentage') {
    if (parsed.value < 0 || parsed.value > 100) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'rating-value-out-of-range',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType,
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath,
            observedValue: parsed.raw,
            expected: 'rating value between 0% and 100%',
            severity: 'info',
            recommendation: 'Provide a percentage ratingValue between 0% and 100%.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `ratingValue=${parsed.raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  valid = true;
  return { findings, valid };
}

/** Find the parent observation that nests this entity via a given property in the same format and graph scope. */
function findNestedParent(
  child: StructuredDataObservation,
  propertyName: 'review' | 'aggregateRating',
  allObservations: Iterable<StructuredDataObservation>
): StructuredDataObservation | undefined {
  for (const obs of allObservations) {
    if (obs.format !== child.format || obs.graphScope !== child.graphScope) continue;
    for (const prop of getPropertyValues(obs, propertyName)) {
      if (prop.valueKind === 'nested' && prop.nestedEntityId === child.id) {
        return obs;
      }
    }
  }
  return undefined;
}

/** Validate a Review's author. */
function validateReviewAuthor(
  review: StructuredDataObservation,
  ctx: FeatureValidationContext
): { findings: Finding[]; partial: boolean; hasValidAuthor: boolean } {
  const findings: Finding[] = [];
  let partial = false;
  let hasValidAuthor = false;

  const authorP = getFirstProperty(review, 'author');
  if (!authorP) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-review-author',
          pageUrl: ctx.page.finalUrl,
          format: review.format,
          entityType: firstType(review),
          entityId: review.id,
          graphScope: review.graphScope,
          propertyPath: 'author',
          observedValue: null,
          expected: 'author (Person or Organization)',
          severity: 'low',
          recommendation: 'Provide an author (Person or Organization) for the review.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'author not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
    return { findings, partial, hasValidAuthor: false };
  }

  if (authorP.valueKind === 'nested') {
    const author = resolveInScope(review, authorP.nestedEntityId, ctx);
    if (!author) {
      partial = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'review-author-nested-unresolvable',
            pageUrl: ctx.page.finalUrl,
            format: review.format,
            entityType: firstType(review),
            entityId: review.id,
            graphScope: review.graphScope,
            propertyPath: 'author',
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
      return { findings, partial, hasValidAuthor: false };
    }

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
            ruleId: 'review-author-not-person-or-organization',
            pageUrl: ctx.page.finalUrl,
            format: author.format,
            entityType: firstType(author),
            entityId: author.id,
            graphScope: author.graphScope,
            propertyPath: 'author',
            observedValue: types.join(', ') || 'none',
            expected: 'Person or Organization',
            severity: 'info',
            recommendation: 'Use a Person or Organization entity for review author.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `author types=${types.join(', ')}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      return { findings, partial, hasValidAuthor: false };
    }

    const name = textOf(author, 'name');
    if (name === null) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-review-author-name',
            pageUrl: ctx.page.finalUrl,
            format: author.format,
            entityType: firstType(author),
            entityId: author.id,
            graphScope: author.graphScope,
            propertyPath: 'author.name',
            observedValue: null,
            expected: 'author.name (non-empty)',
            severity: 'low',
            recommendation: 'Provide a non-empty name for the review author.',
            measurementState: {
              kind: 'measured',
              evidence: { content: 'author.name not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      return { findings, partial, hasValidAuthor: false };
    }

    if (name.length >= AUTHOR_NAME_MAX_LENGTH) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'review-author-name-too-long',
            pageUrl: ctx.page.finalUrl,
            format: author.format,
            entityType: firstType(author),
            entityId: author.id,
            graphScope: author.graphScope,
            propertyPath: 'author.name',
            observedValue: name.slice(0, 120),
            expected: `author.name shorter than ${AUTHOR_NAME_MAX_LENGTH} characters`,
            severity: 'info',
            recommendation: 'Shorten the author name to fewer than 100 characters.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `author.name length=${name.length}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }

    hasValidAuthor = true;
  } else {
    const rawAuthor = authorP.boundedValue !== null ? String(authorP.boundedValue).trim() : '';
    if (rawAuthor === '') {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-review-author',
            pageUrl: ctx.page.finalUrl,
            format: review.format,
            entityType: firstType(review),
            entityId: review.id,
            graphScope: review.graphScope,
            propertyPath: 'author',
            observedValue: authorP.boundedValue,
            expected: 'author (Person or Organization)',
            severity: 'low',
            recommendation: 'Provide an author (Person or Organization) for the review.',
            measurementState: {
              kind: 'measured',
              evidence: { content: 'author empty or missing', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      return { findings, partial, hasValidAuthor: false };
    }

    // Text author value: presence counts, but type/name cannot be validated as an entity.
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'review-author-not-measured',
          pageUrl: ctx.page.finalUrl,
          format: review.format,
          entityType: firstType(review),
          entityId: review.id,
          graphScope: review.graphScope,
          propertyPath: 'author',
          observedValue: rawAuthor,
          expected: 'Person or Organization entity',
          severity: 'info',
          recommendation: 'Represent the author as a Person or Organization entity so its name can be validated.',
          measurementState: {
            kind: 'notMeasured',
            reason: 'Author is not a resolvable entity; author.name cannot be validated.',
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
    hasValidAuthor = true;
  }

  return { findings, partial, hasValidAuthor };
}

/** Validate Review's itemReviewed (standalone) or parent's name (nested). */
function validateReviewItemReviewed(
  review: StructuredDataObservation,
  ctx: FeatureValidationContext
): { findings: Finding[]; partial: boolean; itemNameValid: boolean } {
  const findings: Finding[] = [];
  let partial = false;
  let itemNameValid = false;

  const itemReviewedP = getFirstProperty(review, 'itemReviewed');
  if (itemReviewedP && itemReviewedP.valueKind === 'nested') {
    // Standalone Review with itemReviewed
    const item = resolveInScope(review, itemReviewedP.nestedEntityId, ctx);
    if (!item) {
      partial = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'review-itemreviewed-nested-unresolvable',
            pageUrl: ctx.page.finalUrl,
            format: review.format,
            entityType: firstType(review),
            entityId: review.id,
            graphScope: review.graphScope,
            propertyPath: 'itemReviewed',
            observedValue: null,
            expected: 'resolvable reviewed item entity',
            severity: 'info',
            recommendation: 'The itemReviewed nested-entity relationship could not be resolved from the bounded extraction.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'itemReviewed nested-entity relationship is not resolvable from the current extraction.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      return { findings, partial, itemNameValid: false };
    }

    if (!isSupportedItemType(item, ctx.registry)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'review-itemreviewed-not-supported-type',
            pageUrl: ctx.page.finalUrl,
            format: item.format,
            entityType: firstType(item),
            entityId: item.id,
            graphScope: item.graphScope,
            propertyPath: 'itemReviewed',
            observedValue: getEntityTypeNames(item).join(', ') || 'none',
            expected: `one of ${[...SUPPORTED_ITEM_TYPES].join(', ')}`,
            severity: 'info',
            recommendation: 'Use a Google-supported reviewed item type for itemReviewed.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `itemReviewed types=${getEntityTypeNames(item).join(', ')}`,
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }

    const name = textOf(item, 'name');
    if (name === null) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-review-itemreviewed-name',
            pageUrl: ctx.page.finalUrl,
            format: item.format,
            entityType: firstType(item),
            entityId: item.id,
            graphScope: item.graphScope,
            propertyPath: 'itemReviewed.name',
            observedValue: null,
            expected: 'itemReviewed.name',
            severity: 'low',
            recommendation: 'Provide a name for the reviewed item.',
            measurementState: {
              kind: 'measured',
              evidence: { content: 'itemReviewed.name not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    } else {
      itemNameValid = true;
    }
  } else {
    // No itemReviewed - check if nested (referenced from parent's review property)
    const parent = findNestedParent(review, 'review', ctx.byId.values());
    if (parent) {
      if (!isSupportedItemType(parent, ctx.registry)) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'review-itemreviewed-not-supported-type',
              pageUrl: ctx.page.finalUrl,
              format: parent.format,
              entityType: firstType(parent),
              entityId: parent.id,
              graphScope: parent.graphScope,
              propertyPath: 'review.itemReviewed',
              observedValue: getEntityTypeNames(parent).join(', ') || 'none',
              expected: `one of ${[...SUPPORTED_ITEM_TYPES].join(', ')}`,
              severity: 'info',
              recommendation: 'Nest the review under a Google-supported reviewed item type.',
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: `parent types=${getEntityTypeNames(parent).join(', ')}`,
                  sourceUrl: ctx.page.finalUrl,
                  retrievedAt: new Date(),
                },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
      // Nested review - validate parent's name instead
      const parentName = textOf(parent, 'name');
      if (parentName === null) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'missing-review-parent-name',
              pageUrl: ctx.page.finalUrl,
              format: parent.format,
              entityType: firstType(parent),
              entityId: parent.id,
              graphScope: parent.graphScope,
              propertyPath: 'review.itemReviewed.name',
              observedValue: null,
              expected: 'parent item name (nested review has no itemReviewed)',
              severity: 'low',
              recommendation: 'Provide a name for the parent item containing the nested review.',
              measurementState: {
                kind: 'measured',
                evidence: { content: 'parent item name not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      } else {
        itemNameValid = true;
      }
    } else {
      // Neither standalone with itemReviewed nor nested
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-review-itemreviewed',
            pageUrl: ctx.page.finalUrl,
            format: review.format,
            entityType: firstType(review),
            entityId: review.id,
            graphScope: review.graphScope,
            propertyPath: 'itemReviewed',
            observedValue: null,
            expected: 'itemReviewed (required for standalone reviews)',
            severity: 'low',
            recommendation: 'Provide itemReviewed for standalone reviews, or nest the review under a parent item.',
            measurementState: {
              kind: 'measured',
              evidence: { content: 'itemReviewed not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  return { findings, partial, itemNameValid };
}

/** Validate a Review's reviewRating entity. */
function validateReviewRating(
  review: StructuredDataObservation,
  hasValidAuthor: boolean,
  ctx: FeatureValidationContext
): { findings: Finding[]; partial: boolean; hasValidRating: boolean; ratingOmittedWithException: boolean } {
  const findings: Finding[] = [];
  let partial = false;
  let hasValidRating = false;
  let ratingOmittedWithException = false;

  const ratingP = getFirstProperty(review, 'reviewRating');
  if (!ratingP) {
    // No reviewRating - check exception: valid author + valid datePublished present
    const datePublishedRaw = textOf(review, 'datePublished');
    const hasValidDatePublished = datePublishedRaw !== null && parseIsoDate(datePublishedRaw).valid;
    if (hasValidAuthor && hasValidDatePublished) {
      ratingOmittedWithException = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'review-rating-omitted-with-author-and-date',
            pageUrl: ctx.page.finalUrl,
            format: review.format,
            entityType: firstType(review),
            entityId: review.id,
            graphScope: review.graphScope,
            propertyPath: 'reviewRating',
            observedValue: null,
            expected: 'reviewRating (optional when author and datePublished are present)',
            severity: 'info',
            recommendation: 'No action; review rating is omitted per the documented exception when author and datePublished are present.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'Review rating is omitted because author and datePublished are both present (documented exception).',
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
            ruleId: 'missing-review-rating',
            pageUrl: ctx.page.finalUrl,
            format: review.format,
            entityType: firstType(review),
            entityId: review.id,
            graphScope: review.graphScope,
            propertyPath: 'reviewRating',
            observedValue: null,
            expected: 'reviewRating (Rating with ratingValue)',
            severity: 'low',
            recommendation: 'Provide a reviewRating with ratingValue for the review.',
            measurementState: {
              kind: 'measured',
              evidence: { content: 'reviewRating not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
    return { findings, partial, hasValidRating: false, ratingOmittedWithException };
  }

  if (ratingP.valueKind === 'nested') {
    const rating = resolveInScope(review, ratingP.nestedEntityId, ctx);
    if (!rating) {
      partial = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'review-rating-nested-unresolvable',
            pageUrl: ctx.page.finalUrl,
            format: review.format,
            entityType: firstType(review),
            entityId: review.id,
            graphScope: review.graphScope,
            propertyPath: 'reviewRating',
            observedValue: null,
            expected: 'resolvable Rating entity',
            severity: 'info',
            recommendation: 'The reviewRating nested-entity relationship could not be resolved from the bounded extraction.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'reviewRating nested-entity relationship is not resolvable from the current extraction.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      return { findings, partial, hasValidRating: false, ratingOmittedWithException: false };
    }

    const ratingValueRaw = textOf(rating, 'ratingValue');
    const bounds = readRatingBounds(rating);
    if (ratingValueRaw === null) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-review-rating-value',
            pageUrl: ctx.page.finalUrl,
            format: rating.format,
            entityType: firstType(rating),
            entityId: rating.id,
            graphScope: rating.graphScope,
            propertyPath: 'reviewRating.ratingValue',
            observedValue: null,
            expected: 'reviewRating.ratingValue (numeric, fraction, or percentage)',
            severity: 'low',
            recommendation: 'Provide a ratingValue for the reviewRating entity.',
            measurementState: {
              kind: 'measured',
              evidence: { content: 'reviewRating.ratingValue not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      hasValidRating = false;
    } else {
      const result = validateRatingValue(rating, ratingValueRaw, bounds, ctx, 'reviewRating.ratingValue');
      findings.push(...result.findings);
      hasValidRating = result.valid;
    }

    // bestRating/worstRating are recommended only
    if (bounds.worstRating === null && bounds.worstRaw === null) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'recommended-property-missing',
            pageUrl: ctx.page.finalUrl,
            format: rating.format,
            entityType: firstType(rating),
            entityId: rating.id,
            graphScope: rating.graphScope,
            propertyPath: 'reviewRating.worstRating',
            observedValue: null,
            expected: 'reviewRating.worstRating (recommended)',
            severity: 'info',
            recommendation: 'Consider adding reviewRating.worstRating to the rating.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'Recommended property "reviewRating.worstRating" is not observed; it is advisory, not required.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
    if (bounds.bestRating === null && bounds.bestRaw === null) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'recommended-property-missing',
            pageUrl: ctx.page.finalUrl,
            format: rating.format,
            entityType: firstType(rating),
            entityId: rating.id,
            graphScope: rating.graphScope,
            propertyPath: 'reviewRating.bestRating',
            observedValue: null,
            expected: 'reviewRating.bestRating (recommended)',
            severity: 'info',
            recommendation: 'Consider adding reviewRating.bestRating to the rating.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'Recommended property "reviewRating.bestRating" is not observed; it is advisory, not required.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  } else if (ratingP.boundedValue !== null) {
    // Inline reviewRating string value
    const bounds = readRatingBounds(review);
    const result = validateRatingValue(review, ratingP.boundedValue, bounds, ctx, 'reviewRating');
    findings.push(...result.findings);
    hasValidRating = result.valid;
  } else {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'invalid-rating-value',
          pageUrl: ctx.page.finalUrl,
          format: review.format,
          entityType: firstType(review),
          entityId: review.id,
          graphScope: review.graphScope,
          propertyPath: 'reviewRating',
          observedValue: null,
          expected: 'Rating entity or valid ratingValue',
          severity: 'info',
          recommendation: 'Provide a valid reviewRating with ratingValue.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'reviewRating has no valid value', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  return { findings, partial, hasValidRating, ratingOmittedWithException: false };
}

/** Validate an AggregateRating's itemReviewed (standalone) or parent's name (nested). */
function validateAggregateRatingItemReviewed(
  agg: StructuredDataObservation,
  ctx: FeatureValidationContext
): { findings: Finding[]; partial: boolean; itemNameValid: boolean } {
  const findings: Finding[] = [];
  let partial = false;
  let itemNameValid = false;

  const itemReviewedP = getFirstProperty(agg, 'itemReviewed');
  if (itemReviewedP && itemReviewedP.valueKind === 'nested') {
    const item = resolveInScope(agg, itemReviewedP.nestedEntityId, ctx);
    if (!item) {
      partial = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'aggregate-rating-itemreviewed-nested-unresolvable',
            pageUrl: ctx.page.finalUrl,
            format: agg.format,
            entityType: firstType(agg),
            entityId: agg.id,
            graphScope: agg.graphScope,
            propertyPath: 'itemReviewed',
            observedValue: null,
            expected: 'resolvable reviewed item entity',
            severity: 'info',
            recommendation: 'The itemReviewed nested-entity relationship could not be resolved from the bounded extraction.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'itemReviewed nested-entity relationship is not resolvable from the current extraction.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      return { findings, partial, itemNameValid: false };
    }

    if (!isSupportedItemType(item, ctx.registry)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'aggregate-rating-itemreviewed-not-supported-type',
            pageUrl: ctx.page.finalUrl,
            format: item.format,
            entityType: firstType(item),
            entityId: item.id,
            graphScope: item.graphScope,
            propertyPath: 'itemReviewed',
            observedValue: getEntityTypeNames(item).join(', ') || 'none',
            expected: `one of ${[...SUPPORTED_ITEM_TYPES].join(', ')}`,
            severity: 'info',
            recommendation: 'Use a Google-supported reviewed item type for itemReviewed.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `itemReviewed types=${getEntityTypeNames(item).join(', ')}`,
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }

    const name = textOf(item, 'name');
    if (name === null) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-aggregate-rating-itemreviewed-name',
            pageUrl: ctx.page.finalUrl,
            format: item.format,
            entityType: firstType(item),
            entityId: item.id,
            graphScope: item.graphScope,
            propertyPath: 'itemReviewed.name',
            observedValue: null,
            expected: 'itemReviewed.name',
            severity: 'low',
            recommendation: 'Provide a name for the reviewed item.',
            measurementState: {
              kind: 'measured',
              evidence: { content: 'itemReviewed.name not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    } else {
      itemNameValid = true;
    }
  } else {
    const parent = findNestedParent(agg, 'aggregateRating', ctx.byId.values());
    if (parent) {
      if (!isSupportedItemType(parent, ctx.registry)) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'aggregate-rating-itemreviewed-not-supported-type',
              pageUrl: ctx.page.finalUrl,
              format: parent.format,
              entityType: firstType(parent),
              entityId: parent.id,
              graphScope: parent.graphScope,
              propertyPath: 'aggregateRating.itemReviewed',
              observedValue: getEntityTypeNames(parent).join(', ') || 'none',
              expected: `one of ${[...SUPPORTED_ITEM_TYPES].join(', ')}`,
              severity: 'info',
              recommendation: 'Nest the aggregate rating under a Google-supported reviewed item type.',
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: `parent types=${getEntityTypeNames(parent).join(', ')}`,
                  sourceUrl: ctx.page.finalUrl,
                  retrievedAt: new Date(),
                },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
      const parentName = textOf(parent, 'name');
      if (parentName === null) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'missing-aggregate-rating-parent-name',
              pageUrl: ctx.page.finalUrl,
              format: parent.format,
              entityType: firstType(parent),
              entityId: parent.id,
              graphScope: parent.graphScope,
              propertyPath: 'aggregateRating.itemReviewed.name',
              observedValue: null,
              expected: 'parent item name (nested aggregateRating has no itemReviewed)',
              severity: 'low',
              recommendation: 'Provide a name for the parent item containing the nested aggregateRating.',
              measurementState: {
                kind: 'measured',
                evidence: { content: 'parent item name not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      } else {
        itemNameValid = true;
      }
    } else {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-aggregate-rating-itemreviewed',
            pageUrl: ctx.page.finalUrl,
            format: agg.format,
            entityType: firstType(agg),
            entityId: agg.id,
            graphScope: agg.graphScope,
            propertyPath: 'itemReviewed',
            observedValue: null,
            expected: 'itemReviewed (required for standalone aggregate ratings)',
            severity: 'low',
            recommendation: 'Provide itemReviewed for standalone aggregate ratings, or nest under a parent item.',
            measurementState: {
              kind: 'measured',
              evidence: { content: 'itemReviewed not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  return { findings, partial, itemNameValid };
}

/** Validate AggregateRating rating counts (ratingCount or reviewCount). */
function validateAggregateRatingCounts(
  agg: StructuredDataObservation,
  ctx: FeatureValidationContext
): { findings: Finding[]; hasValidCount: boolean } {
  const findings: Finding[] = [];
  let hasValidCount = false;

  const ratingCountRaw = textOf(agg, 'ratingCount');
  const reviewCountRaw = textOf(agg, 'reviewCount');

  const ratingCountValid = ratingCountRaw !== null && /^\d+$/.test(ratingCountRaw);
  const reviewCountValid = reviewCountRaw !== null && /^\d+$/.test(reviewCountRaw);

  if (ratingCountValid || reviewCountValid) {
    hasValidCount = true;
  }

  // Check for malformed values when supplied
  if (ratingCountRaw !== null && !ratingCountValid) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'invalid-rating-count',
          pageUrl: ctx.page.finalUrl,
          format: agg.format,
          entityType: firstType(agg),
          entityId: agg.id,
          graphScope: agg.graphScope,
          propertyPath: 'ratingCount',
          observedValue: ratingCountRaw,
          expected: 'non-negative integer',
          severity: 'info',
          recommendation: 'Provide a valid non-negative integer ratingCount.',
          measurementState: {
            kind: 'measured',
            evidence: { content: `ratingCount=${ratingCountRaw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }
  if (reviewCountRaw !== null && !reviewCountValid) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'invalid-review-count',
          pageUrl: ctx.page.finalUrl,
          format: agg.format,
          entityType: firstType(agg),
          entityId: agg.id,
          graphScope: agg.graphScope,
          propertyPath: 'reviewCount',
          observedValue: reviewCountRaw,
          expected: 'non-negative integer',
          severity: 'info',
          recommendation: 'Provide a valid non-negative integer reviewCount.',
          measurementState: {
            kind: 'measured',
            evidence: { content: `reviewCount=${reviewCountRaw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  // Missing both
  if (ratingCountRaw === null && reviewCountRaw === null) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-aggregate-rating-count',
          pageUrl: ctx.page.finalUrl,
          format: agg.format,
          entityType: firstType(agg),
          entityId: agg.id,
          graphScope: agg.graphScope,
          propertyPath: 'ratingCount/reviewCount',
          observedValue: null,
          expected: 'at least one of ratingCount or reviewCount',
          severity: 'low',
          recommendation: 'Provide at least one of ratingCount or reviewCount.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'ratingCount and reviewCount not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  return { findings, hasValidCount };
}

/** Check self-serving review eligibility for LocalBusiness/Organization itemReviewed. */
function checkSelfServingReview(
  item: StructuredDataObservation | null,
  ctx: FeatureValidationContext
): Finding[] {
  const findings: Finding[] = [];
  if (!item) return findings;

  const types = getEntityTypeNames(item);
  if (
    types.some(
      (t) =>
        isTypeOrEstablishedSubtype(t, 'LocalBusiness', ctx.registry) ||
        isTypeOrEstablishedSubtype(t, 'Organization', ctx.registry)
    )
  ) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'review-self-serving-not-measured',
          pageUrl: ctx.page.finalUrl,
          format: item.format,
          entityType: firstType(item),
          entityId: item.id,
          graphScope: item.graphScope,
          propertyPath: 'itemReviewed',
          observedValue: types.join(', '),
          expected: 'self-serving review eligibility confirmed externally',
          severity: 'info',
          recommendation:
            'No action; whether the reviewed LocalBusiness or Organization controls the site or curates its own reviews cannot be determined from structured data.',
          measurementState: {
            kind: 'notMeasured',
            reason: 'Self-serving review eligibility is not verifiable from static structured data.',
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }
  return findings;
}

export const reviewSnippetValidator: FeatureValidator = {
  featureId: FEATURE_ID,
  applicableTypes: APPLICABLE_TYPES,

  validate(ctx: FeatureValidationContext): GoogleFeatureResult {
    const observations = ctx.observations.filter((o) =>
      getEntityTypeNames(o).some((t) => APPLICABLE_TYPES.includes(t))
    );
    const findings: Finding[] = [];
    let partial = false;
    const seenSelfServing = new Set<string>();

    for (const obs of observations) {
      const types = getEntityTypeNames(obs);

      if (types.includes('Review')) {
        // --- Review validation ---

        const authorResult = validateReviewAuthor(obs, ctx);
        findings.push(...authorResult.findings);
        if (authorResult.partial) partial = true;

        const itemResult = validateReviewItemReviewed(obs, ctx);
        findings.push(...itemResult.findings);
        if (itemResult.partial) partial = true;

        const ratingResult = validateReviewRating(obs, authorResult.hasValidAuthor, ctx);
        findings.push(...ratingResult.findings);
        if (ratingResult.partial) partial = true;

        // Self-serving review check (notMeasured, informational)
        const itemReviewedP = getFirstProperty(obs, 'itemReviewed');
        let itemReviewedObs: StructuredDataObservation | undefined;
        if (itemReviewedP && itemReviewedP.valueKind === 'nested') {
          itemReviewedObs = resolveInScope(obs, itemReviewedP.nestedEntityId, ctx);
        }
        if (!itemReviewedObs) {
          // Check if nested review's parent is LocalBusiness/Organization
          const parent = findNestedParent(obs, 'review', ctx.byId.values());
          if (parent) itemReviewedObs = parent;
        }
        if (itemReviewedObs && !seenSelfServing.has(itemReviewedObs.id)) {
          seenSelfServing.add(itemReviewedObs.id);
          findings.push(...checkSelfServingReview(itemReviewedObs, ctx));
        }

        // Recommended: datePublished (advisory only; validate syntax when supplied)
        const datePublishedP = getFirstProperty(obs, 'datePublished');
        const datePublishedRaw = textOf(obs, 'datePublished');
        if (!datePublishedP || datePublishedRaw === null) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'recommended-property-missing',
                pageUrl: ctx.page.finalUrl,
                format: obs.format,
                entityType: firstType(obs),
                entityId: obs.id,
                graphScope: obs.graphScope,
                propertyPath: 'datePublished',
                observedValue: null,
                expected: 'datePublished (recommended)',
                severity: 'info',
                recommendation: 'Consider adding datePublished to the review.',
                measurementState: {
                  kind: 'notMeasured',
                  reason: 'Recommended property "datePublished" is not observed; it is advisory, not required.',
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        } else if (!parseIsoDate(datePublishedRaw).valid) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'invalid-date-published',
                pageUrl: ctx.page.finalUrl,
                format: obs.format,
                entityType: firstType(obs),
                entityId: obs.id,
                graphScope: obs.graphScope,
                propertyPath: 'datePublished',
                observedValue: datePublishedRaw,
                expected: 'ISO 8601 date (YYYY-MM-DD) or date-time',
                severity: 'info',
                recommendation: 'Provide a valid ISO 8601 datePublished.',
                measurementState: {
                  kind: 'measured',
                  evidence: { content: `datePublished=${datePublishedRaw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        }
      } else if (types.includes('AggregateRating')) {
        // --- AggregateRating validation ---

        const itemResult = validateAggregateRatingItemReviewed(obs, ctx);
        findings.push(...itemResult.findings);
        if (itemResult.partial) partial = true;

        const ratingValueRaw = textOf(obs, 'ratingValue');
        const bounds = readRatingBounds(obs);
        const ratingResult = validateRatingValue(obs, ratingValueRaw, bounds, ctx, 'ratingValue');
        findings.push(...ratingResult.findings);
        if (ratingValueRaw === null) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'missing-aggregate-rating-ratingvalue',
                pageUrl: ctx.page.finalUrl,
                format: obs.format,
                entityType: firstType(obs),
                entityId: obs.id,
                graphScope: obs.graphScope,
                propertyPath: 'ratingValue',
                observedValue: null,
                expected: 'ratingValue (numeric, fraction, or percentage)',
                severity: 'low',
                recommendation: 'Provide a ratingValue for the aggregate rating.',
                measurementState: {
                  kind: 'measured',
                  evidence: { content: 'ratingValue not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        }

        const countResult = validateAggregateRatingCounts(obs, ctx);
        findings.push(...countResult.findings);

        // Recommended: bestRating/worstRating (advisory only)
        if (bounds.worstRating === null && !getFirstProperty(obs, 'worstRating')) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'recommended-property-missing',
                pageUrl: ctx.page.finalUrl,
                format: obs.format,
                entityType: firstType(obs),
                entityId: obs.id,
                graphScope: obs.graphScope,
                propertyPath: 'worstRating',
                observedValue: null,
                expected: 'worstRating (recommended)',
                severity: 'info',
                recommendation: 'Consider adding worstRating to the aggregate rating.',
                measurementState: {
                  kind: 'notMeasured',
                  reason: 'Recommended property "worstRating" is not observed; it is advisory, not required.',
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        }
        if (bounds.bestRating === null && !getFirstProperty(obs, 'bestRating')) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'recommended-property-missing',
                pageUrl: ctx.page.finalUrl,
                format: obs.format,
                entityType: firstType(obs),
                entityId: obs.id,
                graphScope: obs.graphScope,
                propertyPath: 'bestRating',
                observedValue: null,
                expected: 'bestRating (recommended)',
                severity: 'info',
                recommendation: 'Consider adding bestRating to the aggregate rating.',
                measurementState: {
                  kind: 'notMeasured',
                  reason: 'Recommended property "bestRating" is not observed; it is advisory, not required.',
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        }

        // Self-serving review check (notMeasured, informational)
        const itemReviewedP = getFirstProperty(obs, 'itemReviewed');
        let itemReviewedObs: StructuredDataObservation | undefined;
        if (itemReviewedP && itemReviewedP.valueKind === 'nested') {
          itemReviewedObs = resolveInScope(obs, itemReviewedP.nestedEntityId, ctx);
        }
        if (!itemReviewedObs) {
          const parent = findNestedParent(obs, 'aggregateRating', ctx.byId.values());
          if (parent) itemReviewedObs = parent;
        }
        if (itemReviewedObs && !seenSelfServing.has(itemReviewedObs.id)) {
          seenSelfServing.add(itemReviewedObs.id);
          findings.push(...checkSelfServingReview(itemReviewedObs, ctx));
        }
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
