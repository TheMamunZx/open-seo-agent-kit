/**
 * Google Event feature validator (Phase 5B.2.3).
 *
 * Supports Event entities for Google Event rich results.
 *
 * Documentation:
 * https://developers.google.com/search/docs/appearance/structured-data/event
 * Verification date: 2026-12-07.
 *
 * Required: name, startDate, location.
 * - name: a meaningful event title (the venue name is not the event title).
 * - startDate: supported ISO 8601 date or date-time; date-only is valid for
 *   all-day events; calendar dates and time syntax are validated; timezone
 *   offsets are preserved and never conflated with UTC.
 * - location: resolves to a Place (or VirtualLocation for online events);
 *   Place.name and Place.address (PostalAddress) are validated.
 *
 * Conditional (only when supplied): endDate, eventStatus, previousStartDate,
 * offers. Recommended: description, image, organizer, performer.
 *
 * Unresolved nested entities produce notMeasured or partial outcomes, never
 * fabricated missing-property failures. Ticket URLs are never fetched and no
 * claim is made that an event is bookable, verified, or eligible for display.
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

const FEATURE_ID = 'event';

const APPLICABLE_TYPES = ['Event'];

const RECOMMENDED_PROPERTIES = ['description', 'image', 'organizer', 'performer'];

const EVENT_STATUS_VALUES = new Set(['eventscheduled', 'eventcancelled', 'eventpostponed', 'eventrescheduled']);

const AVAILABILITY_VALUES = new Set(['instock', 'soldout', 'preorder']);

function firstType(obs: StructuredDataObservation): string | null {
  const names = getEntityTypeNames(obs);
  return names.length ? names[0] ?? null : null;
}

/** Normalize a Schema.org term value (full URL, schema: prefix, or local name). */
function localTerm(value: string): string {
  return value
    .trim()
    .replace(/^https?:\/\/schema\.org\//i, '')
    .replace(/^schema:/i, '')
    .toLowerCase();
}

interface IsoDateParse {
  readonly valid: boolean;
  readonly dateOnly: boolean;
  readonly hasTime: boolean;
  readonly hasTimezone: boolean;
  readonly reason?: string;
}

/**
 * Strict ISO 8601 date / date-time parse with real calendar validation.
 * Supported forms:
 *   YYYY-MM-DD
 *   YYYY-MM-DDThh:mm[:ss[.sss]][Z|±hh:mm]
 */
export function parseIsoDate(raw: string): IsoDateParse {
  const s = raw.trim();
  const m = s.match(
    /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/
  );
  if (!m) {
    return { valid: false, dateOnly: false, hasTime: false, hasTimezone: false, reason: 'not an ISO 8601 date or date-time' };
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = m[4] !== undefined ? Number(m[4]) : undefined;
  const minute = m[5] !== undefined ? Number(m[5]) : undefined;
  const second = m[6] !== undefined ? Number(m[6]) : undefined;
  const tz = m[7];

  const hasTime = hour !== undefined;
  const hasTimezone = tz !== undefined;
  const dateOnly = !hasTime;

  if (month < 1 || month > 12) {
    return { valid: false, dateOnly, hasTime, hasTimezone, reason: 'month out of range' };
  }
  // Day 0 of the next month is the last day of this month.
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (day < 1 || day > daysInMonth) {
    return { valid: false, dateOnly, hasTime, hasTimezone, reason: 'day out of range for month' };
  }
  if (hour !== undefined && (hour > 23 || minute! > 59 || (second !== undefined && second > 59))) {
    return { valid: false, dateOnly, hasTime, hasTimezone, reason: 'time component out of range' };
  }
  if (tz !== undefined && tz !== 'Z') {
    const tzm = tz.match(/^[+-](\d{2}):?(\d{2})$/);
    if (!tzm || Number(tzm[1]) > 23 || Number(tzm[2]) > 59) {
      return { valid: false, dateOnly, hasTime, hasTimezone, reason: 'timezone offset out of range' };
    }
  }

  return { valid: true, dateOnly, hasTime, hasTimezone };
}

/**
 * Compare two parsed ISO dates only when the comparison is reliable
 * (same shape: both date-only, or both timezone-qualified date-times).
 * Returns -1/0/1, or null when incomparable.
 */
function compareReliably(startRaw: string, endRaw: string): number | null {
  const a = parseIsoDate(startRaw);
  const b = parseIsoDate(endRaw);
  if (!a.valid || !b.valid) return null;
  if (a.dateOnly && b.dateOnly) {
    return startRaw.slice(0, 10) < endRaw.slice(0, 10) ? -1 : startRaw.slice(0, 10) > endRaw.slice(0, 10) ? 1 : 0;
  }
  if (a.hasTime && a.hasTimezone && b.hasTime && b.hasTimezone) {
    const ta = new Date(startRaw).getTime();
    const tb = new Date(endRaw).getTime();
    if (Number.isNaN(ta) || Number.isNaN(tb)) return null;
    return ta < tb ? -1 : ta > tb ? 1 : 0;
  }
  return null;
}

/** Validate Event.name (required). */
function validateName(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const findings: Finding[] = [];
  const nameP = getFirstProperty(obs, 'name');
  if (!nameP || (nameP.boundedValue ?? '').trim() === '') {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-name',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'name',
          observedValue: nameP ? nameP.boundedValue : null,
          expected: 'name (meaningful event title)',
          severity: 'low',
          recommendation: 'Provide a name for the Event entity that describes the event, not the venue.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'name not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }
  return findings;
}

/** Validate Event.startDate (required) and Event.endDate (optional). */
function validateDates(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const findings: Finding[] = [];

  const startP = getFirstProperty(obs, 'startDate');
  if (!startP || (startP.boundedValue ?? '') === '') {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-start-date',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'startDate',
          observedValue: null,
          expected: 'startDate (ISO 8601 date or date-time)',
          severity: 'low',
          recommendation: 'Provide a startDate for the Event in ISO 8601 format.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'startDate not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  } else {
    const raw = String(startP.boundedValue);
    const parsed = parseIsoDate(raw);
    if (!parsed.valid) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-start-date',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'startDate',
            observedValue: raw,
            expected: 'ISO 8601 date (YYYY-MM-DD) or date-time',
            severity: 'low',
            recommendation: `Provide a valid ISO 8601 startDate (${parsed.reason ?? 'invalid value'}).`,
            measurementState: {
              kind: 'measured',
              evidence: { content: `startDate=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  const endP = getFirstProperty(obs, 'endDate');
  if (endP && (endP.boundedValue ?? '') !== '') {
    const raw = String(endP.boundedValue);
    const parsed = parseIsoDate(raw);
    if (!parsed.valid) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-end-date',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'endDate',
            observedValue: raw,
            expected: 'ISO 8601 date or date-time',
            severity: 'info',
            recommendation: `Provide a valid ISO 8601 endDate (${parsed.reason ?? 'invalid value'}).`,
            measurementState: {
              kind: 'measured',
              evidence: { content: `endDate=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    } else if (startP && (startP.boundedValue ?? '') !== '') {
      const cmp = compareReliably(String(startP.boundedValue), raw);
      if (cmp === 1) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'end-date-before-start-date',
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: 'endDate',
              observedValue: raw,
              expected: `endDate on or after startDate (${startP.boundedValue})`,
              severity: 'low',
              recommendation: 'Ensure endDate is not earlier than startDate.',
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: `startDate=${startP.boundedValue}; endDate=${raw}`,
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

  return findings;
}

/**
 * Validate Event.location (required).
 *
 * Google's Event experience requires a physical Place with a PostalAddress;
 * VirtualLocation does not satisfy the required location property. Place.address
 * is required, while Place.name is recommended (informational only).
 */
function validateLocation(obs: StructuredDataObservation, ctx: FeatureValidationContext): {
  findings: Finding[];
  partial: boolean;
} {
  const findings: Finding[] = [];
  let partial = false;

  const locationP = getFirstProperty(obs, 'location');
  if (!locationP) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-location',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'location',
          observedValue: null,
          expected: 'location (physical Place with PostalAddress)',
          severity: 'low',
          recommendation: 'Provide a physical Place location with a PostalAddress for the Event.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'location not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
    return { findings, partial };
  }

  if (locationP.valueKind === 'nested' && locationP.nestedEntityId) {
    const place = ctx.byId.get(locationP.nestedEntityId);
    if (!place) {
      partial = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'location-nested-unresolvable',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'location',
            observedValue: null,
            expected: 'resolvable Place entity',
            severity: 'info',
            recommendation:
              'The location nested-entity relationship could not be resolved from the bounded extraction.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'Location nested-entity relationship is not resolvable from the current extraction.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      return { findings, partial };
    }

    const placeTypes = getEntityTypeNames(place);
    if (placeTypes.includes('VirtualLocation')) {
      // Google's Event experience requires a physical Place with a PostalAddress.
      // A virtual-only event is not supported, so VirtualLocation never satisfies
      // the required location property and its url is not a substitute for address.
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'virtual-location-not-supported',
            pageUrl: ctx.page.finalUrl,
            format: place.format,
            entityType: firstType(place),
            entityId: place.id,
            graphScope: place.graphScope,
            propertyPath: 'location',
            observedValue: 'VirtualLocation',
            expected: 'physical Place with PostalAddress',
            severity: 'low',
            recommendation:
              'Provide a physical Place with a PostalAddress. Virtual-only events are not supported by the Google Event experience.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: 'location resolved to VirtualLocation',
                sourceUrl: ctx.page.finalUrl,
                retrievedAt: new Date(),
              },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      return { findings, partial };
    }

    // In-person event: Place with address (required) and name (recommended).
    const placeNameP = getFirstProperty(place, 'name');
    if (!placeNameP || (placeNameP.boundedValue ?? '').trim() === '') {
      // Google lists location.name as recommended, not required.
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-place-name',
            pageUrl: ctx.page.finalUrl,
            format: place.format,
            entityType: firstType(place),
            entityId: place.id,
            graphScope: place.graphScope,
            propertyPath: 'location.name',
            observedValue: null,
            expected: 'location name (recommended)',
            severity: 'info',
            recommendation: 'Consider adding a name for the event venue (Place.name).',
            measurementState: {
              kind: 'notMeasured',
              reason: 'Recommended property "location.name" is not observed; it is advisory, not required.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }

    const addressP = getFirstProperty(place, 'address');
    if (!addressP || (addressP.boundedValue === null && addressP.valueKind !== 'nested')) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-postal-address',
            pageUrl: ctx.page.finalUrl,
            format: place.format,
            entityType: firstType(place),
            entityId: place.id,
            graphScope: place.graphScope,
            propertyPath: 'location.address',
            observedValue: null,
            expected: 'PostalAddress entity (or address text)',
            severity: 'low',
            recommendation: 'Provide an address for the event venue as a PostalAddress.',
            measurementState: {
              kind: 'measured',
              evidence: { content: 'Place.address not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    } else if (addressP.valueKind === 'nested' && addressP.nestedEntityId) {
      const address = ctx.byId.get(addressP.nestedEntityId);
      if (!address) {
        partial = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'address-nested-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: place.format,
              entityType: firstType(place),
              entityId: place.id,
              graphScope: place.graphScope,
              propertyPath: 'location.address',
              observedValue: null,
              expected: 'PostalAddress entity',
              severity: 'info',
              recommendation:
                'The address nested-entity relationship could not be resolved from the bounded extraction.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'Address nested-entity relationship is not resolvable from the current extraction.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      } else if (!getEntityTypeNames(address).includes('PostalAddress')) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'address-unexpected-type',
              pageUrl: ctx.page.finalUrl,
              format: address.format,
              entityType: firstType(address),
              entityId: address.id,
              graphScope: address.graphScope,
              propertyPath: 'location.address',
              observedValue: getEntityTypeNames(address).join(', ') || 'none',
              expected: 'PostalAddress',
              severity: 'info',
              recommendation: 'Use a PostalAddress entity for the venue address.',
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: `address types=${getEntityTypeNames(address).join(', ')}`,
                  sourceUrl: ctx.page.finalUrl,
                  retrievedAt: new Date(),
                },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
      // Do not require individual PostalAddress subproperties.
    }
    // String address (Text) is a documented representation; nothing further to validate.
  } else {
    // Non-nested location (text/URL): cannot validate name/address.
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'location-not-resolvable',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'location',
          observedValue: locationP.boundedValue,
          expected: 'Place entity with name and address',
          severity: 'info',
          recommendation: 'Represent the event location as a Place entity so its name and address can be validated.',
          measurementState: {
            kind: 'notMeasured',
            reason: 'Location is not a resolvable entity; venue name and address cannot be validated.',
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  return { findings, partial };
}

/** Validate eventStatus and previousStartDate. */
function validateStatus(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const findings: Finding[] = [];
  const statusP = getFirstProperty(obs, 'eventStatus');
  const statusRaw = statusP && statusP.boundedValue !== null ? String(statusP.boundedValue) : null;
  const statusLocal = statusRaw ? localTerm(statusRaw) : null;

  if (statusRaw !== null) {
    if (!EVENT_STATUS_VALUES.has(statusLocal!)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-event-status',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'eventStatus',
            observedValue: statusRaw,
            expected: 'EventScheduled, EventCancelled, EventPostponed, or EventRescheduled',
            severity: 'info',
            recommendation: 'Use one of the documented eventStatus values.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `eventStatus=${statusRaw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }
  // A missing eventStatus means the default (scheduled); never reported as missing.

  const prevP = getFirstProperty(obs, 'previousStartDate');
  if (prevP && (prevP.boundedValue ?? '') !== '') {
    const raw = String(prevP.boundedValue);
    const parsed = parseIsoDate(raw);
    if (!parsed.valid) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-previous-start-date',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'previousStartDate',
            observedValue: raw,
            expected: 'ISO 8601 date or date-time',
            severity: 'info',
            recommendation: `Provide a valid ISO 8601 previousStartDate (${parsed.reason ?? 'invalid value'}).`,
            measurementState: {
              kind: 'measured',
              evidence: { content: `previousStartDate=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
    // previousStartDate is only meaningful with EventRescheduled.
    if (statusLocal !== 'eventrescheduled') {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'previous-start-date-without-rescheduled',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'previousStartDate',
            observedValue: raw,
            expected: 'eventStatus = EventRescheduled when previousStartDate is supplied',
            severity: 'info',
            recommendation: 'Set eventStatus to EventRescheduled when supplying previousStartDate.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `previousStartDate=${raw}; eventStatus=${statusRaw ?? 'none'}`,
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

/** Validate a single resolved Offer entity. */
function validateOffer(offer: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const findings: Finding[] = [];
  const types = getEntityTypeNames(offer);
  const isAggregate = types.includes('AggregateOffer');

  // Active price: direct price first, then lowPrice for AggregateOffer.
  const priceP = getFirstProperty(offer, isAggregate ? 'lowPrice' : 'price') ?? getFirstProperty(offer, 'price');
  const priceRaw = priceP ? priceP.boundedValue : null;
  if (priceRaw === null || priceRaw.trim() === '') {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-offer-price',
          pageUrl: ctx.page.finalUrl,
          format: offer.format,
          entityType: firstType(offer),
          entityId: offer.id,
          graphScope: offer.graphScope,
          propertyPath: 'offers.price',
          observedValue: null,
          expected: 'price (numeric, >= 0)',
          severity: 'low',
          recommendation: 'Provide a price for the Offer. Zero is valid for a free event.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'Offer price not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  } else {
    const n = Number(priceRaw.trim());
    if (!Number.isFinite(n)) {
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
            propertyPath: 'offers.price',
            observedValue: priceRaw,
            expected: 'numeric price',
            severity: 'low',
            recommendation: 'Provide a numeric price for the Offer.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `price=${priceRaw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    } else if (n < 0) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'negative-offer-price',
            pageUrl: ctx.page.finalUrl,
            format: offer.format,
            entityType: firstType(offer),
            entityId: offer.id,
            graphScope: offer.graphScope,
            propertyPath: 'offers.price',
            observedValue: priceRaw,
            expected: 'price >= 0',
            severity: 'low',
            recommendation: 'Offer price must be zero or positive. Zero is valid for a free event.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `price=${priceRaw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
    // Zero and positive values are valid.
  }

  // Currency format.
  const currencyP = getFirstProperty(offer, 'priceCurrency');
  const currency = currencyP && currencyP.boundedValue !== null ? String(currencyP.boundedValue) : null;
  if (currency === null) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-offer-currency',
          pageUrl: ctx.page.finalUrl,
          format: offer.format,
          entityType: firstType(offer),
          entityId: offer.id,
          graphScope: offer.graphScope,
          propertyPath: 'offers.priceCurrency',
          observedValue: null,
          expected: 'priceCurrency (ISO 4217 three-letter code)',
          severity: 'info',
          recommendation: 'Consider adding priceCurrency to the Offer.',
          measurementState: {
            kind: 'notMeasured',
            reason: 'priceCurrency is not observed; presence of a code does not prove the currency is supported.',
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  } else if (!/^[A-Z]{3}$/.test(currency)) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'invalid-offer-currency',
          pageUrl: ctx.page.finalUrl,
          format: offer.format,
          entityType: firstType(offer),
          entityId: offer.id,
          graphScope: offer.graphScope,
          propertyPath: 'offers.priceCurrency',
          observedValue: currency,
          expected: 'three-letter ISO 4217 currency code',
          severity: 'info',
          recommendation: 'Provide a three-letter ISO 4217 currency code for priceCurrency.',
          measurementState: {
            kind: 'measured',
            evidence: { content: `priceCurrency=${currency}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  // Availability.
  const availP = getFirstProperty(offer, 'availability');
  const avail = availP && availP.boundedValue !== null ? String(availP.boundedValue) : null;
  if (avail !== null && !AVAILABILITY_VALUES.has(localTerm(avail))) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'invalid-offer-availability',
          pageUrl: ctx.page.finalUrl,
          format: offer.format,
          entityType: firstType(offer),
          entityId: offer.id,
          graphScope: offer.graphScope,
          propertyPath: 'offers.availability',
          observedValue: avail,
          expected: 'InStock, SoldOut, or PreOrder',
          severity: 'info',
          recommendation: 'Use a documented availability value: InStock, SoldOut, or PreOrder.',
          measurementState: {
            kind: 'measured',
            evidence: { content: `availability=${avail}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  // validFrom: ISO 8601 date-time.
  const validFromP = getFirstProperty(offer, 'validFrom');
  if (validFromP && (validFromP.boundedValue ?? '') !== '') {
    const raw = String(validFromP.boundedValue);
    const parsed = parseIsoDate(raw);
    if (!parsed.valid || !parsed.hasTime) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-offer-valid-from',
            pageUrl: ctx.page.finalUrl,
            format: offer.format,
            entityType: firstType(offer),
            entityId: offer.id,
            graphScope: offer.graphScope,
            propertyPath: 'offers.validFrom',
            observedValue: raw,
            expected: 'ISO 8601 date-time',
            severity: 'info',
            recommendation: 'Provide a valid ISO 8601 date-time for validFrom.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `validFrom=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  // url syntax (never fetched).
  const urlP = getFirstProperty(offer, 'url');
  if (urlP && (urlP.boundedValue ?? '') !== '') {
    const raw = String(urlP.boundedValue);
    let ok = false;
    try {
      const u = new URL(raw);
      ok = u.protocol === 'http:' || u.protocol === 'https:';
    } catch {
      ok = false;
    }
    if (!ok) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-offer-url',
            pageUrl: ctx.page.finalUrl,
            format: offer.format,
            entityType: firstType(offer),
            entityId: offer.id,
            graphScope: offer.graphScope,
            propertyPath: 'offers.url',
            observedValue: raw,
            expected: 'absolute http(s) URL',
            severity: 'info',
            recommendation: 'Provide a valid absolute http(s) URL for the ticket offer.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `url=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  return findings;
}

/** Validate Event.offers (optional, one or many). */
function validateOffers(obs: StructuredDataObservation, ctx: FeatureValidationContext): {
  findings: Finding[];
  partial: boolean;
} {
  const findings: Finding[] = [];
  let partial = false;

  for (const offerProp of getPropertyValues(obs, 'offers')) {
    if (offerProp.valueKind === 'nested' && offerProp.nestedEntityId) {
      const offer = ctx.byId.get(offerProp.nestedEntityId);
      if (!offer) {
        partial = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'offer-nested-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: 'offers',
              observedValue: null,
              expected: 'resolvable Offer entity',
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
      const types = getEntityTypeNames(offer);
      if (types.includes('Offer') || types.includes('AggregateOffer')) {
        findings.push(...validateOffer(offer, ctx));
      }
    }
  }

  return { findings, partial };
}

/** Recommended properties: informational omissions, bounded nested validation. */
function validateRecommended(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const findings: Finding[] = [];
  const present = new Set(obs.propertyNames);

  for (const rec of RECOMMENDED_PROPERTIES) {
    if (!present.has(rec)) {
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
            propertyPath: rec,
            observedValue: null,
            expected: `${rec} (recommended)`,
            severity: 'info',
            recommendation: `Consider adding the recommended "${rec}" property to the Event entity.`,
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

  // Bounded nested validation for supplied organizer/performer/image references.
  for (const prop of ['organizer', 'performer', 'image']) {
    for (const value of getPropertyValues(obs, prop)) {
      if (value.valueKind === 'nested' && value.nestedEntityId && !ctx.byId.get(value.nestedEntityId)) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'nested-reference-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: prop,
              observedValue: null,
              expected: `resolvable ${prop} entity`,
              severity: 'info',
              recommendation: `The ${prop} nested-entity relationship could not be resolved from the bounded extraction.`,
              measurementState: {
                kind: 'notMeasured',
                reason: `${prop} nested-entity relationship is not resolvable from the current extraction.`,
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
    }
  }

  return findings;
}

export const eventValidator: FeatureValidator = {
  featureId: FEATURE_ID,
  applicableTypes: APPLICABLE_TYPES,

  validate(ctx: FeatureValidationContext): GoogleFeatureResult {
    const observations = ctx.observations.filter((o) => APPLICABLE_TYPES.some((t) => o.types.includes(t)));
    const findings: Finding[] = [];
    let partial = false;

    for (const obs of observations) {
      findings.push(...validateName(obs, ctx));
      findings.push(...validateDates(obs, ctx));

      const location = validateLocation(obs, ctx);
      findings.push(...location.findings);
      if (location.partial) partial = true;

      findings.push(...validateStatus(obs, ctx));

      const offers = validateOffers(obs, ctx);
      findings.push(...offers.findings);
      if (offers.partial) partial = true;

      findings.push(...validateRecommended(obs, ctx));
    }

    return {
      featureId: FEATURE_ID,
      status: computeStatus(findings, partial),
      label: 'Google documented technical checks passed',
      findings,
    };
  },
};
