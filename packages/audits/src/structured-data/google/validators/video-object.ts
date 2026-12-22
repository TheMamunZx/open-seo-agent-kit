/**
 * Google VideoObject feature validator (Phase 5B.2.5).
 *
 * Documentation:
 * https://developers.google.com/search/docs/appearance/structured-data/video
 *
 * Required: name, thumbnailUrl, uploadDate.
 * Recommended (advisory only, never fails validation):
 *   contentUrl, embedUrl, creator/author, creator.url/author.url,
 *   description, duration, expires, ineligibleRegion, regionsAllowed,
 *   interactionStatistic.
 *
 * Clip, BroadcastEvent, and SeekToAction are explicitly out of scope and are
 * not implemented or marked as implemented in this phase.
 *
 * Everything here is derived from bounded structured-data observations. We do
 * not fetch thumbnails, content files, embed players, or creator profiles, and
 * we never claim crawlability, indexability, accessibility, or video quality.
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

const FEATURE_ID = 'video';

const APPLICABLE_TYPES = ['VideoObject'];

const RECOMMENDED_PROPERTIES = [
  'contentUrl',
  'embedUrl',
  'creator',
  'author',
  'description',
  'duration',
  'expires',
  'ineligibleRegion',
  'regionsAllowed',
  'interactionStatistic',
];

const INTERACTION_TYPES = new Set(['WatchAction', 'LikeAction', 'CommentAction', 'ShareAction']);

// ISO 8601 duration: P followed by at least one component (weeks or date/time).
// Matches forms such as PT1M54S, P10M, P1W, PT00H30M5S, P1Y2M3DT4H5M6S.
// A lone "P" or "PT" is invalid; T must be followed by at least one digit.
const ISO8601_DURATION = /^P(?!$)(?:\d+(?:\.\d+)?W|(?:\d+(?:\.\d+)?Y)?(?:\d+(?:\.\d+)?M)?(?:\d+(?:\.\d+)?D)?(?:T(?=\d)(?:\d+(?:\.\d+)?H)?(?:\d+(?:\.\d+)?M)?(?:\d+(?:\.\d+)?S)?)?)$/i;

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

/** True for a valid absolute HTTP(S) URL (never fetched). */
function isValidHttpUrl(value: string): boolean {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

/** True for a valid ISO 8601 duration with at least one component. */
function isValidDuration(value: string): boolean {
  return ISO8601_DURATION.test(value.trim());
}

/** True for a non-negative integer value. */
function isNonNegativeInteger(value: string): boolean {
  const n = Number(value.trim());
  return Number.isInteger(n) && n >= 0;
}

/** Validate the required name (non-empty text). */
function validateName(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const raw = textOf(obs, 'name');
  if (raw !== null) return [];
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
        observedValue: null,
        expected: 'name (non-empty video title)',
        severity: 'low',
        recommendation: 'Provide a VideoObject.name describing the video.',
        measurementState: {
          kind: 'measured',
          evidence: { content: 'name not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
        },
      },
      ctx.page as unknown as CrawlPageResult
    ),
  ];
}

