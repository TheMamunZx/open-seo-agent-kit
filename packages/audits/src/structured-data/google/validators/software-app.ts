/**
 * Google SoftwareApplication feature validator (Phase 5B.2.12).
 *
 * Documentation:
 * https://developers.google.com/search/docs/appearance/structured-data/software-app
 *
 * Supports:
 *   - SoftwareApplication, MobileApplication, WebApplication (and active Schema.org
 *     subtypes confirmed by registry ancestry)
 *   - VideoGame only when co-typed with SoftwareApplication or MobileApplication
 *     (Google shows no Software App rich result for a standalone VideoGame)
 *
 * Required (per Google):
 *   - name (non-empty)
 *   - offers.price (Offer with a non-negative numeric price; zero = free app)
 *   - at least one of aggregateRating or review
 *
 * Recommended (advisory only, never fail validation):
 *   - applicationCategory (validated against Google's documented values)
 *   - operatingSystem (non-empty text, multiple supported)
 *   - offers.priceCurrency (recommended when price > 0)
 *
 * Rating/review integration: nested AggregateRating/Review entities are validated
 * by the registered Review Snippet validator through the shared engine. This
 * validator only checks presence and reports unresolved references, so no
 * Review/AggregateRating findings are duplicated here.
 *
 * Everything is derived from bounded structured-data observations. Offers, app
 * stores, review pages and external URLs are never fetched. Technical validation
 * is kept separate from actual Google Search eligibility.
 */

import type { CrawlPageResult, StructuredDataObservation } from '@open-seo-agent-kit/crawler';
import type { Finding, MeasurementState } from '@open-seo-agent-kit/core';
import {
  computeStatus,
  getEntityTypeNames,
  getPropertyValues,
  makeGoogleFeatureFinding,
} from './shared.js';
import type { FeatureValidator } from './shared.js';
import type { FeatureValidationContext, GoogleFeatureResult } from '../feature-types.js';
import type { VocabularyRegistry } from '../../vocabulary/registry.js';

const FEATURE_ID = 'software-app';

const APPLICABLE_TYPES = ['SoftwareApplication', 'MobileApplication', 'WebApplication'];

/** Google's documented applicationCategory values. */
const DOCUMENTED_APPLICATION_CATEGORIES = new Set([
  'GameApplication',
  'SocialNetworkingApplication',
  'TravelApplication',
  'ShoppingApplication',
  'SportsApplication',
  'LifestyleApplication',
  'BusinessApplication',
  'DesignApplication',
  'DeveloperApplication',
  'DriverApplication',
  'EducationalApplication',
  'HealthApplication',
  'FinanceApplication',
  'SecurityApplication',
  'BrowserApplication',
  'CommunicationApplication',
  'DesktopEnhancementApplication',
  'EntertainmentApplication',
  'MultimediaApplication',
  'HomeApplication',
  'UtilitiesApplication',
  'ReferenceApplication',
]);

/** ISO 4217 three-letter currency code pattern. */
const ISO4217_PATTERN = /^[A-Z]{3}$/;

/** Strict decimal (dot separator only; no comma, hex or scientific notation). */
const STRICT_DECIMAL = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

function firstType(obs: StructuredDataObservation): string | null {
  const names = getEntityTypeNames(obs);
  return names.length ? names[0] ?? null : null;
}

/** Normalize a Schema.org term value (full URL or schema: prefix) preserving case. */
function localTerm(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/schema\.org\//i, '')
    .replace(/^schema:/i, '');
}

/** Read the first non-empty bounded value for a property as trimmed text, or null. */
function textOf(obs: StructuredDataObservation, name: string): string | null {
  for (const p of getPropertyValues(obs, name)) {
    if (p.boundedValue === null) continue;
    const v = String(p.boundedValue).trim();
    if (v !== '') return v;
  }
  return null;
}

/** True if typeName equals target or is reliably established as its active subtype. */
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
 * True when an observation is a SoftwareApplication-like entity.
 *
 * VideoGame inherits from SoftwareApplication in Schema.org, so a standalone
 * VideoGame would match a naive subtype check. Google shows no Software App rich
 * result for a VideoGame-only entity, so VideoGame is excluded unless the entity
 * is also explicitly typed SoftwareApplication or MobileApplication.
 * GameApplication is an applicationCategory value, not a type, and is never matched.
 */
