/**
 * Google LocalBusiness structured data validator (Phase 5B.2.7).
 *
 * Documentation:
 * https://developers.google.com/search/docs/appearance/structured-data/local-business
 *
 * Supports LocalBusiness and active Schema.org subtypes of LocalBusiness
 * (e.g., Restaurant, Store, DaySpa, HealthClub) as established by the
 * pinned Schema.org registry. Unrelated Organization subtypes (such as
 * Corporation) are not matched.
 *
 * Required properties (Google-documented):
 *   - name (non-empty text)
 *   - address (resolves to PostalAddress; subproperties are NOT individually required)
 *
 * Recommended properties (advisory only, never fail validation):
 *   - geo (GeoCoordinates with latitude [-90, 90], longitude [-180, 180],
 *          5-decimal precision guidance with notMeasured when JSON parsing strips precision)
 *   - openingHoursSpecification (opens, closes, dayOfWeek, validFrom, validThrough;
 *          overnight, 00:00-23:59, and 00:00-00:00 supported)
 *   - telephone (non-empty text, international formats preserved)
 *   - url (absolute http(s) URL syntax; never fetched)
 *   - menu (absolute http(s) URL syntax; never fetched)
 *   - priceRange (non-empty text, < 100 chars)
 *   - servesCuisine (non-empty text; recommended only for FoodEstablishment subtypes)
 *   - department (nested LocalBusiness entities; naming guidance advisory)
 *   - aggregateRating / review (entity type checks only; full validation delegated to Review Snippet)
 *
 * Boundary — Restaurant carousel is OUT OF SCOPE:
 *   - No Carousel or ItemList validator implementation
 *   - No carousel eligibility or provider registration checks
 *   - No image requirement imposed on standard LocalBusiness / Restaurant
 *
 * Everything here is derived from bounded structured-data observations. No
 * URLs or phone numbers are fetched/verified, and technical validation never
 * implies Google Search appearance guarantees.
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

const FEATURE_ID = 'local-business';

const APPLICABLE_TYPES = ['LocalBusiness'];

const PRICE_RANGE_MAX_LENGTH = 100;
const GEO_RECOMMENDED_DECIMALS = 5;

const STRICT_DECIMAL = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
const TIME_24H = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;

const DAY_OF_WEEK_VALUES = new Set([
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
]);

const POSTAL_ADDRESS_FIELDS = [
  'streetAddress',
  'addressLocality',
  'addressRegion',
  'postalCode',
  'addressCountry',
] as const;

const TOP_LEVEL_RECOMMENDED = ['geo', 'openingHoursSpecification', 'telephone', 'url', 'priceRange'] as const;
const FOOD_RECOMMENDED = ['menu', 'servesCuisine'] as const;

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

/** True if the entity is a LocalBusiness or an established Schema.org subtype of LocalBusiness. */
function isLocalBusinessEntity(obs: StructuredDataObservation, registry: VocabularyRegistry): boolean {
  const types = getEntityTypeNames(obs);
  return types.some((t) => isTypeOrEstablishedSubtype(t, 'LocalBusiness', registry));
}

/** True if the entity is a FoodEstablishment or an established Schema.org subtype of FoodEstablishment. */
function isFoodEstablishment(obs: StructuredDataObservation, registry: VocabularyRegistry): boolean {
  const types = getEntityTypeNames(obs);
  return types.some((t) => isTypeOrEstablishedSubtype(t, 'FoodEstablishment', registry));
}