/** Validate the required thumbnailUrl (one or more absolute http(s) URLs). */
function validateThumbnailUrl(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext
): Finding[] {
  const findings: Finding[] = [];
  const props = getPropertyValues(obs, 'thumbnailUrl');
  if (props.length === 0) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-thumbnail-url',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'thumbnailUrl',
          observedValue: null,
          expected: 'thumbnailUrl (one or more absolute http(s) URLs)',
          severity: 'low',
          recommendation: 'Provide at least one thumbnailUrl pointing to the video thumbnail image.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'thumbnailUrl not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
    return findings;
  }

  let sawValid = false;
  for (const prop of props) {
    if (prop.boundedValue === null || String(prop.boundedValue).trim() === '') continue;
    const raw = String(prop.boundedValue).trim();
    if (isValidHttpUrl(raw)) {
      sawValid = true;
    } else {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-thumbnail-url',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'thumbnailUrl',
            observedValue: raw,
            expected: 'absolute http(s) URL',
            severity: 'low',
            recommendation: 'Provide a valid absolute http(s) thumbnailUrl.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `thumbnailUrl=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  if (!sawValid) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-thumbnail-url',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'thumbnailUrl',
          observedValue: null,
          expected: 'at least one valid absolute http(s) thumbnailUrl',
          severity: 'low',
          recommendation: 'Provide at least one valid absolute http(s) thumbnailUrl.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'no valid thumbnailUrl observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  return findings;
}

/** Validate the required uploadDate (ISO 8601 DateTime, timezone optional). */
function validateUploadDate(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const raw = textOf(obs, 'uploadDate');
  if (raw === null) {
    return [
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-upload-date',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'uploadDate',
          observedValue: null,
          expected: 'uploadDate (ISO 8601 DateTime)',
          severity: 'low',
          recommendation: 'Provide a VideoObject.uploadDate in ISO 8601 date-time format.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'uploadDate not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      ),
    ];
  }

  const parsed = parseIsoDate(raw);
  if (!parsed.valid) {
    return [
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'invalid-upload-date',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'uploadDate',
          observedValue: raw,
          expected: 'ISO 8601 date-time (for example 2024-03-31T08:00:00+08:00)',
          severity: 'low',
          recommendation: `Provide a valid ISO 8601 uploadDate (${parsed.reason ?? 'invalid value'}).`,
          measurementState: {
            kind: 'measured',
            evidence: { content: `uploadDate=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      ),
    ];
  }

  // A date-only value is not a complete DateTime; do not treat it as one.
  if (parsed.dateOnly) {
    return [
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'invalid-upload-date',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'uploadDate',
          observedValue: raw,
          expected: 'ISO 8601 date-time with time component',
          severity: 'low',
          recommendation: 'uploadDate must include a time component; a date-only value is not a DateTime.',
          measurementState: {
            kind: 'measured',
            evidence: { content: `uploadDate=${raw} (date-only)`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      ),
    ];
  }

  return [];
}

/** Validate optional contentUrl (absolute http(s) URL, never fetched). */
function validateContentUrl(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const raw = textOf(obs, 'contentUrl');
  if (raw === null) return [];
  if (isValidHttpUrl(raw)) return [];
  return [
    makeGoogleFeatureFinding(
      {
        featureId: FEATURE_ID,
        ruleId: 'invalid-content-url',
        pageUrl: ctx.page.finalUrl,
        format: obs.format,
        entityType: firstType(obs),
        entityId: obs.id,
        graphScope: obs.graphScope,
        propertyPath: 'contentUrl',
        observedValue: raw,
        expected: 'absolute http(s) URL',
        severity: 'info',
        recommendation: 'Provide a valid absolute http(s) contentUrl.',
        measurementState: {
          kind: 'measured',
          evidence: { content: `contentUrl=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
        },
      },
      ctx.page as unknown as CrawlPageResult
    ),
  ];
}