function isSoftwareAppEntity(obs: StructuredDataObservation, registry: VocabularyRegistry): boolean {
  const types = getEntityTypeNames(obs);
  return types.some(
    (t) => t !== 'VideoGame' && isTypeOrEstablishedSubtype(t, 'SoftwareApplication', registry)
  );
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
  if (target.format !== owner.format || target.graphScope !== owner.graphScope) return undefined;
  return target;
}

/** True when an observation is an Offer (or established active subtype such as AggregateOffer). */
function isOfferEntity(obs: StructuredDataObservation, registry: VocabularyRegistry): boolean {
  const types = getEntityTypeNames(obs);
  return types.some((t) => isTypeOrEstablishedSubtype(t, 'Offer', registry));
}

/** Strictly parse a non-negative numeric price, returning null when invalid. */
function parsePrice(raw: string | null): number | null {
  if (raw === null) return null;
  const trimmed = raw.trim();
  if (trimmed === '') return null;
  if (!STRICT_DECIMAL.test(trimmed)) return null;
  const n = Number(trimmed);
  if (!Number.isFinite(n)) return null;
  if (n < 0) return null;
  return n;
}

/** Compact finding builder preserving conventions of makeGoogleFeatureFinding. */
function mk(
  ctx: FeatureValidationContext,
  obs: StructuredDataObservation,
  opts: {
    ruleId: string;
    propertyPath: string | null;
    observedValue: string | null;
    expected: string | null;
    severity: Finding['severity'];
    recommendation: string;
    measurementState: MeasurementState;
    entityType?: string | null;
    entityId?: string | null;
    graphScope?: string | null;
    format?: string;
  }
): Finding {
  return makeGoogleFeatureFinding(
    {
      featureId: FEATURE_ID,
      ruleId: opts.ruleId,
      pageUrl: ctx.page.finalUrl,
      format: opts.format ?? obs.format,
      entityType: opts.entityType !== undefined ? opts.entityType : firstType(obs),
      entityId: opts.entityId !== undefined ? opts.entityId : obs.id,
      graphScope: opts.graphScope !== undefined ? opts.graphScope : obs.graphScope,
      propertyPath: opts.propertyPath,
      observedValue: opts.observedValue,
      expected: opts.expected,
      severity: opts.severity,
      recommendation: opts.recommendation,
      measurementState: opts.measurementState,
    },
    ctx.page as unknown as CrawlPageResult
  );
}