/**
 * Resolve a nested entity by ID strictly within the owner's format and graph scope.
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

/** Find a parent observation nesting this entity via a given property in the same format and graph scope. */
function findNestedParent(
  child: StructuredDataObservation,
  propertyName: string,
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

/** True for a valid absolute HTTP(S) URL (never fetched). */
function isValidHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Parse a strict finite decimal number. */
function parseStrictDecimal(raw: string): number | null {
  const trimmed = raw.trim();
  if (!STRICT_DECIMAL.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

/** Count fractional digits in a decimal string. */
function countDecimalPlaces(raw: string): number {
  const trimmed = raw.trim();
  const dot = trimmed.indexOf('.');
  if (dot === -1) return 0;
  return trimmed.length - dot - 1;
}

/** Normalize a Schema.org dayOfWeek value (full URL, schema: prefix, or short name). */
function normalizeDayOfWeek(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/schema\.org\//i, '')
    .replace(/^schema:/i, '');
}

/** Validate required name (non-empty text). */
function validateName(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const name = textOf(obs, 'name');
  if (name !== null) return [];
  return [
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
        observedValue: getFirstProperty(obs, 'name')?.boundedValue ?? null,
        expected: 'name (non-empty business name)',
        severity: 'low',
        recommendation: 'Provide a non-empty name for the LocalBusiness entity.',
        measurementState: {
          kind: 'measured',
          evidence: { content: 'name not observed or empty', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
        },
      },
      ctx.page as unknown as CrawlPageResult
    ),
  ];
}

/** Validate supplied PostalAddress fields without requiring any subproperty individually. */
function validatePostalAddressFields(
  address: StructuredDataObservation,
  ctx: FeatureValidationContext,
  pathPrefix: string
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;

  for (const field of POSTAL_ADDRESS_FIELDS) {
    for (const prop of getPropertyValues(address, field)) {
      if (prop.valueKind === 'nested') {
        if (field === 'addressCountry') {
          const country = resolveInScope(address, prop.nestedEntityId, ctx);
          if (!country) {
            partial = true;
            findings.push(
              makeGoogleFeatureFinding(
                {
                  featureId: FEATURE_ID,
                  ruleId: 'address-country-nested-unresolvable',
                  pageUrl: ctx.page.finalUrl,
                  format: address.format,
                  entityType: firstType(address),
                  entityId: address.id,
                  graphScope: address.graphScope,
                  propertyPath: `${pathPrefix}.${field}`,
                  observedValue: null,
                  expected: 'resolvable Country entity or country text',
                  severity: 'info',
                  recommendation:
                    'The addressCountry nested-entity relationship could not be resolved from the bounded extraction.',
                  measurementState: {
                    kind: 'notMeasured',
                    reason: 'addressCountry nested-entity relationship is not resolvable from the current extraction.',
                  },
                },
                ctx.page as unknown as CrawlPageResult
              )
            );
          } else if (textOf(country, 'name') === null) {
            findings.push(
              makeGoogleFeatureFinding(
                {
                  featureId: FEATURE_ID,
                  ruleId: 'empty-address-field',
                  pageUrl: ctx.page.finalUrl,
                  format: country.format,
                  entityType: firstType(country),
                  entityId: country.id,
                  graphScope: country.graphScope,
                  propertyPath: `${pathPrefix}.${field}.name`,
                  observedValue: null,
                  expected: 'non-empty country name',
                  severity: 'info',
                  recommendation: 'Provide a non-empty name for the nested Country entity.',
                  measurementState: {
                    kind: 'measured',
                    evidence: {
                      content: `${pathPrefix}.${field}.name is empty`,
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
        continue;
      }

      const raw = prop.boundedValue !== null ? String(prop.boundedValue).trim() : '';
      if (raw === '') {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'empty-address-field',
              pageUrl: ctx.page.finalUrl,
              format: address.format,
              entityType: firstType(address),
              entityId: address.id,
              graphScope: address.graphScope,
              propertyPath: `${pathPrefix}.${field}`,
              observedValue: prop.boundedValue,
              expected: `non-empty ${field}`,
              severity: 'info',
              recommendation: `Provide a non-empty value for ${field} or omit it if unavailable.`,
              measurementState: {
                kind: 'measured',
                evidence: { content: `${pathPrefix}.${field} is empty`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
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

/** Validate required address (must resolve to PostalAddress). */
function validateAddress(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext,
  required: boolean
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;

  const addressP = getFirstProperty(obs, 'address');
  if (!addressP) {
    if (required) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'missing-address',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'address',
            observedValue: null,
            expected: 'address (PostalAddress)',
            severity: 'low',
            recommendation: 'Provide an address resolving to a PostalAddress entity.',
            measurementState: {
              kind: 'measured',
              evidence: { content: 'address not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
    return { findings, partial };
  }

  if (addressP.valueKind === 'nested') {
    const address = resolveInScope(obs, addressP.nestedEntityId, ctx);
    if (!address) {
      partial = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'address-nested-unresolvable',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'address',
            observedValue: null,
            expected: 'resolvable PostalAddress entity',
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
      return { findings, partial };
    }

    const addrTypes = getEntityTypeNames(address);
    if (!addrTypes.some((t) => isTypeOrEstablishedSubtype(t, 'PostalAddress', ctx.registry))) {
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
            propertyPath: 'address',
            observedValue: addrTypes.join(', ') || 'none',
            expected: 'PostalAddress',
            severity: required ? 'low' : 'info',
            recommendation: 'Use a PostalAddress entity for LocalBusiness.address.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `address types=${addrTypes.join(', ') || 'none'}`,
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

    const sub = validatePostalAddressFields(address, ctx, 'address');
    findings.push(...sub.findings);
    if (sub.partial) partial = true;
  } else {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'address-not-postal-address',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'address',
          observedValue: addressP.boundedValue,
          expected: 'PostalAddress entity',
          severity: required ? 'low' : 'info',
          recommendation: 'Represent address as a PostalAddress entity rather than a plain string.',
          measurementState: {
            kind: 'measured',
            evidence: {
              content: `address=${addressP.boundedValue ?? 'none'}`,
              sourceUrl: ctx.page.finalUrl,
              retrievedAt: new Date(),
            },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  return { findings, partial };
}

/** Validate a single GeoCoordinates observation. */
function validateGeoCoordinates(
  geo: StructuredDataObservation,
  ctx: FeatureValidationContext,
  pathPrefix: string
): Finding[] {
  const findings: Finding[] = [];
  const specs: Array<{ name: 'latitude' | 'longitude'; min: number; max: number }> = [
    { name: 'latitude', min: -90, max: 90 },
    { name: 'longitude', min: -180, max: 180 },
  ];

  for (const { name, min, max } of specs) {
    const prop = getFirstProperty(geo, name);
    const raw = prop && prop.boundedValue !== null ? String(prop.boundedValue).trim() : '';
    if (!prop || raw === '') {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'geo-missing-coordinate',
            pageUrl: ctx.page.finalUrl,
            format: geo.format,
            entityType: firstType(geo),
            entityId: geo.id,
            graphScope: geo.graphScope,
            propertyPath: `${pathPrefix}.${name}`,
            observedValue: prop?.boundedValue ?? null,
            expected: `numeric ${name} between ${min} and ${max}`,
            severity: 'info',
            recommendation: `Provide a numeric ${name} on GeoCoordinates.`,
            measurementState: {
              kind: 'measured',
              evidence: { content: `${pathPrefix}.${name} not observed`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    const num = parseStrictDecimal(raw);
    if (num === null) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'geo-invalid-coordinate',
            pageUrl: ctx.page.finalUrl,
            format: geo.format,
            entityType: firstType(geo),
            entityId: geo.id,
            graphScope: geo.graphScope,
            propertyPath: `${pathPrefix}.${name}`,
            observedValue: raw,
            expected: `finite numeric ${name}`,
            severity: 'info',
            recommendation: `Provide a valid finite decimal number for ${name}.`,
            measurementState: {
              kind: 'measured',
              evidence: { content: `${pathPrefix}.${name}=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    if (num < min || num > max) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'geo-coordinate-out-of-range',
            pageUrl: ctx.page.finalUrl,
            format: geo.format,
            entityType: firstType(geo),
            entityId: geo.id,
            graphScope: geo.graphScope,
            propertyPath: `${pathPrefix}.${name}`,
            observedValue: raw,
            expected: `${name} between ${min} and ${max}`,
            severity: 'info',
            recommendation: `Ensure ${name} is within [${min}, ${max}].`,
            measurementState: {
              kind: 'measured',
              evidence: { content: `${pathPrefix}.${name}=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    // Google recommends at least 5 decimal places of precision.
    const decimals = countDecimalPlaces(raw);
    if (decimals < GEO_RECOMMENDED_DECIMALS) {
      if (prop.valueKind === 'number') {
        // JSON.parse -> String(number) strips trailing fractional zeros (e.g. 37.42200 -> 37.422).
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'geo-precision-not-measured',
              pageUrl: ctx.page.finalUrl,
              format: geo.format,
              entityType: firstType(geo),
              entityId: geo.id,
              graphScope: geo.graphScope,
              propertyPath: `${pathPrefix}.${name}`,
              observedValue: raw,
              expected: `at least ${GEO_RECOMMENDED_DECIMALS} decimal places`,
              severity: 'info',
              recommendation: `Ensure ${name} has at least ${GEO_RECOMMENDED_DECIMALS} decimal places of precision.`,
              measurementState: {
                kind: 'notMeasured',
                reason:
                  'Numeric coordinate underwent JSON parsing, so trailing decimal places cannot be verified from the bounded value.',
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
              ruleId: 'geo-low-precision',
              pageUrl: ctx.page.finalUrl,
              format: geo.format,
              entityType: firstType(geo),
              entityId: geo.id,
              graphScope: geo.graphScope,
              propertyPath: `${pathPrefix}.${name}`,
              observedValue: raw,
              expected: `at least ${GEO_RECOMMENDED_DECIMALS} decimal places`,
              severity: 'info',
              recommendation: `Provide ${name} with at least ${GEO_RECOMMENDED_DECIMALS} decimal places of precision.`,
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: `${pathPrefix}.${name}=${raw} (${decimals} decimal places)`,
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

/** Validate optional geo (GeoCoordinates). */
function validateGeo(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext,
  pathPrefix: string
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;

  const geoP = getFirstProperty(obs, 'geo');
  if (!geoP) return { findings, partial };

  if (geoP.valueKind === 'nested') {
    const geo = resolveInScope(obs, geoP.nestedEntityId, ctx);
    if (!geo) {
      partial = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'geo-nested-unresolvable',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: pathPrefix,
            observedValue: null,
            expected: 'resolvable GeoCoordinates entity',
            severity: 'info',
            recommendation: 'The geo nested-entity relationship could not be resolved from the bounded extraction.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'Geo nested-entity relationship is not resolvable from the current extraction.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      return { findings, partial };
    }

    const geoTypes = getEntityTypeNames(geo);
    if (!geoTypes.some((t) => isTypeOrEstablishedSubtype(t, 'GeoCoordinates', ctx.registry))) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'geo-unexpected-type',
            pageUrl: ctx.page.finalUrl,
            format: geo.format,
            entityType: firstType(geo),
            entityId: geo.id,
            graphScope: geo.graphScope,
            propertyPath: pathPrefix,
            observedValue: geoTypes.join(', ') || 'none',
            expected: 'GeoCoordinates',
            severity: 'info',
            recommendation: 'Use a GeoCoordinates entity for LocalBusiness.geo.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `geo types=${geoTypes.join(', ') || 'none'}`,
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

    findings.push(...validateGeoCoordinates(geo, ctx, pathPrefix));
  } else {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'geo-not-measured',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: pathPrefix,
          observedValue: geoP.boundedValue,
          expected: 'GeoCoordinates entity',
          severity: 'info',
          recommendation: 'Represent geo as a GeoCoordinates entity with latitude and longitude.',
          measurementState: {
            kind: 'notMeasured',
            reason: 'geo is not a resolvable entity; coordinates cannot be validated.',
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  return { findings, partial };
}

/** Validate a single OpeningHoursSpecification entity. */
function validateOpeningHoursSpec(
  spec: StructuredDataObservation,
  ctx: FeatureValidationContext,
  pathPrefix: string
): Finding[] {
  const findings: Finding[] = [];

  // Validate opens & closes (HH:mm or HH:mm:ss).
  // Overnight (e.g. 18:00 -> 03:00), all-day (00:00 -> 23:59), and closed (00:00 -> 00:00) are all valid.
  for (const field of ['opens', 'closes'] as const) {
    const raw = textOf(spec, field);
    if (raw === null) continue;
    if (!TIME_24H.test(raw)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-opening-time',
            pageUrl: ctx.page.finalUrl,
            format: spec.format,
            entityType: firstType(spec),
            entityId: spec.id,
            graphScope: spec.graphScope,
            propertyPath: `${pathPrefix}.${field}`,
            observedValue: raw,
            expected: '24-hour time in HH:mm or HH:mm:ss format (00:00 through 23:59:59)',
            severity: 'info',
            recommendation: `Provide a valid 24-hour time for ${field} (e.g. 09:00 or 09:00:00).`,
            measurementState: {
              kind: 'measured',
              evidence: { content: `${field}=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  // Validate dayOfWeek (supports repeated values, short names, and full Schema.org URLs).
  for (const dayProp of getPropertyValues(spec, 'dayOfWeek')) {
    const raw = dayProp.boundedValue !== null ? String(dayProp.boundedValue).trim() : '';
    if (raw === '') {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-day-of-week',
            pageUrl: ctx.page.finalUrl,
            format: spec.format,
            entityType: firstType(spec),
            entityId: spec.id,
            graphScope: spec.graphScope,
            propertyPath: `${pathPrefix}.dayOfWeek`,
            observedValue: dayProp.boundedValue,
            expected: 'Monday..Sunday (or Schema.org DayOfWeek URL)',
            severity: 'info',
            recommendation: 'Provide valid dayOfWeek values (Monday through Sunday).',
            measurementState: {
              kind: 'measured',
              evidence: { content: 'dayOfWeek is empty', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    const normalized = normalizeDayOfWeek(raw);
    if (!DAY_OF_WEEK_VALUES.has(normalized)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-day-of-week',
            pageUrl: ctx.page.finalUrl,
            format: spec.format,
            entityType: firstType(spec),
            entityId: spec.id,
            graphScope: spec.graphScope,
            propertyPath: `${pathPrefix}.dayOfWeek`,
            observedValue: raw,
            expected: 'Monday..Sunday (or https://schema.org/Monday..Sunday)',
            severity: 'info',
            recommendation: 'Use Google-supported day names (Monday..Sunday) or Schema.org DayOfWeek URLs.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `dayOfWeek=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  // Validate seasonal validFrom / validThrough (YYYY-MM-DD) and range order.
  const validFromRaw = textOf(spec, 'validFrom');
  const validThroughRaw = textOf(spec, 'validThrough');
  const fromParsed = validFromRaw !== null ? parseIsoDate(validFromRaw) : null;
  const throughParsed = validThroughRaw !== null ? parseIsoDate(validThroughRaw) : null;

  const fromValid = fromParsed !== null && fromParsed.valid && fromParsed.dateOnly;
  const throughValid = throughParsed !== null && throughParsed.valid && throughParsed.dateOnly;

  if (validFromRaw !== null && !fromValid) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'invalid-opening-hours-date',
          pageUrl: ctx.page.finalUrl,
          format: spec.format,
          entityType: firstType(spec),
          entityId: spec.id,
          graphScope: spec.graphScope,
          propertyPath: `${pathPrefix}.validFrom`,
          observedValue: validFromRaw,
          expected: 'valid date in YYYY-MM-DD format',
          severity: 'info',
          recommendation: 'Provide validFrom in YYYY-MM-DD format.',
          measurementState: {
            kind: 'measured',
            evidence: { content: `validFrom=${validFromRaw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  if (validThroughRaw !== null && !throughValid) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'invalid-opening-hours-date',
          pageUrl: ctx.page.finalUrl,
          format: spec.format,
          entityType: firstType(spec),
          entityId: spec.id,
          graphScope: spec.graphScope,
          propertyPath: `${pathPrefix}.validThrough`,
          observedValue: validThroughRaw,
          expected: 'valid date in YYYY-MM-DD format',
          severity: 'info',
          recommendation: 'Provide validThrough in YYYY-MM-DD format.',
          measurementState: {
            kind: 'measured',
            evidence: { content: `validThrough=${validThroughRaw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  if (fromValid && throughValid && validFromRaw!.trim() > validThroughRaw!.trim()) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'invalid-opening-hours-date-range',
          pageUrl: ctx.page.finalUrl,
          format: spec.format,
          entityType: firstType(spec),
          entityId: spec.id,
          graphScope: spec.graphScope,
          propertyPath: `${pathPrefix}.validFrom/validThrough`,
          observedValue: `${validFromRaw}..${validThroughRaw}`,
          expected: 'validFrom <= validThrough',
          severity: 'info',
          recommendation: 'Ensure validThrough is on or after validFrom.',
          measurementState: {
            kind: 'measured',
            evidence: {
              content: `validFrom=${validFromRaw}, validThrough=${validThroughRaw}`,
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

/** Validate optional openingHoursSpecification (one or multiple). */
function validateOpeningHours(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext,
  pathPrefix: string
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;

  for (const prop of getPropertyValues(obs, 'openingHoursSpecification')) {
    if (prop.valueKind === 'nested') {
      const spec = resolveInScope(obs, prop.nestedEntityId, ctx);
      if (!spec) {
        partial = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'opening-hours-nested-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: pathPrefix,
              observedValue: null,
              expected: 'resolvable OpeningHoursSpecification entity',
              severity: 'info',
              recommendation:
                'The openingHoursSpecification nested-entity relationship could not be resolved from the bounded extraction.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'openingHoursSpecification nested-entity relationship is not resolvable from the current extraction.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
        continue;
      }

      const specTypes = getEntityTypeNames(spec);
      if (!specTypes.some((t) => isTypeOrEstablishedSubtype(t, 'OpeningHoursSpecification', ctx.registry))) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'opening-hours-unexpected-type',
              pageUrl: ctx.page.finalUrl,
              format: spec.format,
              entityType: firstType(spec),
              entityId: spec.id,
              graphScope: spec.graphScope,
              propertyPath: pathPrefix,
              observedValue: specTypes.join(', ') || 'none',
              expected: 'OpeningHoursSpecification',
              severity: 'info',
              recommendation: 'Use OpeningHoursSpecification entities for openingHoursSpecification.',
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: `openingHoursSpecification types=${specTypes.join(', ') || 'none'}`,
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

      findings.push(...validateOpeningHoursSpec(spec, ctx, pathPrefix));
    } else {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'opening-hours-not-measured',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: pathPrefix,
            observedValue: prop.boundedValue,
            expected: 'OpeningHoursSpecification entity',
            severity: 'info',
            recommendation: 'Represent openingHoursSpecification as an OpeningHoursSpecification entity.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'openingHoursSpecification is not a resolvable entity; schedule fields cannot be validated.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  return { findings, partial };
}

/** Validate optional priceRange, menu, url, telephone, servesCuisine. */
function validateScalarRecommended(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext,
  isFood: boolean,
  prefix = ''
): Finding[] {
  const findings: Finding[] = [];
  const p = (name: string) => (prefix ? `${prefix}.${name}` : name);

  // priceRange: non-empty and < 100 characters when supplied.
  const priceRangeProp = getFirstProperty(obs, 'priceRange');
  if (priceRangeProp) {
    const raw = priceRangeProp.boundedValue !== null ? String(priceRangeProp.boundedValue).trim() : '';
    if (raw === '') {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'empty-price-range',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: p('priceRange'),
            observedValue: priceRangeProp.boundedValue,
            expected: 'non-empty priceRange shorter than 100 characters',
            severity: 'info',
            recommendation: 'Provide a non-empty priceRange or omit it.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `${p('priceRange')} is empty`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    } else if (raw.length >= PRICE_RANGE_MAX_LENGTH) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'price-range-too-long',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: p('priceRange'),
            observedValue: raw.slice(0, 120),
            expected: `priceRange shorter than ${PRICE_RANGE_MAX_LENGTH} characters`,
            severity: 'info',
            recommendation: 'Shorten priceRange to fewer than 100 characters.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `${p('priceRange')} length=${raw.length}`,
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

  // url: absolute http(s) URL syntax when supplied (never fetched).
  for (const urlProp of getPropertyValues(obs, 'url')) {
    const raw = urlProp.boundedValue !== null ? String(urlProp.boundedValue).trim() : '';
    if (raw === '' || !isValidHttpUrl(raw)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-business-url',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: p('url'),
            observedValue: urlProp.boundedValue,
            expected: 'fully qualified http(s) URL',
            severity: 'info',
            recommendation: 'Provide a fully qualified http(s) URL for LocalBusiness.url.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `${p('url')}=${raw || 'empty'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  // menu: absolute http(s) URL syntax when supplied (never fetched).
  for (const menuProp of getPropertyValues(obs, 'menu')) {
    const raw = menuProp.boundedValue !== null ? String(menuProp.boundedValue).trim() : '';
    if (raw === '' || !isValidHttpUrl(raw)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-menu-url',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: p('menu'),
            observedValue: menuProp.boundedValue,
            expected: 'fully qualified http(s) URL',
            severity: 'info',
            recommendation: 'Provide a fully qualified http(s) URL linking to the menu.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `${p('menu')}=${raw || 'empty'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  // telephone: non-empty text (all international formats preserved).
  for (const telProp of getPropertyValues(obs, 'telephone')) {
    const raw = telProp.boundedValue !== null ? String(telProp.boundedValue).trim() : '';
    if (raw === '') {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'empty-telephone',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: p('telephone'),
            observedValue: telProp.boundedValue,
            expected: 'non-empty telephone number',
            severity: 'info',
            recommendation: 'Provide a non-empty telephone number or omit it.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `${p('telephone')} is empty`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  // servesCuisine: validate non-empty text when supplied (applicable on FoodEstablishment types).
  if (isFood || getPropertyValues(obs, 'servesCuisine').length > 0) {
    for (const cuisineProp of getPropertyValues(obs, 'servesCuisine')) {
      const raw = cuisineProp.boundedValue !== null ? String(cuisineProp.boundedValue).trim() : '';
      if (raw === '') {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'empty-serves-cuisine',
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: p('servesCuisine'),
              observedValue: cuisineProp.boundedValue,
              expected: 'non-empty cuisine name',
              severity: 'info',
              recommendation: 'Provide non-empty cuisine values for servesCuisine.',
              measurementState: {
                kind: 'measured',
                evidence: { content: `${p('servesCuisine')} is empty`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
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

/** Validate aggregateRating and review entity references without duplicating Review Snippet checks. */
function validateReviewReferences(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext,
  prefix = ''
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;
  const p = (name: string) => (prefix ? `${prefix}.${name}` : name);

  const checks: Array<{
    propName: 'aggregateRating' | 'review';
    expectedType: 'AggregateRating' | 'Review';
    unresolvableRule: string;
    unexpectedRule: string;
    notMeasuredRule: string;
  }> = [
    {
      propName: 'aggregateRating',
      expectedType: 'AggregateRating',
      unresolvableRule: 'aggregate-rating-nested-unresolvable',
      unexpectedRule: 'aggregate-rating-unexpected-type',
      notMeasuredRule: 'aggregate-rating-not-measured',
    },
    {
      propName: 'review',
      expectedType: 'Review',
      unresolvableRule: 'review-nested-unresolvable',
      unexpectedRule: 'review-unexpected-type',
      notMeasuredRule: 'review-not-measured',
    },
  ];

  for (const cfg of checks) {
    for (const prop of getPropertyValues(obs, cfg.propName)) {
      if (prop.valueKind === 'nested') {
        const target = resolveInScope(obs, prop.nestedEntityId, ctx);
        if (!target) {
          partial = true;
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: cfg.unresolvableRule,
                pageUrl: ctx.page.finalUrl,
                format: obs.format,
                entityType: firstType(obs),
                entityId: obs.id,
                graphScope: obs.graphScope,
                propertyPath: p(cfg.propName),
                observedValue: null,
                expected: `resolvable ${cfg.expectedType} entity`,
                severity: 'info',
                recommendation:
                  `The ${cfg.propName} nested-entity relationship could not be resolved from the bounded extraction.`,
                measurementState: {
                  kind: 'notMeasured',
                  reason: `${cfg.propName} nested-entity relationship is not resolvable from the current extraction.`,
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
          continue;
        }

        const types = getEntityTypeNames(target);
        if (!types.some((t) => isTypeOrEstablishedSubtype(t, cfg.expectedType, ctx.registry))) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: cfg.unexpectedRule,
                pageUrl: ctx.page.finalUrl,
                format: target.format,
                entityType: firstType(target),
                entityId: target.id,
                graphScope: target.graphScope,
                propertyPath: p(cfg.propName),
                observedValue: types.join(', ') || 'none',
                expected: cfg.expectedType,
                severity: 'info',
                recommendation: `Use a ${cfg.expectedType} entity for ${cfg.propName}.`,
                measurementState: {
                  kind: 'measured',
                  evidence: {
                    content: `${cfg.propName} types=${types.join(', ') || 'none'}`,
                    sourceUrl: ctx.page.finalUrl,
                    retrievedAt: new Date(),
                  },
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        }
      } else {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: cfg.notMeasuredRule,
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: p(cfg.propName),
              observedValue: prop.boundedValue,
              expected: `${cfg.expectedType} entity`,
              severity: 'info',
              recommendation: `Represent ${cfg.propName} as a ${cfg.expectedType} entity.`,
              measurementState: {
                kind: 'notMeasured',
                reason: `${cfg.propName} is not a resolvable entity; entity type cannot be validated.`,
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

/** Validate one or multiple nested LocalBusiness departments without fabricating required properties. */
function validateDepartments(
  parent: StructuredDataObservation,
  ctx: FeatureValidationContext
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;
  const parentName = textOf(parent, 'name');

  for (const prop of getPropertyValues(parent, 'department')) {
    if (prop.valueKind === 'nested') {
      const dept = resolveInScope(parent, prop.nestedEntityId, ctx);
      if (!dept) {
        partial = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'department-nested-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: parent.format,
              entityType: firstType(parent),
              entityId: parent.id,
              graphScope: parent.graphScope,
              propertyPath: 'department',
              observedValue: null,
              expected: 'resolvable LocalBusiness department entity',
              severity: 'info',
              recommendation:
                'The department nested-entity relationship could not be resolved from the bounded extraction.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'Department nested-entity relationship is not resolvable from the current extraction.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
        continue;
      }

      if (!isLocalBusinessEntity(dept, ctx.registry)) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'department-unexpected-type',
              pageUrl: ctx.page.finalUrl,
              format: dept.format,
              entityType: firstType(dept),
              entityId: dept.id,
              graphScope: dept.graphScope,
              propertyPath: 'department',
              observedValue: getEntityTypeNames(dept).join(', ') || 'none',
              expected: 'LocalBusiness (or LocalBusiness subtype)',
              severity: 'info',
              recommendation: 'Use LocalBusiness (or an applicable subtype) for department entities.',
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: `department types=${getEntityTypeNames(dept).join(', ') || 'none'}`,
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

      // Naming guidance: include parent business name unless independently branded.
      const deptName = textOf(dept, 'name');
      if (deptName === null) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'department-missing-name',
              pageUrl: ctx.page.finalUrl,
              format: dept.format,
              entityType: firstType(dept),
              entityId: dept.id,
              graphScope: dept.graphScope,
              propertyPath: 'department.name',
              observedValue: null,
              expected: 'department name (e.g. "{store name} {department name}" or brand name)',
              severity: 'info',
              recommendation:
                'Consider adding a name to the department (include the store name unless independently branded).',
              measurementState: {
                kind: 'notMeasured',
                reason: 'Department name is not observed; advisory guidance only.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      } else if (parentName !== null && !deptName.toLowerCase().includes(parentName.toLowerCase())) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'department-naming-not-measured',
              pageUrl: ctx.page.finalUrl,
              format: dept.format,
              entityType: firstType(dept),
              entityId: dept.id,
              graphScope: dept.graphScope,
              propertyPath: 'department.name',
              observedValue: deptName,
              expected: `"{store name} {department name}" (unless independently branded)`,
              severity: 'info',
              recommendation:
                'If the department is not independently branded, include the parent business name in department.name.',
              measurementState: {
                kind: 'notMeasured',
                reason:
                  'Department name does not include the parent business name; whether it is independently branded cannot be determined from structured data.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }

      // Validate any supplied optional properties on the department without requiring address.
      const deptAddress = validateAddress(dept, ctx, false);
      findings.push(...deptAddress.findings);
      if (deptAddress.partial) partial = true;

      const deptGeo = validateGeo(dept, ctx, 'department.geo');
      findings.push(...deptGeo.findings);
      if (deptGeo.partial) partial = true;

      const deptHours = validateOpeningHours(dept, ctx, 'department.openingHoursSpecification');
      findings.push(...deptHours.findings);
      if (deptHours.partial) partial = true;

      const deptIsFood = isFoodEstablishment(dept, ctx.registry);
      findings.push(...validateScalarRecommended(dept, ctx, deptIsFood, 'department'));

      const deptReviews = validateReviewReferences(dept, ctx, 'department');
      findings.push(...deptReviews.findings);
      if (deptReviews.partial) partial = true;
    } else {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'department-not-measured',
            pageUrl: ctx.page.finalUrl,
            format: parent.format,
            entityType: firstType(parent),
            entityId: parent.id,
            graphScope: parent.graphScope,
            propertyPath: 'department',
            observedValue: prop.boundedValue,
            expected: 'LocalBusiness department entity',
            severity: 'info',
            recommendation: 'Represent each department as a nested LocalBusiness entity.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'department is not a resolvable entity; department details cannot be validated.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  return { findings, partial };
}

/** Emit advisory informational findings for omitted recommended properties. */
function validateRecommendedOmissions(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext,
  isFood: boolean
): Finding[] {
  const findings: Finding[] = [];
  const present = new Set(obs.propertyNames);

  const recommended: readonly string[] = isFood
    ? [...TOP_LEVEL_RECOMMENDED, ...FOOD_RECOMMENDED]
    : TOP_LEVEL_RECOMMENDED;

  for (const rec of recommended) {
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
            recommendation: `Consider adding the recommended "${rec}" property to the LocalBusiness entity.`,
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

  return findings;
}

export const localBusinessValidator: FeatureValidator = {
  featureId: FEATURE_ID,
  applicableTypes: APPLICABLE_TYPES,
  matches: isLocalBusinessEntity,

  validate(ctx: FeatureValidationContext): GoogleFeatureResult {
    const observations = ctx.observations.filter((o) => isLocalBusinessEntity(o, ctx.registry));
    const findings: Finding[] = [];
    let partial = false;

    for (const obs of observations) {
      // Nested department entities are validated in context of their parent LocalBusiness,
      // not as independent top-level LocalBusiness entities requiring address.
      const departmentParent = findNestedParent(obs, 'department', ctx.byId.values());
      if (departmentParent && isLocalBusinessEntity(departmentParent, ctx.registry)) {
        continue;
      }

      findings.push(...validateName(obs, ctx));

      const address = validateAddress(obs, ctx, true);
      findings.push(...address.findings);
      if (address.partial) partial = true;

      const geo = validateGeo(obs, ctx, 'geo');
      findings.push(...geo.findings);
      if (geo.partial) partial = true;

      const hours = validateOpeningHours(obs, ctx, 'openingHoursSpecification');
      findings.push(...hours.findings);
      if (hours.partial) partial = true;

      const isFood = isFoodEstablishment(obs, ctx.registry);
      findings.push(...validateScalarRecommended(obs, ctx, isFood));

      const reviews = validateReviewReferences(obs, ctx);
      findings.push(...reviews.findings);
      if (reviews.partial) partial = true;

      const depts = validateDepartments(obs, ctx);
      findings.push(...depts.findings);
      if (depts.partial) partial = true;

      findings.push(...validateRecommendedOmissions(obs, ctx, isFood));
    }

    return {
      featureId: FEATURE_ID,
      status: computeStatus(findings, partial),
      label: 'Google documented technical checks passed',
      findings,
    };
  },
};