/** Validate optional embedUrl (absolute http(s) URL, never fetched). */
function validateEmbedUrl(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const raw = textOf(obs, 'embedUrl');
  if (raw === null) return [];
  if (isValidHttpUrl(raw)) return [];
  return [
    makeGoogleFeatureFinding(
      {
        featureId: FEATURE_ID,
        ruleId: 'invalid-embed-url',
        pageUrl: ctx.page.finalUrl,
        format: obs.format,
        entityType: firstType(obs),
        entityId: obs.id,
        graphScope: obs.graphScope,
        propertyPath: 'embedUrl',
        observedValue: raw,
        expected: 'absolute http(s) URL',
        severity: 'info',
        recommendation: 'Provide a valid absolute http(s) embedUrl.',
        measurementState: {
          kind: 'measured',
          evidence: { content: `embedUrl=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
        },
      },
      ctx.page as unknown as CrawlPageResult
    ),
  ];
}

/** Validate an optional URL on a creator/author entity. */
function validateCreatorUrl(
  creator: StructuredDataObservation,
  ctx: FeatureValidationContext
): Finding[] {
  const raw = textOf(creator, 'url');
  if (raw === null) return [];
  if (isValidHttpUrl(raw)) return [];
  return [
    makeGoogleFeatureFinding(
      {
        featureId: FEATURE_ID,
        ruleId: 'creator-url-invalid',
        pageUrl: ctx.page.finalUrl,
        format: creator.format,
        entityType: firstType(creator),
        entityId: creator.id,
        graphScope: creator.graphScope,
        propertyPath: 'creator.url',
        observedValue: raw,
        expected: 'absolute http(s) URL',
        severity: 'info',
        recommendation: 'Provide a valid absolute http(s) URL for creator.url.',
        measurementState: {
          kind: 'measured',
          evidence: { content: `creator.url=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
        },
      },
      ctx.page as unknown as CrawlPageResult
    ),
  ];
}

/** Validate creator or author (Person or Organization with name or alternateName). */
function validateCreatorOrAuthor(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;

  for (const propName of ['creator', 'author']) {
    const prop = getFirstProperty(obs, propName);
    if (!prop) continue;

    if (prop.valueKind === 'nested' && prop.nestedEntityId) {
      const creator = ctx.byId.get(prop.nestedEntityId);
      if (!creator) {
        partial = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'creator-nested-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: propName,
              observedValue: null,
              expected: 'resolvable Person or Organization entity',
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

      const types = getEntityTypeNames(creator);
      if (!types.some((t) => t === 'Person' || t === 'Organization')) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'creator-unexpected-type',
              pageUrl: ctx.page.finalUrl,
              format: creator.format,
              entityType: firstType(creator),
              entityId: creator.id,
              graphScope: creator.graphScope,
              propertyPath: propName,
              observedValue: types.join(', ') || 'none',
              expected: 'Person or Organization',
              severity: 'info',
              recommendation: `Use a Person or Organization entity for ${propName}.`,
              measurementState: {
                kind: 'measured',
                evidence: { content: `${propName} types=${types.join(', ')}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }

      const name = textOf(creator, 'name') ?? textOf(creator, 'alternateName');
      if (name === null) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'missing-creator-name',
              pageUrl: ctx.page.finalUrl,
              format: creator.format,
              entityType: firstType(creator),
              entityId: creator.id,
              graphScope: creator.graphScope,
              propertyPath: `${propName}.name`,
              observedValue: null,
              expected: `${propName}.name or ${propName}.alternateName`,
              severity: 'info',
              recommendation: `Provide ${propName}.name or ${propName}.alternateName.`,
              measurementState: {
                kind: 'notMeasured',
                reason: `${propName}.name and ${propName}.alternateName are not observed; advisory only.`,
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }

      findings.push(...validateCreatorUrl(creator, ctx));
    } else if (prop.boundedValue !== null) {
      // Text creator/author value: presence counts, but name cannot be validated as an entity.
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'creator-not-measured',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: propName,
            observedValue: String(prop.boundedValue),
            expected: 'Person or Organization entity',
            severity: 'info',
            recommendation: `Represent ${propName} as a Person or Organization entity so its name can be validated.`,
            measurementState: {
              kind: 'notMeasured',
              reason: `${propName} is not a resolvable entity; its name cannot be validated.`,
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  return { findings, partial };
}

/** Validate optional description (non-empty text, no quality thresholds). */
function validateDescription(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const raw = textOf(obs, 'description');
  if (raw === null) return [];
  return [];
}

/** Validate optional duration (ISO 8601 duration syntax). */
function validateDuration(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const raw = textOf(obs, 'duration');
  if (raw === null) return [];
  if (isValidDuration(raw)) return [];
  return [
    makeGoogleFeatureFinding(
      {
        featureId: FEATURE_ID,
        ruleId: 'invalid-duration',
        pageUrl: ctx.page.finalUrl,
        format: obs.format,
        entityType: firstType(obs),
        entityId: obs.id,
        graphScope: obs.graphScope,
        propertyPath: 'duration',
        observedValue: raw,
        expected: 'ISO 8601 duration (for example PT1M54S)',
        severity: 'info',
        recommendation: 'Provide a valid ISO 8601 duration.',
        measurementState: {
          kind: 'measured',
          evidence: { content: `duration=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
        },
      },
      ctx.page as unknown as CrawlPageResult
    ),
  ];
}

/** Validate optional expires (ISO 8601 DateTime; expiration comparison notMeasured). */
function validateExpires(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const raw = textOf(obs, 'expires');
  if (raw === null) return [];
  const parsed = parseIsoDate(raw);
  if (!parsed.valid) {
    return [
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'invalid-expires',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'expires',
          observedValue: raw,
          expected: 'ISO 8601 date-time',
          severity: 'info',
          recommendation: `Provide a valid ISO 8601 expires value (${parsed.reason ?? 'invalid value'}).`,
          measurementState: {
            kind: 'measured',
            evidence: { content: `expires=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      ),
    ];
  }
  // No stable audit timestamp exists in the shared context → cannot judge expiry.
  return [
    makeGoogleFeatureFinding(
      {
        featureId: FEATURE_ID,
        ruleId: 'expiration-not-measured',
        pageUrl: ctx.page.finalUrl,
        format: obs.format,
        entityType: firstType(obs),
        entityId: obs.id,
        graphScope: obs.graphScope,
        propertyPath: 'expires',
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
    ),
  ];
}

/** Validate optional ineligibleRegion and regionsAllowed consistency. */
function validateRegions(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const ineligible = getPropertyValues(obs, 'ineligibleRegion');
  const allowed = getPropertyValues(obs, 'regionsAllowed');

  const hasIneligible = ineligible.length > 0;
  const hasAllowed = allowed.length > 0;

  if (hasIneligible && hasAllowed) {
    return [
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'region-conflict',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'ineligibleRegion/regionsAllowed',
          observedValue: `ineligibleRegion present and regionsAllowed present`,
          expected: 'use either ineligibleRegion or regionsAllowed, not both',
          severity: 'info',
          recommendation:
            'Provide either ineligibleRegion or regionsAllowed, whichever makes sense for the site, not both.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'both ineligibleRegion and regionsAllowed observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      ),
    ];
  }

  // Geographic verification (geocoding/country validity) cannot be performed
  // from bounded extraction alone; report as notMeasured when present.
  if (hasIneligible || hasAllowed) {
    return [
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'region-verification-not-measured',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: hasIneligible ? 'ineligibleRegion' : 'regionsAllowed',
          observedValue: null,
          expected: 'region validity confirmed against ISO 3166-1',
          severity: 'info',
          recommendation:
            'No action; region validity cannot be geocoded or confirmed from structured data alone.',
          measurementState: {
            kind: 'notMeasured',
            reason: 'Geographic region validity is not verifiable from bounded structured-data extraction.',
          },
        },
        ctx.page as unknown as CrawlPageResult
      ),
    ];
  }

  return [];
}

/** Validate optional interactionStatistic (InteractionCounter with documented interaction types). */
function validateInteractionStatistic(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;

  for (const prop of getPropertyValues(obs, 'interactionStatistic')) {
    if (prop.valueKind !== 'nested' || !prop.nestedEntityId) continue;

    const ic = ctx.byId.get(prop.nestedEntityId);
    if (!ic) {
      partial = true;
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'interaction-statistic-nested-unresolvable',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'interactionStatistic',
            observedValue: null,
            expected: 'resolvable InteractionCounter entity',
            severity: 'info',
            recommendation:
              'The interactionStatistic nested-entity relationship could not be resolved from the bounded extraction.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'InteractionCounter nested-entity relationship is not resolvable from the current extraction.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    const types = getEntityTypeNames(ic);
    if (!types.includes('InteractionCounter')) {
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
            propertyPath: 'interactionStatistic',
            observedValue: types.join(', ') || 'none',
            expected: 'InteractionCounter',
            severity: 'info',
            recommendation: 'Use an InteractionCounter entity for interactionStatistic.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `interactionStatistic types=${types.join(', ')}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }

    // interactionType: WatchAction, LikeAction, CommentAction, or ShareAction.
    const typeProp = getFirstProperty(ic, 'interactionType');
    if (typeProp && typeProp.valueKind === 'nested' && typeProp.nestedEntityId) {
      const it = ctx.byId.get(typeProp.nestedEntityId);
      if (it) {
        const itTypes = getEntityTypeNames(it);
        if (!itTypes.some((t) => INTERACTION_TYPES.has(t))) {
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
                propertyPath: 'interactionStatistic.interactionType',
                observedValue: itTypes.join(', ') || 'none',
                expected: [...INTERACTION_TYPES].join(', '),
                severity: 'info',
                recommendation: 'Use a documented interactionType (WatchAction, LikeAction, CommentAction, ShareAction).',
                measurementState: {
                  kind: 'measured',
                  evidence: { content: `interactionType=${itTypes.join(', ')}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        }
      } else {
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
              propertyPath: 'interactionStatistic.interactionType',
              observedValue: null,
              expected: 'resolvable interaction type entity',
              severity: 'info',
              recommendation: 'The interactionType nested-entity relationship could not be resolved from the bounded extraction.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'InteractionType nested-entity relationship is not resolvable from the current extraction.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
    } else if (typeProp && typeProp.boundedValue !== null) {
      const raw = String(typeProp.boundedValue);
      const local = raw.replace(/^https?:\/\/schema\.org\//i, '').replace(/^schema:/i, '');
      if (!INTERACTION_TYPES.has(local)) {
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
              propertyPath: 'interactionStatistic.interactionType',
              observedValue: raw,
              expected: [...INTERACTION_TYPES].join(', '),
              severity: 'info',
              recommendation: 'Use a documented interactionType (WatchAction, LikeAction, CommentAction, ShareAction).',
              measurementState: {
                kind: 'measured',
                evidence: { content: `interactionType=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }
    }

    // userInteractionCount: non-negative integer.
    const countProp = getFirstProperty(ic, 'userInteractionCount');
    if (countProp && countProp.boundedValue !== null) {
      const raw = String(countProp.boundedValue).trim();
      if (!isNonNegativeInteger(raw)) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'invalid-interaction-count',
              pageUrl: ctx.page.finalUrl,
              format: ic.format,
              entityType: firstType(ic),
              entityId: ic.id,
              graphScope: ic.graphScope,
              propertyPath: 'interactionStatistic.userInteractionCount',
              observedValue: raw,
              expected: 'non-negative integer',
              severity: 'info',
              recommendation: 'Provide a non-negative integer userInteractionCount.',
              measurementState: {
                kind: 'measured',
                evidence: { content: `userInteractionCount=${raw}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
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

export const videoObjectValidator: FeatureValidator = {
  featureId: FEATURE_ID,
  applicableTypes: APPLICABLE_TYPES,

  validate(ctx: FeatureValidationContext): GoogleFeatureResult {
    const observations = ctx.observations.filter((o) => APPLICABLE_TYPES.some((t) => o.types.includes(t)));
    const findings: Finding[] = [];
    let partial = false;

    for (const obs of observations) {
      findings.push(...validateName(obs, ctx));
      findings.push(...validateThumbnailUrl(obs, ctx));
      findings.push(...validateUploadDate(obs, ctx));

      findings.push(...validateContentUrl(obs, ctx));
      findings.push(...validateEmbedUrl(obs, ctx));

      const creator = validateCreatorOrAuthor(obs, ctx);
      findings.push(...creator.findings);
      if (creator.partial) partial = true;

      findings.push(...validateDescription(obs, ctx));
      findings.push(...validateDuration(obs, ctx));
      findings.push(...validateExpires(obs, ctx));
      findings.push(...validateRegions(obs, ctx));

      const interaction = validateInteractionStatistic(obs, ctx);
      findings.push(...interaction.findings);
      if (interaction.partial) partial = true;

      // Recommended properties are advisory only; omissions never fail validation.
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
                recommendation: `Consider adding the recommended "${rec}" property to the VideoObject entity.`,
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
    }

    return {
      featureId: FEATURE_ID,
      status: computeStatus(findings, partial),
      label: 'Google documented technical checks passed',
      findings,
    };
  },
};
