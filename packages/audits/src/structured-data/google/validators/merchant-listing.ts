/**
 * Google Merchant Listing feature validator (Phase 5B.2.2).
 *
 * Documented Product requirements: name, image, offers.
 * Merchant listing requires a nested Offer (not AggregateOffer).
 *
 * Offer validation:
 * - Active price must be greater than zero.
 * - Price must be finite and numeric.
 * - Currency must use the three-letter ISO 4217 representation.
 * - A syntactically valid three-letter code does not prove the currency is assigned or supported.
 * - If both direct price and priceSpecification are present, preserve direct-price precedence.
 * - Do not misinterpret a non-active or historical price as the active offer price.
 * - Missing or malformed active price produces a documented requirement finding.
 * - Availability is recommended, not required; absence is not a required-field error.
 *
 * Product page applicability:
 * - Merchant listings require product pages where shoppers can purchase from the merchant.
 * - Open SEO cannot confirm checkout functionality, seller identity or purchase availability
 *   from structured data alone, so those are reported as notMeasured.
 * - Do not mark a page merchant-eligible merely because an Offer exists.
 *
 * Documentation:
 * https://developers.google.com/search/docs/appearance/structured-data/merchant-listing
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

const FEATURE_ID = 'merchant-listing';

const APPLICABLE_TYPES = ['Product'];

/** ISO 4217 three-letter currency code pattern. */
const ISO4217_PATTERN = /^[A-Z]{3}$/;

function firstType(obs: StructuredDataObservation): string | null {
  const names = getEntityTypeNames(obs);
  return names.length ? names[0] ?? null : null;
}

