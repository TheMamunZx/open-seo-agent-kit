/**
 * Google JobPosting feature validator (Phase 5B.2.4).
 *
 * Documentation:
 * https://developers.google.com/search/docs/appearance/structured-data/job-posting
 * Verification date: 2026-12-07.
 *
 * Required: datePosted, description, hiringOrganization, title, and
 * jobLocation (physical/hybrid) or the remote declaration for remote-only jobs.
 * Google accepts TELECOMMUTE on the root jobLocationType property and also on
 * the legacy jobLocation.additionalProperty PropertyValue representation; both
 * are supported, and a disagreement between them is reported.
 *
 * Everything here is derived from bounded structured-data observations. We do
 * not verify that the job exists, that the employer authorized it, that the
 * location is truthful, that applicants can apply, or that the salary was
 * employer-provided. No URL, logo, company site or job page is ever fetched.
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
import { parseIsoDate } from './event.js';
import type { FeatureValidator } from './shared.js';
import type { FeatureValidationContext, GoogleFeatureResult } from '../feature-types.js';

const FEATURE_ID = 'job-posting';

const APPLICABLE_TYPES = ['JobPosting'];

const EMPLOYMENT_TYPES = new Set([
  'FULL_TIME',
  'PART_TIME',
  'CONTRACTOR',
  'TEMPORARY',
  'INTERN',
  'VOLUNTEER',
  'PER_DIEM',
  'OTHER',
]);

const SALARY_UNITS = new Set(['HOUR', 'DAY', 'WEEK', 'MONTH', 'YEAR']);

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

/** Parse a bounded numeric value; returns null when not finite. */
function numberOf(obs: StructuredDataObservation, name: string): number | null {
  const p = getFirstProperty(obs, name);
  if (!p || p.boundedValue === null || p.boundedValue.trim() === '') return null;
  const n = Number(p.boundedValue.trim());
  return isValidNumericValue(n) ? n : null;
}

function hasValue(obs: StructuredDataObservation, name: string): boolean {
  const p = getFirstProperty(obs, name);
  return Boolean(p && ((p.boundedValue ?? '') !== '' || p.valueKind === 'nested'));
}