function measured(content: string, ctx: FeatureValidationContext): MeasurementState {
  return {
    kind: 'measured',
    evidence: { content, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
  };
}

/** Validate the required name property. */
function validateName(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const name = textOf(obs, 'name');
  if (name !== null) return [];
  return [
    mk(ctx, obs, {
      ruleId: 'missing-name',
      propertyPath: 'name',
      observedValue: null,
      expected: 'name (non-empty text)',
      severity: 'low',
      recommendation: 'Provide a non-empty name for the SoftwareApplication.',
      measurementState: measured('name not observed or empty', ctx),
    }),
  ];
}

/** Validate a single resolved Offer entity (price required, currency recommended). */
function validateOfferEntity(offer: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const findings: Finding[] = [];

  // Google requires offers.price specifically (Offer.price). priceSpecification.price
  // and AggregateOffer.lowPrice are valid Schema.org but are NOT documented
  // substitutes, so they never satisfy the required property.
  const priceP = getPropertyValues(offer, 'price')[0];
  const priceRaw: string | null = priceP ? priceP.boundedValue : null;
  const price = parsePrice(priceRaw);

  // Informational observation when only an unsupported price representation exists.
  const altPrice = (() => {
    const specP = getPropertyValues(offer, 'priceSpecification.price')[0];
    if (specP && specP.boundedValue !== null) return { prop: 'priceSpecification.price', raw: specP.boundedValue };
    const lowP = getPropertyValues(offer, 'lowPrice')[0];
    if (lowP && lowP.boundedValue !== null) return { prop: 'lowPrice', raw: lowP.boundedValue };
    return null;
  })();
  if ((priceRaw === null || priceRaw.trim() === '') && altPrice) {
    findings.push(
      mk(ctx, offer, {
        ruleId: 'price-alternative-not-google-supported',
        propertyPath: `offers.${altPrice.prop}`,
        observedValue: altPrice.raw,
        expected: 'offers.price (Offer.price)',
        severity: 'info',
        recommendation:
          'Google requires offers.price. priceSpecification.price and AggregateOffer.lowPrice are valid Schema.org but are not documented substitutes for the Software App rich result.',
        measurementState: measured(`${altPrice.prop}=${altPrice.raw}`, ctx),
      })
    );
  }

  if (priceRaw === null || priceRaw.trim() === '') {
    findings.push(
      mk(ctx, offer, {
        ruleId: 'missing-offer-price',
        propertyPath: 'offers.price',
        observedValue: priceRaw,
        expected: 'price (non-negative numeric; zero = free)',
        severity: 'low',
        recommendation: 'Provide a numeric price for the Offer. Zero is valid for a free app.',
        measurementState: measured('price not observed', ctx),
      })
    );
  } else if (price === null) {
    findings.push(
      mk(ctx, offer, {
        ruleId: 'invalid-offer-price',
        propertyPath: 'offers.price',
        observedValue: priceRaw,
        expected: 'non-negative numeric price (dot separator)',
        severity: 'low',
        recommendation:
          'Provide a valid non-negative numeric price. Comma-formatted, negative and non-finite values are not accepted.',
        measurementState: measured(`price=${priceRaw}`, ctx),
      })
    );
  }

  // Currency: recommended when price > 0; syntax validated whenever supplied.
  const currencyP = getPropertyValues(offer, 'priceCurrency')[0] ?? getPropertyValues(offer, 'priceSpecification.priceCurrency')[0];
  const currency = currencyP && currencyP.boundedValue !== null ? String(currencyP.boundedValue).trim() : null;

  if (currency === null) {
    if (price !== null && price > 0) {
      findings.push(
        mk(ctx, offer, {
          ruleId: 'missing-offer-price-currency',
          propertyPath: 'offers.priceCurrency',
          observedValue: null,
          expected: 'priceCurrency (ISO 4217 three-letter code)',
          severity: 'info',
          recommendation: 'Consider adding priceCurrency for a paid app.',
          measurementState: {
            kind: 'notMeasured',
            reason: 'Recommended property "priceCurrency" is not observed; it is advisory, not required.',
          },
        })
      );
    }
  } else if (!ISO4217_PATTERN.test(currency)) {
    findings.push(
      mk(ctx, offer, {
        ruleId: 'invalid-offer-price-currency',
        propertyPath: 'offers.priceCurrency',
        observedValue: currency,
        expected: 'three-letter ISO 4217 currency code',
        severity: 'info',
        recommendation: 'Provide a three-letter ISO 4217 currency code for priceCurrency.',
        measurementState: measured(`priceCurrency=${currency}`, ctx),
      })
    );
  }

  return findings;
}

/** Validate offers.price (required Offer with a price). */
function validateOffers(
  app: StructuredDataObservation,
  ctx: FeatureValidationContext
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;

  const offerProps = getPropertyValues(app, 'offers');
  if (offerProps.length === 0) {
    findings.push(
      mk(ctx, app, {
        ruleId: 'missing-offers',
        propertyPath: 'offers',
        observedValue: null,
        expected: 'offers (Offer with price)',
        severity: 'low',
        recommendation: 'Provide an Offer with a price for the SoftwareApplication.',
        measurementState: measured('offers not observed', ctx),
      })
    );
    return { findings, partial };
  }

  for (const prop of offerProps) {
    if (prop.valueKind !== 'nested') {
      findings.push(
        mk(ctx, app, {
          ruleId: 'offer-not-entity',
          propertyPath: 'offers',
          observedValue: prop.boundedValue,
          expected: 'Offer entity',
          severity: 'info',
          recommendation: 'Represent offers as a nested Offer entity so its price can be validated.',
          measurementState: {
            kind: 'notMeasured',
            reason: 'offers is not a resolvable entity; Offer.price cannot be validated.',
          },
        })
      );
      continue;
    }

    const offer = resolveInScope(app, prop.nestedEntityId, ctx);
    if (!offer) {
      partial = true;
      findings.push(
        mk(ctx, app, {
          ruleId: 'offer-nested-unresolvable',
          propertyPath: 'offers',
          observedValue: null,
          expected: 'resolvable Offer entity',
          severity: 'info',
          recommendation:
            'The offers nested-entity relationship could not be resolved from the bounded extraction.',
          measurementState: {
            kind: 'notMeasured',
            reason: 'offers nested-entity relationship is not resolvable from the current extraction.',
          },
        })
      );
      continue;
    }

    if (!isOfferEntity(offer, ctx.registry)) {
      findings.push(
        mk(ctx, offer, {
          ruleId: 'offer-unexpected-type',
          propertyPath: 'offers',
          observedValue: getEntityTypeNames(offer).join(', ') || 'none',
          expected: 'Offer',
          severity: 'low',
          recommendation: 'Use an Offer entity (or established active Offer subtype) for offers.',
          measurementState: measured(`offers types=${getEntityTypeNames(offer).join(', ') || 'none'}`, ctx),
        })
      );
      continue;
    }

    findings.push(...validateOfferEntity(offer, ctx));
  }

  return { findings, partial };
}

/** Validate that at least one of aggregateRating/review is present, reporting unresolved refs. */
function validateRatingOrReview(
  app: StructuredDataObservation,
  ctx: FeatureValidationContext
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;

  const present = new Set(app.propertyNames);
  const hasRating = present.has('aggregateRating');
  const hasReview = present.has('review');

  if (!hasRating && !hasReview) {
    findings.push(
      mk(ctx, app, {
        ruleId: 'missing-rating-or-review',
        propertyPath: 'aggregateRating|review',
        observedValue: null,
        expected: 'at least one of aggregateRating or review',
        severity: 'low',
        recommendation: 'Provide an aggregateRating or review for the SoftwareApplication.',
        measurementState: measured('aggregateRating and review both not observed', ctx),
      })
    );
    return { findings, partial };
  }

  // Deep validation is delegated to the registered Review Snippet validator via
  // the shared engine. Here we only report unresolved references and wrong
  // referenced entity types (no duplication of rating-value/itemReviewed checks).
  const expectedType: Record<'aggregateRating' | 'review', string> = {
    aggregateRating: 'AggregateRating',
    review: 'Review',
  };
  for (const propName of ['aggregateRating', 'review'] as const) {
    for (const prop of getPropertyValues(app, propName)) {
      if (prop.valueKind !== 'nested') continue;
      const target = resolveInScope(app, prop.nestedEntityId, ctx);
      if (!target) {
        partial = true;
        findings.push(
          mk(ctx, app, {
            ruleId: `${propName}-nested-unresolvable`,
            propertyPath: propName,
            observedValue: null,
            expected: `resolvable ${expectedType[propName]} entity`,
            severity: 'info',
            recommendation:
              `The ${propName} nested-entity relationship could not be resolved from the bounded extraction.`,
            measurementState: {
              kind: 'notMeasured',
              reason: `${propName} nested-entity relationship is not resolvable from the current extraction.`,
            },
          })
        );
        continue;
      }
      const targetTypes = getEntityTypeNames(target);
      if (!targetTypes.some((t) => isTypeOrEstablishedSubtype(t, expectedType[propName], ctx.registry))) {
        findings.push(
          mk(ctx, target, {
            ruleId: `${propName}-unexpected-type`,
            propertyPath: propName,
            observedValue: targetTypes.join(', ') || 'none',
            expected: expectedType[propName],
            severity: 'low',
            recommendation: `Use a ${expectedType[propName]} entity for ${propName}.`,
            measurementState: measured(`${propName} types=${targetTypes.join(', ') || 'none'}`, ctx),
          })
        );
      }
    }
  }

  return { findings, partial };
}

/** Validate recommended applicationCategory values (advisory). */
function validateApplicationCategory(app: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const findings: Finding[] = [];
  const props = getPropertyValues(app, 'applicationCategory');

  if (props.length === 0) {
    findings.push(
      mk(ctx, app, {
        ruleId: 'recommended-property-missing',
        propertyPath: 'applicationCategory',
        observedValue: null,
        expected: 'applicationCategory (recommended)',
        severity: 'info',
        recommendation: 'Consider adding applicationCategory using a documented value.',
        measurementState: {
          kind: 'notMeasured',
          reason: 'Recommended property "applicationCategory" is not observed; it is advisory, not required.',
        },
      })
    );
    return findings;
  }

  for (const prop of props) {
    if (prop.boundedValue === null) continue;
    for (const raw of String(prop.boundedValue).split(',')) {
      const value = localTerm(raw);
      if (value === '') continue;
      if (!DOCUMENTED_APPLICATION_CATEGORIES.has(value)) {
        findings.push(
          mk(ctx, app, {
            ruleId: 'unsupported-application-category',
            propertyPath: 'applicationCategory',
            observedValue: value,
            expected: `one of ${[...DOCUMENTED_APPLICATION_CATEGORIES].join(', ')}`,
            severity: 'info',
            recommendation: 'Use one of Google\'s documented applicationCategory values when applicable.',
            measurementState: measured(`applicationCategory=${value}`, ctx),
          })
        );
      }
    }
  }

  return findings;
}

/** Validate recommended operatingSystem values (advisory). */
function validateOperatingSystem(app: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const findings: Finding[] = [];
  const props = getPropertyValues(app, 'operatingSystem');

  if (props.length === 0) {
    findings.push(
      mk(ctx, app, {
        ruleId: 'recommended-property-missing',
        propertyPath: 'operatingSystem',
        observedValue: null,
        expected: 'operatingSystem (recommended)',
        severity: 'info',
        recommendation: 'Consider adding operatingSystem.',
        measurementState: {
          kind: 'notMeasured',
          reason: 'Recommended property "operatingSystem" is not observed; it is advisory, not required.',
        },
      })
    );
    return findings;
  }

  let sawNonEmpty = false;
  for (const prop of props) {
    const raw = prop.boundedValue !== null ? String(prop.boundedValue).trim() : '';
    for (const part of raw.split(',')) {
      if (part.trim() !== '') sawNonEmpty = true;
    }
  }
  if (!sawNonEmpty) {
    findings.push(
      mk(ctx, app, {
        ruleId: 'invalid-operating-system',
        propertyPath: 'operatingSystem',
        observedValue: null,
        expected: 'non-empty text',
        severity: 'info',
        recommendation: 'Provide a non-empty operatingSystem value or omit it.',
        measurementState: measured('operatingSystem present but empty', ctx),
      })
    );
  }

  return findings;
}

/** Report that real-world eligibility cannot be verified from markup. */
function eligibilityNotMeasured(app: StructuredDataObservation, ctx: FeatureValidationContext): Finding {
  return mk(ctx, app, {
    ruleId: 'software-app-eligibility-not-measured',
    propertyPath: 'SoftwareApplication',
    observedValue: null,
    expected: 'visible, genuine app content and accurate aggregate data confirmed externally',
    severity: 'info',
    recommendation:
      'No action; whether the app content is visible, the price is current, and ratings reflect real users cannot be verified from structured data.',
    measurementState: {
      kind: 'notMeasured',
      reason:
        'Software App eligibility conditions cannot be verified from static structured data; technical validation is separate from Google Search eligibility.',
    },
  });
}

export const softwareAppValidator: FeatureValidator = {
  featureId: FEATURE_ID,
  applicableTypes: APPLICABLE_TYPES,
  matches: isSoftwareAppEntity,

  validate(ctx: FeatureValidationContext): GoogleFeatureResult {
    const observations = ctx.observations.filter((o) => isSoftwareAppEntity(o, ctx.registry));
    const findings: Finding[] = [];
    let partial = false;

    for (const app of observations) {
      findings.push(...validateName(app, ctx));

      const offers = validateOffers(app, ctx);
      findings.push(...offers.findings);
      if (offers.partial) partial = true;

      const rating = validateRatingOrReview(app, ctx);
      findings.push(...rating.findings);
      if (rating.partial) partial = true;

      findings.push(...validateApplicationCategory(app, ctx));
      findings.push(...validateOperatingSystem(app, ctx));
      findings.push(eligibilityNotMeasured(app, ctx));
    }

    return {
      featureId: FEATURE_ID,
      status: computeStatus(findings, partial),
      label: 'Google documented technical checks passed',
      findings,
    };
  },
};
