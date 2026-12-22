/**
 * Google Product Snippet feature validator (Phase 5B.2.2).
 *
 * Supports Product entities intended for product snippet experiences.
 *
 * Current documented requirements:
 * 1. Product.name is required.
 * 2. At least one of the following must be present: review, aggregateRating, offers.
 *
 * Product snippets accept: Offer, AggregateOffer.
 *
 * Nested Offer:
 * - price or priceSpecification.price is required.
 * - price must be a valid numeric value.
 * - Zero price is permitted for a free product.
 * - priceCurrency or priceSpecification.priceCurrency is recommended.
 * - priceValidUntil is checked only when supplied.
 *
 * AggregateOffer:
 * - lowPrice is required.
 * - priceCurrency is required.
 * - Validate numeric values.
 * - Preserve multiple offers/values where present.
 * - Do not use AggregateOffer to represent Product variants.
 *
 * Alternative property logic:
 * - review, aggregateRating, offers are valid alternatives.
 * - Missing all three is a confirmed documented requirement failure.
 * - Missing recommended properties produces informational findings only.
 * - Do not generate multiple redundant missing-property errors for one alternative group.
 *
 * Documentation:
 * https://developers.google.com/search/docs/appearance/structured-data/product-snippet
 * Verification date: 2026-12-07.
 */

import type { CrawlPageResult, StructuredDataObservation } from '@open-seo-agent-kit/crawler';
import type { Finding } from '@open-seo-agent-kit/core';
import {
  computeStatus,
  getEntityTypeNames,
  getFirstProperty,
  getPropertyValues,
  isValidNumericValue,
  makeGoogleFeatureFinding,
} from './shared.js';
import type { FeatureValidator } from './shared.js';
import type { FeatureValidationContext, GoogleFeatureResult } from '../feature-types.js';

const FEATURE_ID = 'product-snippet';

const APPLICABLE_TYPES = ['Product'];

function firstType(obs: StructuredDataObservation): string | null {
  const names = getEntityTypeNames(obs);
  return names.length ? names[0] ?? null : null;
}

/** Parse a numeric price from a bounded value, preserving the raw text. */
function parsePrice(raw: string | null): { value: number | null; raw: string | null } {
  if (raw === null || raw.trim() === '') return { value: null, raw };
  const n = Number(raw.trim());
  return { value: Number.isFinite(n) ? n : null, raw };
}

/** Resolve price and currency from an Offer or AggregateOffer observation. */
function readPrice(
  obs: StructuredDataObservation,
  priceProp: string,
  currencyProp: string
): { price: { value: number | null; raw: string | null }; currency: string | null } {
  const priceP = getFirstProperty(obs, priceProp);
  const currencyP = getFirstProperty(obs, currencyProp);
  return {
    price: parsePrice(priceP ? priceP.boundedValue : null),
    currency: currencyP && currencyP.boundedValue !== null ? String(currencyP.boundedValue) : null,
  };
}