/** Validate the required title (name must not substitute). */
function validateTitle(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const title = textOf(obs, 'title');
  if (title !== null) return [];
  return [
    makeGoogleFeatureFinding(
      {
        featureId: FEATURE_ID,
        ruleId: 'missing-title',
        pageUrl: ctx.page.finalUrl,
        format: obs.format,
        entityType: firstType(obs),
        entityId: obs.id,
        graphScope: obs.graphScope,
        propertyPath: 'title',
        observedValue: getFirstProperty(obs, 'name')?.boundedValue ?? null,
        expected: 'title (non-empty job title)',
        severity: 'low',
        recommendation: 'Provide a JobPosting.title. A name property does not substitute for title.',
        measurementState: {
          kind: 'measured',
          evidence: { content: 'title not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
        },
      },
      ctx.page as unknown as CrawlPageResult
    ),
  ];
}

/** Validate datePosted (required) as ISO 8601 with real calendar checks. */
function validateDatePosted(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const raw = textOf(obs, 'datePosted');
  if (raw === null) {
    return [
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-date-posted',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'datePosted',
          observedValue: null,
          expected: 'datePosted (ISO 8601 date or date-time)',
          severity: 'low',
          recommendation: 'Provide the date the job was posted in ISO 8601 format.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'datePosted not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      ),
    ];
  }
  const parsed = parseIsoDate(raw);
  if (parsed.valid) return [];
  return [
    makeGoogleFeatureFinding(
      {
        featureId: FEATURE_ID,
        ruleId: 'invalid-date-posted',
        pageUrl: ctx.page.finalUrl,
        format: obs.format,
        entityType: firstType(obs),
        entityId: obs.id,
        graphScope: obs.graphScope,
        propertyPath: 'datePosted',
        observedValue: raw,
        expected: 'ISO 8601 date (YYYY-MM-DD) or date-time',
        severity: 'low',
        recommendation: `Provide a valid ISO 8601 datePosted (${parsed.reason ?? 'invalid value'}).`,
        measurementState: {
          kind: 'measured',
          evidence: { content: `datePosted=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
        },
      },
      ctx.page as unknown as CrawlPageResult
    ),
  ];
}

/** Validate the required HTML description (presence, breaks, duplicate-of-title). */
function validateDescription(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const findings: Finding[] = [];
  const raw = textOf(obs, 'description');
  if (raw === null) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-description',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'description',
          observedValue: null,
          expected: 'description (HTML-formatted job description)',
          severity: 'low',
          recommendation: 'Provide a non-empty HTML job description.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'description not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
    return findings;
  }

  // Paragraph-break requirement: recognize <p>, <ul>, <li>, <br> and newlines.
  const hasBreak = /<\s*(p|ul|li|br)\b/i.test(raw) || /\r?\n/.test(raw);
  if (!hasBreak) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'description-lacks-paragraph-breaks',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'description',
          observedValue: raw.slice(0, 120),
          expected: 'HTML description with paragraph breaks (<p>, <ul>, <li>, <br> or newlines)',
          severity: 'low',
          recommendation: 'Format the job description as HTML with paragraph breaks.',
          measurementState: {
            kind: 'measured',
            evidence: { content: `description (${raw.length} chars) has no recognized break`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  const title = textOf(obs, 'title');
  if (title !== null && raw.trim().toLowerCase() === title.trim().toLowerCase()) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'description-duplicates-title',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'description',
          observedValue: raw,
          expected: 'a job description distinct from the title',
          severity: 'low',
          recommendation: 'Provide a full job description rather than repeating the job title.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'description equals title', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  // We do not claim the description is complete or accurate from markup alone.
  return findings;
}

/** Validate hiringOrganization (required) resolving a nested Organization. */
function validateHiringOrganization(obs: StructuredDataObservation, ctx: FeatureValidationContext): {
  findings: Finding[];
  partial: boolean;
} {
  const findings: Finding[] = [];
  let partial = false;

  const orgP = getFirstProperty(obs, 'hiringOrganization');
  if (!orgP) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-hiring-organization',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'hiringOrganization',
          observedValue: null,
          expected: 'hiringOrganization (Organization with name)',
          severity: 'low',
          recommendation: 'Provide the hiring organization as an Organization entity.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'hiringOrganization not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
    return { findings, partial };
  }

  if (orgP.valueKind === 'nested' && orgP.nestedEntityId) {
    const org = ctx.byId.get(orgP.nestedEntityId);
    if (!org) {
      partial = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'hiring-organization-nested-unresolvable',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'hiringOrganization',
            observedValue: null,
            expected: 'resolvable Organization entity',
            severity: 'info',
            recommendation:
              'The hiringOrganization nested-entity relationship could not be resolved from the bounded extraction.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'Organization nested-entity relationship is not resolvable from the current extraction.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      return { findings, partial };
    }

    const orgTypes = getEntityTypeNames(org);
    if (!orgTypes.some((t) => t === 'Organization' || t === 'Corporation' || t === 'LocalBusiness')) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'hiring-organization-unexpected-type',
            pageUrl: ctx.page.finalUrl,
            format: org.format,
            entityType: firstType(org),
            entityId: org.id,
            graphScope: org.graphScope,
            propertyPath: 'hiringOrganization',
            observedValue: orgTypes.join(', ') || 'none',
            expected: 'Organization',
            severity: 'info',
            recommendation: 'Use an Organization entity for hiringOrganization.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `hiringOrganization types=${orgTypes.join(', ')}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }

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
            propertyPath: 'hiringOrganization.name',
            observedValue: null,
            expected: 'Organization.name (or "confidential")',
            severity: 'low',
            recommendation: 'Provide Organization.name, or "confidential" for anonymous hiring.',
            measurementState: {
              kind: 'measured',
              evidence: { content: 'Organization.name not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
    // "confidential" is accepted; a missing logo is never a required failure.
  } else if (orgP.boundedValue !== null) {
    // Text organization value: present but name cannot be validated as an entity.
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'hiring-organization-not-measured',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'hiringOrganization',
          observedValue: String(orgP.boundedValue),
          expected: 'Organization entity',
          severity: 'info',
          recommendation: 'Represent the hiring organization as an Organization entity so its name can be validated.',
          measurementState: {
            kind: 'notMeasured',
            reason: 'hiringOrganization is not a resolvable entity; Organization.name cannot be validated.',
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  return { findings, partial };
}

/**
 * Inspect the legacy remote declaration Google continues to support:
 * jobLocation.additionalProperty = PropertyValue with the exact value
 * "TELECOMMUTE". The PropertyValue name is optional and not significant.
 */
function inspectLegacyTelecommute(
  place: StructuredDataObservation,
  ctx: FeatureValidationContext
): { values: string[]; findings: Finding[]; partial: boolean } {
  const values: string[] = [];
  const findings: Finding[] = [];
  let partial = false;

  for (const addP of getPropertyValues(place, 'additionalProperty')) {
    if (addP.valueKind !== 'nested' || !addP.nestedEntityId) continue;
    const pv = ctx.byId.get(addP.nestedEntityId);
    if (!pv) {
      partial = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'legacy-job-location-type-unresolvable',
            pageUrl: ctx.page.finalUrl,
            format: place.format,
            entityType: firstType(place),
            entityId: place.id,
            graphScope: place.graphScope,
            propertyPath: 'jobLocation.additionalProperty',
            observedValue: null,
            expected: 'resolvable PropertyValue entity',
            severity: 'info',
            recommendation:
              'The legacy jobLocation.additionalProperty nested-entity relationship could not be resolved from the bounded extraction.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'Legacy additionalProperty nested-entity relationship is not resolvable from the current extraction.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    if (!getEntityTypeNames(pv).includes('PropertyValue')) continue;
    const value = textOf(pv, 'value');
    if (value !== null) {
      values.push(value);
    }
  }

  return { values, findings, partial };
}

/** Validate physical job locations and the remote/hybrid declaration together. */
function validateLocationAndRemote(obs: StructuredDataObservation, ctx: FeatureValidationContext): {
  findings: Finding[];
  partial: boolean;
} {
  const findings: Finding[] = [];
  let partial = false;

  let physicalPlaces = 0;
  let sawVirtual = false;
  let sawUnresolvedLocation = false;
  const legacyTelecommuteValues: string[] = [];

  for (const locP of getPropertyValues(obs, 'jobLocation')) {
    if (locP.valueKind === 'nested' && locP.nestedEntityId) {
      const place = ctx.byId.get(locP.nestedEntityId);
      if (!place) {
        sawUnresolvedLocation = true;
        partial = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'job-location-nested-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: 'jobLocation',
              observedValue: null,
              expected: 'resolvable Place entity',
              severity: 'info',
              recommendation:
                'The jobLocation nested-entity relationship could not be resolved from the bounded extraction.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'Job location nested-entity relationship is not resolvable from the current extraction.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
        continue;
      }
      const legacy = inspectLegacyTelecommute(place, ctx);
      findings.push(...legacy.findings);
      if (legacy.partial) partial = true;
      legacyTelecommuteValues.push(...legacy.values);

      const types = getEntityTypeNames(place);
      if (types.includes('VirtualLocation')) {
        // Not a physical Place.
        sawVirtual = true;
        continue;
      }
      if (!types.includes('Place')) continue;
      physicalPlaces += 1;

      // PostalAddress required.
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
              propertyPath: 'jobLocation.address',
              observedValue: null,
              expected: 'PostalAddress entity',
              severity: 'low',
              recommendation: 'Provide a PostalAddress for the job location.',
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
                propertyPath: 'jobLocation.address',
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
                propertyPath: 'jobLocation.address',
                observedValue: getEntityTypeNames(address).join(', ') || 'none',
                expected: 'PostalAddress',
                severity: 'info',
                recommendation: 'Use a PostalAddress entity for the job location address.',
                measurementState: {
                  kind: 'measured',
                  evidence: { content: `address types=${getEntityTypeNames(address).join(', ')}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        } else {
          // addressCountry required; other subproperties not required.
          const country = textOf(address, 'addressCountry');
          if (country === null) {
            findings.push(
              makeGoogleFeatureFinding(
                {
                  featureId: FEATURE_ID,
                  ruleId: 'missing-address-country',
                  pageUrl: ctx.page.finalUrl,
                  format: address.format,
                  entityType: firstType(address),
                  entityId: address.id,
                  graphScope: address.graphScope,
                  propertyPath: 'jobLocation.address.addressCountry',
                  observedValue: null,
                  expected: 'addressCountry',
                  severity: 'low',
                  recommendation: 'Provide addressCountry on the job location PostalAddress.',
                  measurementState: {
                    kind: 'measured',
                    evidence: { content: 'PostalAddress.addressCountry not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
                  },
                },
                ctx.page as unknown as CrawlPageResult
              )
            );
          }
        }
      } else if (addressP.boundedValue !== null) {
        // Text address: country cannot be verified separately.
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'address-country-not-measured',
              pageUrl: ctx.page.finalUrl,
              format: place.format,
              entityType: firstType(place),
              entityId: place.id,
              graphScope: place.graphScope,
              propertyPath: 'jobLocation.address',
              observedValue: String(addressP.boundedValue),
              expected: 'PostalAddress with addressCountry',
              severity: 'info',
              recommendation: 'Represent the address as a PostalAddress so addressCountry can be validated.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'Address is supplied as text; addressCountry cannot be validated separately.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
    } else {
      sawUnresolvedLocation = true;
    }
  }

  // Remote declaration: exact, case-sensitive TELECOMMUTE. Google supports
  // both the root-level jobLocationType property and the legacy
  // jobLocation.additionalProperty PropertyValue representation.
  const jltValues = getPropertyValues(obs, 'jobLocationType')
    .map((p) => (p.boundedValue === null ? null : String(p.boundedValue)))
    .filter((v): v is string => v !== null);
  const rootTelecommute = jltValues.includes('TELECOMMUTE');
  const legacyTelecommute = legacyTelecommuteValues.includes('TELECOMMUTE');

  // When both representations are present but disagree, report the conflict
  // and do not silently pick one for the remote conditional rules.
  const remoteConflict =
    jltValues.length > 0 &&
    legacyTelecommuteValues.length > 0 &&
    rootTelecommute !== legacyTelecommute;
  if (remoteConflict) {
    partial = true;
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'job-location-type-conflict',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'jobLocationType',
          observedValue: `jobLocationType=${jltValues.join(', ')}; additionalProperty=${legacyTelecommuteValues.join(', ')}`,
          expected: 'consistent TELECOMMUTE declarations across jobLocationType and jobLocation.additionalProperty',
          severity: 'low',
          recommendation:
            'Use one consistent remote declaration. Google accepts TELECOMMUTE either on jobLocationType or on jobLocation.additionalProperty, but the two must not disagree.',
          measurementState: {
            kind: 'measured',
            evidence: {
              content: `jobLocationType=${jltValues.join(', ')}; additionalProperty=${legacyTelecommuteValues.join(', ')}`,
              sourceUrl: ctx.page.finalUrl,
              retrievedAt: new Date(),
            },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  for (const value of jltValues) {
    if (value !== 'TELECOMMUTE') {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-job-location-type',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'jobLocationType',
            observedValue: value,
            expected: 'TELECOMMUTE',
            severity: 'info',
            recommendation: 'Use the exact documented value TELECOMMUTE for fully remote jobs.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `jobLocationType=${value}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  const hasPhysical = physicalPlaces > 0;
  const hasTelecommute = !remoteConflict && (rootTelecommute || legacyTelecommute);

  if (hasTelecommute) {
    // Presence of TELECOMMUTE never proves the visible description states that
    // the job is 100% remote; that content policy cannot be measured here.
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'remote-description-not-measured',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'description',
          observedValue: 'TELECOMMUTE',
          expected: 'visible job description clearly states that the job is 100% remote',
          severity: 'info',
          recommendation:
            'No action; structured data cannot confirm that the visible description satisfies the remote-job content policy.',
          measurementState: {
            kind: 'notMeasured',
            reason:
              'Whether the visible job description states that the job is 100% remote cannot be established from structured data alone.',
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );

    const remoteOnly = !hasPhysical;
    const applicant = validateApplicantLocation(obs, ctx, remoteOnly);
    findings.push(...applicant.findings);
    if (applicant.partial) partial = true;
  } else if (!remoteConflict && !hasPhysical && !sawUnresolvedLocation) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-job-location',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'jobLocation',
          observedValue: sawVirtual ? 'VirtualLocation' : null,
          expected: 'jobLocation (Place with PostalAddress) for on-site jobs',
          severity: 'low',
          recommendation:
            'Provide a Place with a PostalAddress for the job location, or declare a fully remote job with jobLocationType TELECOMMUTE (or the supported legacy jobLocation.additionalProperty declaration).',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'physical jobLocation not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  return { findings, partial };
}

/** Validate applicantLocationRequirements (required only for remote-only jobs). */
function validateApplicantLocation(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext,
  required: boolean
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;
  let satisfied = false;
  let unresolved = false;

  const applicantProps = getPropertyValues(obs, 'applicantLocationRequirements');
  for (const prop of applicantProps) {
    if (prop.valueKind === 'nested' && prop.nestedEntityId) {
      const related = ctx.byId.get(prop.nestedEntityId);
      if (!related) {
        unresolved = true;
        partial = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'applicant-location-nested-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: 'applicantLocationRequirements',
              observedValue: null,
              expected: 'resolvable Country or AdministrativeArea entity',
              severity: 'info',
              recommendation:
                'The applicantLocationRequirements nested-entity relationship could not be resolved from the bounded extraction.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'Applicant location nested-entity relationship is not resolvable from the current extraction.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
        continue;
      }
      // A resolved geographic entity counts as a supplied requirement.
      satisfied = true;
    } else if ((prop.boundedValue ?? '').trim() !== '') {
      satisfied = true;
    }
  }

  if (required && !satisfied && !unresolved) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'remote-missing-applicant-location',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'applicantLocationRequirements',
          observedValue: null,
          expected: 'at least one applicantLocationRequirements for a remote-only job',
          severity: 'low',
          recommendation:
            'For a fully remote job, provide applicantLocationRequirements (eligible country or region).',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'applicantLocationRequirements not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  return { findings, partial };
}

/** Validate employmentType values (exact, case-sensitive). */
function validateEmploymentType(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const findings: Finding[] = [];
  for (const prop of getPropertyValues(obs, 'employmentType')) {
    if (prop.boundedValue === null) continue;
    for (const raw of String(prop.boundedValue).split(',')) {
      const value = raw.trim();
      if (value === '') continue;
      if (!EMPLOYMENT_TYPES.has(value)) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'invalid-employment-type',
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: 'employmentType',
              observedValue: value,
              expected: [...EMPLOYMENT_TYPES].join(', '),
              severity: 'info',
              recommendation: 'Use one of the documented employmentType values with exact casing.',
              measurementState: {
                kind: 'measured',
                evidence: { content: `employmentType=${value}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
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

/** Validate validThrough format and expiration measurement. */
function validateValidThrough(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const findings: Finding[] = [];
  const raw = textOf(obs, 'validThrough');
  if (raw === null) {
    // Optional; never invent an expiration date.
    return findings;
  }
  const parsed = parseIsoDate(raw);
  if (!parsed.valid) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'invalid-valid-through',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'validThrough',
          observedValue: raw,
          expected: 'ISO 8601 date or date-time',
          severity: 'info',
          recommendation: `Provide a valid ISO 8601 validThrough (${parsed.reason ?? 'invalid value'}).`,
          measurementState: {
            kind: 'measured',
            evidence: { content: `validThrough=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  } else {
    // No stable audit timestamp exists in the shared context → cannot judge expiry.
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'expiration-not-measured',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'validThrough',
          observedValue: raw,
          expected: 'expiration status compared against a stable audit timestamp',
          severity: 'info',
          recommendation:
            'No action; expiration status is not measured because no stable audit timestamp is available.',
          measurementState: {
            kind: 'notMeasured',
            reason: 'No stable audit timestamp exists in the shared context, so expiry cannot be determined deterministically.',
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }
  return findings;
}

/** Validate baseSalary (optional) resolving MonetaryAmount/QuantitativeValue. */
function validateBaseSalary(obs: StructuredDataObservation, ctx: FeatureValidationContext): {
  findings: Finding[];
  partial: boolean;
} {
  const findings: Finding[] = [];
  let partial = false;

  for (const salaryP of getPropertyValues(obs, 'baseSalary')) {
    if (salaryP.valueKind === 'nested' && salaryP.nestedEntityId) {
      const salary = ctx.byId.get(salaryP.nestedEntityId);
      if (!salary) {
        partial = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'salary-nested-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: 'baseSalary',
              observedValue: null,
              expected: 'resolvable MonetaryAmount or QuantitativeValue entity',
              severity: 'info',
              recommendation:
                'The baseSalary nested-entity relationship could not be resolved from the bounded extraction.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'Base salary nested-entity relationship is not resolvable from the current extraction.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
        continue;
      }

      const value = numberOf(salary, 'value');
      const min = numberOf(salary, 'minValue');
      const max = numberOf(salary, 'maxValue');

      const hasValueProp = hasValue(salary, 'value');
      const hasMinProp = hasValue(salary, 'minValue');
      const hasMaxProp = hasValue(salary, 'maxValue');

      if (hasValueProp && value === null) {
        findings.push(invalidSalary(salary, ctx, 'value', textOf(salary, 'value')));
      }
      if (hasMinProp && min === null) {
        findings.push(invalidSalary(salary, ctx, 'minValue', textOf(salary, 'minValue')));
      }
      if (hasMaxProp && max === null) {
        findings.push(invalidSalary(salary, ctx, 'maxValue', textOf(salary, 'maxValue')));
      }
      if (!hasValueProp && !hasMinProp && !hasMaxProp) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'missing-salary-value',
              pageUrl: ctx.page.finalUrl,
              format: salary.format,
              entityType: firstType(salary),
              entityId: salary.id,
              graphScope: salary.graphScope,
              propertyPath: 'baseSalary.value',
              observedValue: null,
              expected: 'value, or minValue/maxValue',
              severity: 'info',
              recommendation: 'Provide a salary value or a minimum/maximum range.',
              measurementState: {
                kind: 'measured',
                evidence: { content: 'salary value/minValue/maxValue not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
      if (min !== null && max !== null && min > max) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'invalid-salary-range',
              pageUrl: ctx.page.finalUrl,
              format: salary.format,
              entityType: firstType(salary),
              entityId: salary.id,
              graphScope: salary.graphScope,
              propertyPath: 'baseSalary.minValue/maxValue',
              observedValue: `${min}/${max}`,
              expected: 'minValue <= maxValue',
              severity: 'info',
              recommendation: 'Ensure the salary minimum is not greater than the maximum.',
              measurementState: {
                kind: 'measured',
                evidence: { content: `minValue=${min}, maxValue=${max}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }

      const unitText = textOf(salary, 'unitText');
      if (unitText !== null && !SALARY_UNITS.has(unitText)) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'invalid-salary-unit',
              pageUrl: ctx.page.finalUrl,
              format: salary.format,
              entityType: firstType(salary),
              entityId: salary.id,
              graphScope: salary.graphScope,
              propertyPath: 'baseSalary.unitText',
              observedValue: unitText,
              expected: [...SALARY_UNITS].join(', '),
              severity: 'info',
              recommendation: 'Use a documented unitText value (HOUR, DAY, WEEK, MONTH, YEAR).',
              measurementState: {
                kind: 'measured',
                evidence: { content: `unitText=${unitText}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }

      // Salary source cannot be verified as employer-provided.
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'salary-source-not-measured',
            pageUrl: ctx.page.finalUrl,
            format: salary.format,
            entityType: firstType(salary),
            entityId: salary.id,
            graphScope: salary.graphScope,
            propertyPath: 'baseSalary',
            observedValue: null,
            expected: 'employer-provided salary',
            severity: 'info',
            recommendation:
              'No action; whether the salary is employer-provided (versus estimated) cannot be verified from structured data.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'Salary source (employer-provided vs estimated) is not verifiable from markup alone.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    } else if (salaryP.valueKind === 'string' || salaryP.valueKind === 'number') {
      // A plain value is acceptable presence but cannot be range-validated.
    }
  }

  return { findings, partial };
}

function invalidSalary(salary: StructuredDataObservation, ctx: FeatureValidationContext, field: string, raw: string | null): Finding {
  return makeGoogleFeatureFinding(
    {
      featureId: FEATURE_ID,
      ruleId: 'invalid-salary-value',
      pageUrl: ctx.page.finalUrl,
      format: salary.format,
      entityType: firstType(salary),
      entityId: salary.id,
      graphScope: salary.graphScope,
      propertyPath: `baseSalary.${field}`,
      observedValue: raw,
      expected: 'numeric value',
      severity: 'info',
      recommendation: 'Provide a numeric salary value.',
      measurementState: {
        kind: 'measured',
        evidence: { content: `${field}=${raw ?? 'none'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
      },
    },
    ctx.page as unknown as CrawlPageResult
  );
}

/** Validate directApply (boolean only). */
function validateDirectApply(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const p = getFirstProperty(obs, 'directApply');
  if (!p) return [];
  const ok = p.valueKind === 'boolean' || p.boundedValue === 'true' || p.boundedValue === 'false';
  if (ok) return [];
  return [
    makeGoogleFeatureFinding(
      {
        featureId: FEATURE_ID,
        ruleId: 'invalid-direct-apply',
        pageUrl: ctx.page.finalUrl,
        format: obs.format,
        entityType: firstType(obs),
        entityId: obs.id,
        graphScope: obs.graphScope,
        propertyPath: 'directApply',
        observedValue: p.boundedValue,
        expected: 'boolean (true or false)',
        severity: 'info',
        recommendation: 'directApply must be a boolean value.',
        measurementState: {
          kind: 'measured',
          evidence: { content: `directApply=${p.boundedValue ?? 'none'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
        },
      },
      ctx.page as unknown as CrawlPageResult
    ),
  ];
}

/** Validate identifier (optional PropertyValue) conservatively. */
function validateIdentifier(obs: StructuredDataObservation, ctx: FeatureValidationContext): {
  findings: Finding[];
  partial: boolean;
} {
  const findings: Finding[] = [];
  let partial = false;

  for (const idP of getPropertyValues(obs, 'identifier')) {
    if (idP.valueKind === 'nested' && idP.nestedEntityId) {
      const pv = ctx.byId.get(idP.nestedEntityId);
      if (!pv) {
        partial = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'identifier-nested-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: 'identifier',
              observedValue: null,
              expected: 'resolvable PropertyValue entity',
              severity: 'info',
              recommendation:
                'The identifier nested-entity relationship could not be resolved from the bounded extraction.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'Identifier nested-entity relationship is not resolvable from the current extraction.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
        continue;
      }
      const types = getEntityTypeNames(pv);
      if (!types.includes('PropertyValue')) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'identifier-unexpected-type',
              pageUrl: ctx.page.finalUrl,
              format: pv.format,
              entityType: firstType(pv),
              entityId: pv.id,
              graphScope: pv.graphScope,
              propertyPath: 'identifier',
              observedValue: types.join(', ') || 'none',
              expected: 'PropertyValue',
              severity: 'info',
              recommendation: 'Use a PropertyValue entity for identifier.',
              measurementState: {
                kind: 'measured',
                evidence: { content: `identifier types=${types.join(', ')}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
      if (textOf(pv, 'name') === null) {
        findings.push(missingPropertyValueField(pv, ctx, 'name'));
      }
      if (textOf(pv, 'value') === null) {
        findings.push(missingPropertyValueField(pv, ctx, 'value'));
      }
    }
  }

  return { findings, partial };
}

function missingPropertyValueField(pv: StructuredDataObservation, ctx: FeatureValidationContext, field: string): Finding {
  return makeGoogleFeatureFinding(
    {
      featureId: FEATURE_ID,
      ruleId: `identifier-${field}-missing`,
      pageUrl: ctx.page.finalUrl,
      format: pv.format,
      entityType: firstType(pv),
      entityId: pv.id,
      graphScope: pv.graphScope,
      propertyPath: `identifier.${field}`,
      observedValue: null,
      expected: `PropertyValue.${field}`,
      severity: 'info',
      recommendation: `Consider adding PropertyValue.${field} to the identifier.`,
      measurementState: {
        kind: 'notMeasured',
        reason: `PropertyValue.${field} is not observed; it is advisory, not required.`,
      },
    },
    ctx.page as unknown as CrawlPageResult
  );
}

export const jobPostingValidator: FeatureValidator = {
  featureId: FEATURE_ID,
  applicableTypes: APPLICABLE_TYPES,

  validate(ctx: FeatureValidationContext): GoogleFeatureResult {
    const observations = ctx.observations.filter((o) => APPLICABLE_TYPES.some((t) => o.types.includes(t)));
    const findings: Finding[] = [];
    let partial = false;

    for (const obs of observations) {
      findings.push(...validateTitle(obs, ctx));
      findings.push(...validateDatePosted(obs, ctx));
      findings.push(...validateDescription(obs, ctx));

      const org = validateHiringOrganization(obs, ctx);
      findings.push(...org.findings);
      if (org.partial) partial = true;

      const location = validateLocationAndRemote(obs, ctx);
      findings.push(...location.findings);
      if (location.partial) partial = true;

      findings.push(...validateEmploymentType(obs, ctx));
      findings.push(...validateValidThrough(obs, ctx));

      const salary = validateBaseSalary(obs, ctx);
      findings.push(...salary.findings);
      if (salary.partial) partial = true;

      findings.push(...validateDirectApply(obs, ctx));

      const identifier = validateIdentifier(obs, ctx);
      findings.push(...identifier.findings);
      if (identifier.partial) partial = true;
    }

    return {
      featureId: FEATURE_ID,
      status: computeStatus(findings, partial),
      label: 'Google documented technical checks passed',
      findings,
    };
  },
};
