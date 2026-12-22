/**
 * Google EmployerAggregateRating feature validator (Phase 5B.2.11).
 *
 * Documentation:
 * https://developers.google.com/search/docs/appearance/structured-data/employer-rating
 *
 * Supports:
 *   - EmployerAggregateRating (and active Schema.org subtypes confirmed by registry ancestry)
 *   - Required itemReviewed (Organization)
 *   - Required ratingValue (numeric, fraction, or percentage)
 *   - Required at least one of ratingCount or reviewCount
 *   - Recommended bestRating and worstRating
 *
 * Out of scope:
 *   - Independently matching arbitrary AggregateRating or Review entities
 *   - Triggering on standalone Organization or JobPosting
 *   - Recursively invoking Review Snippet or JobPosting validators
 *   - Verifying genuine user ratings, visible availability, or Google eligibility
 *
 * Everything here is derived from bounded structured-data observations. No
 * external fetching, no network requests, no Google eligibility claims.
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
import type { FeatureValidator } from './shared.js';
import type { FeatureValidationContext, GoogleFeatureResult } from '../feature-types.js';
import type { VocabularyRegistry } from '../../vocabulary/registry.js';

const FEATURE_ID = 'employer-aggregate-rating';

const APPLICABLE_TYPES = ['EmployerAggregateRating'];

const DEFAULT_WORST_RATING = 1;
const DEFAULT_BEST_RATING = 5;

const STRICT_DECIMAL = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
const NON_NEGATIVE_INT = /^\d+$/;

function firstType(obs: StructuredDataObservation): string | null {
  const names = getEntityTypeNames(obs);
  return names.length ? names[0] ?? null : null;
}

/** Read the first non-empty bounded value for a property as trimmed text, or null when absent/empty. */
function textOf(obs: StructuredDataObservation, name: string): string | null {
  for (const p of getPropertyValues(obs, name)) {
    if (p.boundedValue === null) continue;
    const v = String(p.boundedValue).trim();
    if (v !== '') return v;
  }
  return null;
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

/** True when an observation is an EmployerAggregateRating (or established active subtype). */
function isEmployerAggregateRatingEntity(
  obs: StructuredDataObservation,
  registry: VocabularyRegistry
): boolean {
  const types = getEntityTypeNames(obs);
  return types.some((t) => isTypeOrEstablishedSubtype(t, 'EmployerAggregateRating', registry));
}

/** True when an observation is an Organization (or established active subtype). */
function isOrganizationEntity(
  obs: StructuredDataObservation,
  registry: VocabularyRegistry
): boolean {
  const types = getEntityTypeNames(obs);
  return types.some((t) => isTypeOrEstablishedSubtype(t, 'Organization', registry));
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
  scale?: number;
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

/** Validate itemReviewed (required Organization). */
function validateItemReviewed(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;

  const itemReviewedProps = getPropertyValues(obs, 'itemReviewed');

  if (itemReviewedProps.length === 0) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-itemReviewed',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'itemReviewed',
          observedValue: null,
          expected: 'itemReviewed (Organization)',
          severity: 'low',
          recommendation: 'Provide itemReviewed resolving to an Organization entity.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'itemReviewed not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
    return { findings, partial };
  }

  if (itemReviewedProps.length > 1) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'multiple-itemReviewed',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'itemReviewed',
          observedValue: String(itemReviewedProps.length),
          expected: 'exactly one itemReviewed',
          severity: 'low',
          recommendation: 'Provide exactly one itemReviewed Organization.',
          measurementState: {
            kind: 'measured',
            evidence: { content: `${itemReviewedProps.length} itemReviewed values observed`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  for (const prop of itemReviewedProps) {
    if (prop.valueKind !== 'nested') {
      // Scalar/text itemReviewed: cannot validate Organization entity from markup alone
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'itemReviewed-not-entity',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'itemReviewed',
            observedValue: prop.boundedValue,
            expected: 'Organization entity',
            severity: 'low',
            recommendation: 'Represent itemReviewed as a nested Organization entity.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `itemReviewed=${prop.boundedValue ?? 'none'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    if (!prop.nestedEntityId) {
      // Null nested entity ID -> unresolved reference
      partial = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'itemReviewed-nested-unresolvable',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'itemReviewed',
            observedValue: null,
            expected: 'resolvable Organization entity',
            severity: 'info',
            recommendation: 'The itemReviewed nested-entity relationship could not be resolved from the bounded extraction.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'itemReviewed nested-entity relationship has no resolvable entity ID.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    const org = resolveInScope(obs, prop.nestedEntityId, ctx);
    if (!org) {
      partial = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'itemReviewed-nested-unresolvable',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'itemReviewed',
            observedValue: null,
            expected: 'resolvable Organization entity',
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
      continue;
    }

    // resolveInScope already enforces matching format and graph scope, so
    // cross-format and cross-graph entity leakage is prevented here.

    if (!isOrganizationEntity(org, ctx.registry)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'itemReviewed-not-organization',
            pageUrl: ctx.page.finalUrl,
            format: org.format,
            entityType: firstType(org),
            entityId: org.id,
            graphScope: org.graphScope,
            propertyPath: 'itemReviewed',
            observedValue: getEntityTypeNames(org).join(', ') || 'none',
            expected: 'Organization',
            severity: 'info',
            recommendation: 'Use an Organization entity (or established active Organization subtype) for itemReviewed.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `itemReviewed types=${getEntityTypeNames(org).join(', ')}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    // Organization identity: non-empty name where supported by existing Google rules
    const name = textOf(org, 'name');
    if (name === null) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-organization-name',
            pageUrl: ctx.page.finalUrl,
            format: org.format,
            entityType: firstType(org),
            entityId: org.id,
            graphScope: org.graphScope,
            propertyPath: 'itemReviewed.name',
            observedValue: null,
            expected: 'Organization.name (non-empty)',
            severity: 'info',
            recommendation: 'Provide a non-empty name for the reviewed Organization.',
            measurementState: {
              kind: 'measured',
              evidence: { content: 'Organization.name not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  return { findings, partial };
}

/** Validate rating counts (ratingCount or reviewCount). */
function validateCounts(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext
): { findings: Finding[]; hasValidCount: boolean; partial: boolean } {
  const findings: Finding[] = [];
  let hasValidCount = false;
  let partial = false;

  const ratingCountProps = getPropertyValues(obs, 'ratingCount');
  const reviewCountProps = getPropertyValues(obs, 'reviewCount');

  const ratingCountValid = ratingCountProps.some((p) => {
    if (p.valueKind === 'nested') return false;
    const raw = p.boundedValue !== null ? String(p.boundedValue).trim() : '';
    return raw !== '' && NON_NEGATIVE_INT.test(raw);
  });
  const reviewCountValid = reviewCountProps.some((p) => {
    if (p.valueKind === 'nested') return false;
    const raw = p.boundedValue !== null ? String(p.boundedValue).trim() : '';
    return raw !== '' && NON_NEGATIVE_INT.test(raw);
  });

  if (ratingCountValid || reviewCountValid) {
    hasValidCount = true;
  }

  // Validate each supplied ratingCount (scalar only; nested handled separately)
  for (const p of ratingCountProps) {
    if (p.valueKind === 'nested') {
      if (!p.nestedEntityId) {
        partial = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'rating-count-nested-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: 'ratingCount',
              observedValue: null,
              expected: 'non-negative integer or resolvable entity',
              severity: 'info',
              recommendation: 'The ratingCount nested-entity relationship could not be resolved from the bounded extraction.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'ratingCount nested-entity relationship is not resolvable from the current extraction.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
      continue;
    }
    const raw = p.boundedValue !== null ? String(p.boundedValue).trim() : '';
    if (!NON_NEGATIVE_INT.test(raw)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-rating-count',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'ratingCount',
            observedValue: p.boundedValue,
            expected: 'non-negative integer',
            severity: 'info',
            recommendation: 'Provide a valid non-negative integer ratingCount.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `ratingCount=${p.boundedValue ?? 'none'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  // Validate each supplied reviewCount (scalar only; nested handled separately)
  for (const p of reviewCountProps) {
    if (p.valueKind === 'nested') {
      if (!p.nestedEntityId) {
        partial = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'review-count-nested-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: 'reviewCount',
              observedValue: null,
              expected: 'non-negative integer or resolvable entity',
              severity: 'info',
              recommendation: 'The reviewCount nested-entity relationship could not be resolved from the bounded extraction.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'reviewCount nested-entity relationship is not resolvable from the current extraction.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
      continue;
    }
    const raw = p.boundedValue !== null ? String(p.boundedValue).trim() : '';
    if (!NON_NEGATIVE_INT.test(raw)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-review-count',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'reviewCount',
            observedValue: p.boundedValue,
            expected: 'non-negative integer',
            severity: 'info',
            recommendation: 'Provide a valid non-negative integer reviewCount.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `reviewCount=${p.boundedValue ?? 'none'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  // Missing both -> required-property finding
  if (ratingCountProps.length === 0 && reviewCountProps.length === 0) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-rating-counts',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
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

  return { findings, hasValidCount, partial };
}

/** Validate recommended rating boundaries (supplied invalid values only). */
function validateRatingBoundaries(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext
): Finding[] {
  const findings: Finding[] = [];
  const bounds = readRatingBounds(obs);

  if (bounds.worstRaw !== null && bounds.worstRating === null) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'invalid-worstRating',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'worstRating',
          observedValue: bounds.worstRaw,
          expected: 'numeric lower rating boundary',
          severity: 'info',
          recommendation: 'Provide a valid numeric worstRating.',
          measurementState: {
            kind: 'measured',
            evidence: { content: `worstRating=${bounds.worstRaw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }
  if (bounds.bestRaw !== null && bounds.bestRating === null) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'invalid-bestRating',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'bestRating',
          observedValue: bounds.bestRaw,
          expected: 'numeric upper rating boundary',
          severity: 'info',
          recommendation: 'Provide a valid numeric bestRating.',
          measurementState: {
            kind: 'measured',
            evidence: { content: `bestRating=${bounds.bestRaw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  return findings;
}

/** Report recommended boundaries missing (advisory only, never fail validation). */
function recommendedBoundariesMissing(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext
): Finding[] {
  const findings: Finding[] = [];
  const bounds = readRatingBounds(obs);

  if (bounds.worstRating === null && bounds.worstRaw === null) {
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
          recommendation: 'Consider adding worstRating to the employer aggregate rating.',
          measurementState: {
            kind: 'notMeasured',
            reason: 'Recommended property "worstRating" is not observed; it is advisory, not required.',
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
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'bestRating',
          observedValue: null,
          expected: 'bestRating (recommended)',
          severity: 'info',
          recommendation: 'Consider adding bestRating to the employer aggregate rating.',
          measurementState: {
            kind: 'notMeasured',
            reason: 'Recommended property "bestRating" is not observed; it is advisory, not required.',
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  return findings;
}

export const employerAggregateRatingValidator: FeatureValidator = {
  featureId: FEATURE_ID,
  applicableTypes: APPLICABLE_TYPES,
  matches: isEmployerAggregateRatingEntity,

  validate(ctx: FeatureValidationContext): GoogleFeatureResult {
    const observations = ctx.observations.filter((o) =>
      getEntityTypeNames(o).some((t) => isTypeOrEstablishedSubtype(t, 'EmployerAggregateRating', ctx.registry))
    );
    const findings: Finding[] = [];
    let partial = false;

    for (const obs of observations) {
      const entityType = firstType(obs);

      // Required: itemReviewed (Organization)
      const itemReviewedResult = validateItemReviewed(obs, ctx);
      findings.push(...itemReviewedResult.findings);
      if (itemReviewedResult.partial) partial = true;

      // Required: ratingValue
      const ratingValueRaw = textOf(obs, 'ratingValue');
      const bounds = readRatingBounds(obs);
      if (ratingValueRaw === null) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'missing-ratingValue',
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType,
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: 'ratingValue',
              observedValue: null,
              expected: 'ratingValue (numeric, fraction, or percentage)',
              severity: 'low',
              recommendation: 'Provide a ratingValue for the employer aggregate rating.',
              measurementState: {
                kind: 'measured',
                evidence: { content: 'ratingValue not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      } else {
        const ratingResult = validateRatingValue(obs, ratingValueRaw, bounds, ctx, 'ratingValue');
        findings.push(...ratingResult.findings);
      }

      // Required: at least one of ratingCount or reviewCount
      const countResult = validateCounts(obs, ctx);
      findings.push(...countResult.findings);
      if (countResult.partial) partial = true;

      // Recommended: bestRating/worstRating invalid supplied values
      findings.push(...validateRatingBoundaries(obs, ctx));

      // Recommended: bestRating/worstRating missing (advisory only)
      findings.push(...recommendedBoundariesMissing(obs, ctx));

      // Employer-rating eligibility limitations (notMeasured, informational)
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'employer-rating-eligibility-not-measured',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType,
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'EmployerAggregateRating',
            observedValue: null,
            expected: 'genuine user ratings, visible availability, and accurate aggregate calculation confirmed externally',
            severity: 'info',
            recommendation:
              'No action; whether ratings are genuinely submitted by users, hosted on the website, submittable by users, accurately calculated, visibly available, or refer to one specific hiring organization cannot be established from structured data alone.',
            measurementState: {
              kind: 'notMeasured',
              reason:
                'Employer rating eligibility conditions cannot be verified from static structured data; technical validation is separate from Google Search eligibility.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }

    return {
      featureId: FEATURE_ID,
      status: computeStatus(findings, partial),
      label: 'Google documented technical checks passed',
      findings,
    };
  },
};