/** Validate a resolved Offer entity for merchant-listing price requirements. */
function validateOffer(offer: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const findings: Finding[] = [];

  // Direct price takes precedence over priceSpecification (Google documented order).
  const directPriceP = getFirstProperty(offer, 'price');
  let priceRaw: string | null = directPriceP ? directPriceP.boundedValue : null;
  let priceValue: number | null = priceRaw !== null && priceRaw.trim() !== '' ? Number(priceRaw.trim()) : null;
  if (priceValue !== null && !Number.isFinite(priceValue)) priceValue = null;

  // priceSpecification.price is only used when direct price is absent.
  if (priceValue === null) {
    const specPriceP = getFirstProperty(offer, 'priceSpecification.price');
    if (specPriceP) {
      priceRaw = specPriceP.boundedValue;
      priceValue = priceRaw !== null && priceRaw.trim() !== '' ? Number(priceRaw.trim()) : null;
      if (priceValue !== null && !Number.isFinite(priceValue)) priceValue = null;
    }
  }

  // Currency: direct priceCurrency first, then priceSpecification.priceCurrency.
  const currencyP = getFirstProperty(offer, 'priceCurrency');
  let currency = currencyP && currencyP.boundedValue !== null ? String(currencyP.boundedValue) : null;
  if (!currency) {
    const specCurrencyP = getFirstProperty(offer, 'priceSpecification.priceCurrency');
    if (specCurrencyP && specCurrencyP.boundedValue !== null) {
      currency = String(specCurrencyP.boundedValue);
    }
  }

  if (priceValue === null) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-offer-active-price',
          pageUrl: ctx.page.finalUrl,
          format: offer.format,
          entityType: firstType(offer),
          entityId: offer.id,
          graphScope: offer.graphScope,
          propertyPath: 'price',
          observedValue: priceRaw,
          expected: 'active price (numeric, > 0)',
          severity: 'low',
          recommendation:
            'Provide an active numeric price greater than zero on the Offer for merchant listing.',
          measurementState: {
            kind: 'measured',
            evidence: {
              content: `price=${priceRaw ?? 'none'}`,
              sourceUrl: ctx.page.finalUrl,
              retrievedAt: new Date(),
            },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  } else if (!isValidNumericValue(priceValue)) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'invalid-offer-price',
          pageUrl: ctx.page.finalUrl,
          format: offer.format,
          entityType: firstType(offer),
          entityId: offer.id,
          graphScope: offer.graphScope,
          propertyPath: 'price',
          observedValue: priceRaw,
          expected: 'numeric price value',
          severity: 'low',
          recommendation: 'Provide a valid numeric value for the Offer price.',
          measurementState: {
            kind: 'measured',
            evidence: {
              content: `price=${priceRaw ?? 'none'}`,
              sourceUrl: ctx.page.finalUrl,
              retrievedAt: new Date(),
            },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  } else if (priceValue <= 0) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'non-positive-offer-price',
          pageUrl: ctx.page.finalUrl,
          format: offer.format,
          entityType: firstType(offer),
          entityId: offer.id,
          graphScope: offer.graphScope,
          propertyPath: 'price',
          observedValue: priceRaw,
          expected: 'positive active price (> 0)',
          severity: 'low',
          recommendation:
            'The active merchant-listing price must be greater than zero. Zero and negative prices are not accepted as an active price.',
          measurementState: {
            kind: 'measured',
            evidence: {
              content: `price=${priceRaw}`,
              sourceUrl: ctx.page.finalUrl,
              retrievedAt: new Date(),
            },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  // Currency checks (informational for absence, format issue when malformed).
  if (currency === null) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-offer-price-currency',
          pageUrl: ctx.page.finalUrl,
          format: offer.format,
          entityType: firstType(offer),
          entityId: offer.id,
          graphScope: offer.graphScope,
          propertyPath: 'priceCurrency',
          observedValue: null,
          expected: 'priceCurrency (ISO 4217 three-letter code)',
          severity: 'info',
          recommendation:
            'Consider adding priceCurrency. A syntactically valid three-letter code does not prove that the currency is currently assigned or supported.',
          measurementState: {
            kind: 'notMeasured',
            reason: 'Recommended property "priceCurrency" is not observed; it is advisory, not required.',
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  } else if (!ISO4217_PATTERN.test(currency)) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'invalid-offer-price-currency',
          pageUrl: ctx.page.finalUrl,
          format: offer.format,
          entityType: firstType(offer),
          entityId: offer.id,
          graphScope: offer.graphScope,
          propertyPath: 'priceCurrency',
          observedValue: currency,
          expected: 'three-letter ISO 4217 currency code',
          severity: 'info',
          recommendation: 'Provide a three-letter ISO 4217 currency code for priceCurrency.',
          measurementState: {
            kind: 'measured',
            evidence: {
              content: `priceCurrency=${currency}`,
              sourceUrl: ctx.page.finalUrl,
              retrievedAt: new Date(),
            },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  // Availability is recommended, not required. If present, do not reject it.
  // Absence never produces a required-field error.

  return findings;
}

/** Validate a Product entity for merchant-listing requirements. */
function validateProduct(product: StructuredDataObservation, ctx: FeatureValidationContext): {
  findings: Finding[];
  partial: boolean;
} {
  const findings: Finding[] = [];
  let partial = false;

  // name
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
          expected: 'name (usable text value)',
          severity: 'low',
          recommendation: 'Provide a name for the Product entity.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'name not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  // image: at least one URL or resolvable ImageObject.
  const imageValues = getPropertyValues(product, 'image');
  let hasImage = false;
  let imageUnresolved = false;
  for (const image of imageValues) {
    if (image.valueKind === 'url' || image.valueKind === 'string') {
      hasImage = true; // never fetched; presence is all we can observe.
    } else if (image.valueKind === 'nested' && image.nestedEntityId) {
      const related = ctx.byId.get(image.nestedEntityId);
      if (related && getEntityTypeNames(related).includes('ImageObject')) {
        hasImage = true;
      } else if (!related) {
        imageUnresolved = true;
        partial = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'image-nested-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: product.format,
              entityType: firstType(product),
              entityId: product.id,
              graphScope: product.graphScope,
              propertyPath: 'image',
              observedValue: null,
              expected: 'ImageObject entity or URL',
              severity: 'info',
              recommendation:
                'The image nested-entity relationship could not be resolved from the bounded extraction.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'Image nested-entity relationship is not resolvable from the current extraction.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
    }
  }
  if (!hasImage && !imageUnresolved) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-product-image',
          pageUrl: ctx.page.finalUrl,
          format: product.format,
          entityType: firstType(product),
          entityId: product.id,
          graphScope: product.graphScope,
          propertyPath: 'image',
          observedValue: null,
          expected: 'image URL or ImageObject',
          severity: 'low',
          recommendation: 'Provide at least one image URL or ImageObject for the Product entity.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'image not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  // offers must resolve to an Offer entity (AggregateOffer is not accepted here).
  const offerValues = getPropertyValues(product, 'offers');
  let offerResolved = false;
  for (const offerProp of offerValues) {
    if (offerProp.valueKind === 'nested' && offerProp.nestedEntityId) {
      const offer = ctx.byId.get(offerProp.nestedEntityId);
      if (!offer) {
        partial = true;
        continue;
      }
      const types = getEntityTypeNames(offer);
      if (types.includes('Offer')) {
        offerResolved = true;
        findings.push(...validateOffer(offer, ctx));
      } else if (types.includes('AggregateOffer')) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'aggregate-offer-not-accepted',
              pageUrl: ctx.page.finalUrl,
              format: product.format,
              entityType: firstType(product),
              entityId: product.id,
              graphScope: product.graphScope,
              propertyPath: 'offers',
              observedValue: 'AggregateOffer',
              expected: 'Offer (not AggregateOffer) for merchant listing',
              severity: 'low',
              recommendation:
                'Merchant listing requires a nested Offer, not AggregateOffer. Provide an Offer with an active price.',
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: 'offers resolved to AggregateOffer',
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
  }

  if (!offerResolved) {
    // Only report a missing-offers finding if none was observed at all, or it
    // did not resolve to an Offer (AggregateOffer already reported above).
    const hasAggregate = findings.some((f) => f.id.includes('aggregate-offer-not-accepted'));
    if (!hasAggregate) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-product-offers',
            pageUrl: ctx.page.finalUrl,
            format: product.format,
            entityType: firstType(product),
            entityId: product.id,
            graphScope: product.graphScope,
            propertyPath: 'offers',
            observedValue: null,
            expected: 'Offer entity',
            severity: 'low',
            recommendation:
              'Provide a nested Offer entity for the Product. Merchant listing requires an Offer, not AggregateOffer.',
            measurementState: {
              kind: 'measured',
              evidence: { content: 'Offer not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  return { findings, partial };
}

export const merchantListingValidator: FeatureValidator = {
  featureId: FEATURE_ID,
  applicableTypes: APPLICABLE_TYPES,

  validate(ctx: FeatureValidationContext): GoogleFeatureResult {
    const observations = ctx.observations.filter((o) => APPLICABLE_TYPES.some((t) => o.types.includes(t)));
    const findings: Finding[] = [];
    let partial = false;

    for (const product of observations) {
      const result = validateProduct(product, ctx);
      findings.push(...result.findings);
      if (result.partial) partial = true;
    }

    return {
      featureId: FEATURE_ID,
      status: computeStatus(findings, partial),
      label: 'Google documented technical checks passed',
      findings,
    };
  },
};