/** Validate a nested Offer (or AggregateOffer) entity. */
function validateOfferEntity(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const findings: Finding[] = [];
  const types = getEntityTypeNames(obs);
  const isAggregate = types.includes('AggregateOffer');

  if (isAggregate) {
    // AggregateOffer: lowPrice required, priceCurrency required.
    const lowPriceP = getFirstProperty(obs, 'lowPrice');
    const lowPrice = parsePrice(lowPriceP ? lowPriceP.boundedValue : null);
    if (lowPrice.value === null) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-aggregate-offer-lowprice',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'lowPrice',
            observedValue: lowPrice.raw,
            expected: 'lowPrice (numeric)',
            severity: 'low',
            recommendation: 'Provide a numeric lowPrice for the AggregateOffer.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `lowPrice=${lowPrice.raw ?? 'none'}`,
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }

    const currencyP = getFirstProperty(obs, 'priceCurrency');
    const currency = currencyP && currencyP.boundedValue !== null ? String(currencyP.boundedValue) : null;
    if (!currency) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-aggregate-offer-pricecurrency',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'priceCurrency',
            observedValue: null,
            expected: 'priceCurrency (ISO 4217 three-letter code)',
            severity: 'low',
            recommendation: 'Provide priceCurrency for the AggregateOffer.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: 'priceCurrency not observed',
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
    return findings;
  }

  // Plain Offer: price required (zero permitted), currency recommended.
  let { price, currency } = readPrice(obs, 'price', 'priceCurrency');
  // priceSpecification.price / priceSpecification.priceCurrency as fallback.
  if (price.value === null) {
    const specPriceP = getFirstProperty(obs, 'priceSpecification.price');
    if (specPriceP) price = parsePrice(specPriceP.boundedValue);
  }
  if (currency === null) {
    const specCurrencyP = getFirstProperty(obs, 'priceSpecification.priceCurrency');
    if (specCurrencyP && specCurrencyP.boundedValue !== null) currency = String(specCurrencyP.boundedValue);
  }

  if (price.value === null) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-offer-price',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'price',
          observedValue: price.raw,
          expected: 'price (numeric) or priceSpecification.price',
          severity: 'low',
          recommendation:
            'Provide a valid numeric price for the Offer. Zero price is permitted for a free product.',
          measurementState: {
            kind: 'measured',
            evidence: {
              content: `price=${price.raw ?? 'none'}`,
              sourceUrl: ctx.page.finalUrl,
              retrievedAt: new Date(),
            },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  if (!currency) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-offer-price-currency',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'priceCurrency',
          observedValue: null,
          expected: 'priceCurrency',
          severity: 'info',
          recommendation: 'Consider adding priceCurrency to the Offer.',
          measurementState: {
            kind: 'notMeasured',
            reason: 'Recommended property "priceCurrency" is not observed; it is advisory, not required.',
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  // priceValidUntil checked only when supplied.
  const priceValidUntil = getFirstProperty(obs, 'priceValidUntil');
  if (priceValidUntil && priceValidUntil.boundedValue !== null) {
    const value = String(priceValidUntil.boundedValue);
    if (!/^\d{4}-\d{2}-\d{2}/.test(value)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-price-valid-until',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'priceValidUntil',
            observedValue: value,
            expected: 'ISO 8601 date',
            severity: 'info',
            recommendation: 'priceValidUntil should be an ISO 8601 date value or omitted.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `priceValidUntil=${value}`,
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

  return findings;
}

/** Resolve all `offers`/`aggregateOffer` values and validate the resulting Offer entities. */
function validateOffers(product: StructuredDataObservation, ctx: FeatureValidationContext): {
  findings: Finding[];
  resolvedAny: boolean;
  partial: boolean;
} {
  const findings: Finding[] = [];
  let resolvedAny = false;
  let partial = false;

  const offerProps = [...getPropertyValues(product, 'offers'), ...getPropertyValues(product, 'aggregateOffer')];

  for (const prop of offerProps) {
    if (prop.valueKind === 'nested' && prop.nestedEntityId) {
      const offer = ctx.byId.get(prop.nestedEntityId);
      if (!offer) {
        partial = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'offer-nested-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: product.format,
              entityType: firstType(product),
              entityId: product.id,
              graphScope: product.graphScope,
              propertyPath: 'offers',
              observedValue: null,
              expected: 'Offer or AggregateOffer entity',
              severity: 'info',
              recommendation:
                'The offers nested-entity relationship could not be resolved from the bounded extraction.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'Offers nested-entity relationship is not resolvable from the current extraction.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
        continue;
      }
      resolvedAny = true;
      findings.push(...validateOfferEntity(offer, ctx));
    } else if (prop.valueKind === 'url' || prop.valueKind === 'string') {
      // Inline offer URL/string: presence counts, but price cannot be validated.
      resolvedAny = true;
    }
  }

  return { findings, resolvedAny, partial };
}

/** Missing-all-alternatives check. */
function checkAlternatives(product: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const present = new Set(product.propertyNames);
  if (present.has('review') || present.has('aggregateRating') || present.has('offers') || present.has('aggregateOffer')) {
    return [];
  }
  return [
    makeGoogleFeatureFinding(
      {
        featureId: FEATURE_ID,
        ruleId: 'missing-alternative-property',
        pageUrl: ctx.page.finalUrl,
        format: product.format,
        entityType: firstType(product),
        entityId: product.id,
        graphScope: product.graphScope,
        propertyPath: 'review|aggregateRating|offers',
        observedValue: null,
        expected: 'at least one of review, aggregateRating, offers',
        severity: 'low',
        recommendation:
          'Provide at least one of: review, aggregateRating, or offers for Product Snippet eligibility.',
        measurementState: {
          kind: 'measured',
          evidence: {
            content: 'No alternative properties (review, aggregateRating, offers) observed',
            sourceUrl: ctx.page.finalUrl,
            retrievedAt: new Date(),
          },
        },
      },
      ctx.page as unknown as CrawlPageResult
    ),
  ];
}

export const productSnippetValidator: FeatureValidator = {
  featureId: FEATURE_ID,
  applicableTypes: APPLICABLE_TYPES,

  validate(ctx: FeatureValidationContext): GoogleFeatureResult {
    const observations = ctx.observations.filter((o) => APPLICABLE_TYPES.some((t) => o.types.includes(t)));
    const findings: Finding[] = [];
    let partial = false;

    for (const product of observations) {
      // Product.name is required for the product snippet.
      const nameP = getFirstProperty(product, 'name');
      if (!nameP || (nameP.boundedValue ?? '') === '') {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'missing-product-name',
              pageUrl: ctx.page.finalUrl,
              format: product.format,
              entityType: firstType(product),
              entityId: product.id,
              graphScope: product.graphScope,
              propertyPath: 'name',
              observedValue: null,
              expected: 'name',
              severity: 'low',
              recommendation: 'Provide a name for the Product entity.',
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: 'name not observed',
                  sourceUrl: ctx.page.finalUrl,
                  retrievedAt: new Date(),
                },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }

      findings.push(...checkAlternatives(product, ctx));

      const offerResult = validateOffers(product, ctx);
      findings.push(...offerResult.findings);
      if (offerResult.partial) partial = true;

      // Review is a recognized alternative, but the standalone Review Snippet
      // validator is out of scope for this phase.
      if (product.propertyNames.includes('review')) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'review-not-fully-validated',
              pageUrl: ctx.page.finalUrl,
              format: product.format,
              entityType: firstType(product),
              entityId: product.id,
              graphScope: product.graphScope,
              propertyPath: 'review',
              observedValue: null,
              expected: 'Review (recognized as alternative)',
              severity: 'info',
              recommendation:
                'Review is recognized as a valid alternative. Full Review Snippet validation is not implemented in this phase.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'Review-specific requirements cannot be verified by this phase.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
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
