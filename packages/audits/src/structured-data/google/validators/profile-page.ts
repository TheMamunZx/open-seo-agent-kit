/**
 * Google ProfilePage structured data validator (Phase 5B.2.10).
 *
 * Documentation:
 * https://developers.google.com/search/docs/appearance/structured-data/profile-page
 *
 * Supports:
 *   - ProfilePage (and active Schema.org subtypes confirmed by registry ancestry)
 *   - Person or Organization mainEntity (with established active subtypes)
 *   - agentInteractionStatistic and interactionStatistic InteractionCounter validation
 *   - Recommended identity, date, image, and sameAs properties
 *   - Optional hasPart activity references
 *
 * Out of scope:
 *   - Independently matching Person, Organization, DiscussionForumPosting,
 *     SocialMediaPosting, QAPage, Article, or Recipe
 *   - Recursively running unrelated Article, Recipe, Q&A, or DiscussionForum
 *     validation on hasPart activity references
 *
 * Everything here is derived from bounded structured-data observations. No
 * external URLs, profiles, images, or videos are fetched; technical validation
 * never implies profile authenticity, website affiliation, or Google appearance.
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

const FEATURE_ID = 'profile-page';

const APPLICABLE_TYPES = ['ProfilePage'];

const AGENT_INTERACTION_TYPES = new Set(['FollowAction', 'LikeAction', 'WriteAction', 'ShareAction']);
const INCOMING_INTERACTION_TYPES = new Set(['FollowAction', 'LikeAction', 'BefriendAction']);

const PAGE_RECOMMENDED = ['dateCreated', 'dateModified'] as const;
const PERSON_ORG_RECOMMENDED = [
  'alternateName',
  'description',
  'identifier',
  'image',
  'sameAs',
] as const;

const TEXT_PROPERTIES = ['alternateName', 'description', 'identifier'] as const;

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

/** True when an observation is a ProfilePage (or established active subtype). */
function isProfilePageEntity(
  obs: StructuredDataObservation,
  registry: VocabularyRegistry
): boolean {
  const types = getEntityTypeNames(obs);
  return types.some((t) => isTypeOrEstablishedSubtype(t, 'ProfilePage', registry));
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

/** Validate optional recommended ISO 8601 date on the ProfilePage (dateCreated/dateModified). */
function validateRecommendedDate(
  obs: StructuredDataObservation,
  field: 'dateCreated' | 'dateModified',
  ctx: FeatureValidationContext,
  prefix: string
): Finding[] {
  const findings: Finding[] = [];
  const prop = getFirstProperty(obs, field);
  if (!prop) return findings;
  const raw = prop.boundedValue !== null ? String(prop.boundedValue).trim() : '';
  if (raw === '') return findings;
  if (!parseIsoDate(raw).valid) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: `invalid-${field}`,
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: `${prefix}.${field}`,
          observedValue: prop.boundedValue,
          expected: 'ISO 8601 date or date-time',
          severity: 'info',
          recommendation: `Provide a valid ISO 8601 value for ${field}.`,
          measurementState: {
            kind: 'measured',
            evidence: { content: `${field}=${raw || 'empty'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }
  return findings;
}

/** Validate optional recommended text properties (non-empty when supplied). */
function validateTextProperties(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext,
  prefix: string
): Finding[] {
  const findings: Finding[] = [];
  for (const field of TEXT_PROPERTIES) {
    const prop = getFirstProperty(obs, field);
    if (!prop || prop.boundedValue === null) continue;
    const raw = String(prop.boundedValue).trim();
    if (raw === '') {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-text-property',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: `${prefix}.${field}`,
            observedValue: prop.boundedValue,
            expected: 'non-empty text',
            severity: 'info',
            recommendation: `Provide a non-empty value for ${field} when supplied.`,
            measurementState: {
              kind: 'measured',
              evidence: { content: `${field} empty or whitespace`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }
  return findings;
}

/** Validate optional image property (URL or ImageObject; never fetched). */
function validateImageProperty(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext,
  prefix: string
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;

  for (const prop of getPropertyValues(obs, 'image')) {
    if (prop.valueKind === 'nested') {
      const target = resolveInScope(obs, prop.nestedEntityId, ctx);
      if (!target) {
        partial = true;
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'image-nested-unresolvable',
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: `${prefix}.image`,
              observedValue: null,
              expected: 'resolvable ImageObject entity',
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
        continue;
      }
      const types = getEntityTypeNames(target);
      if (!types.some((t) => isTypeOrEstablishedSubtype(t, 'ImageObject', ctx.registry))) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'invalid-image-type',
              pageUrl: ctx.page.finalUrl,
              format: target.format,
              entityType: firstType(target),
              entityId: target.id,
              graphScope: target.graphScope,
              propertyPath: `${prefix}.image`,
              observedValue: types.join(', ') || 'none',
              expected: 'ImageObject',
              severity: 'info',
              recommendation: 'Use an ImageObject entity or supported URL reference for image.',
              measurementState: {
                kind: 'measured',
                evidence: { content: `image types=${types.join(', ') || 'none'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
        continue;
      }
      for (const urlField of ['url', 'contentUrl'] as const) {
        for (const uProp of getPropertyValues(target, urlField)) {
          const rawUrl = uProp.boundedValue !== null ? String(uProp.boundedValue).trim() : '';
          if (rawUrl === '' || !isValidHttpUrl(rawUrl)) {
            findings.push(
              makeGoogleFeatureFinding(
                {
                  featureId: FEATURE_ID,
                  ruleId: 'invalid-image-url',
                  pageUrl: ctx.page.finalUrl,
                  format: target.format,
                  entityType: firstType(target),
                  entityId: target.id,
                  graphScope: target.graphScope,
                  propertyPath: `${prefix}.image.${urlField}`,
                  observedValue: uProp.boundedValue,
                  expected: 'absolute http(s) URL',
                  severity: 'info',
                  recommendation: `Provide a valid absolute http(s) URL for image.${urlField}.`,
                  measurementState: {
                    kind: 'measured',
                    evidence: { content: `image.${urlField}=${rawUrl || 'empty'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
                  },
                },
                ctx.page as unknown as CrawlPageResult
              )
            );
          }
        }
      }
      continue;
    }
    const raw = prop.boundedValue !== null ? String(prop.boundedValue).trim() : '';
    if (raw === '' || !isValidHttpUrl(raw)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-image-url',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: `${prefix}.image`,
            observedValue: prop.boundedValue,
            expected: 'absolute http(s) URL or ImageObject',
            severity: 'info',
            recommendation: 'Provide a valid absolute http(s) URL or ImageObject for image.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `image=${raw || 'empty'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  return { findings, partial };
}

/** Validate optional sameAs property (one or multiple absolute HTTP(S) URLs; never fetched). */
function validateSameAs(
  obs: StructuredDataObservation,
  ctx: FeatureValidationContext,
  prefix: string
): Finding[] {
  const findings: Finding[] = [];
  for (const prop of getPropertyValues(obs, 'sameAs')) {
    const raw = prop.boundedValue !== null ? String(prop.boundedValue).trim() : '';
    if (raw === '' || !isValidHttpUrl(raw)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'invalid-sameAs-url',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: `${prefix}.sameAs`,
            observedValue: prop.boundedValue,
            expected: 'absolute http(s) URL',
            severity: 'info',
            recommendation: 'Provide a valid absolute http(s) URL for sameAs.',
            measurementState: {
              kind: 'measured',
              evidence: { content: `sameAs=${raw || 'empty'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }
  return findings;
}

/** Validate optional hasPart activity references without making them mandatory. */
function validateHasPart(
  owner: StructuredDataObservation,
  ctx: FeatureValidationContext,
  prefix: string
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;

  for (const prop of getPropertyValues(owner, 'hasPart')) {
    if (prop.valueKind !== 'nested') {
      const raw = prop.boundedValue !== null ? String(prop.boundedValue).trim() : '';
      if (raw === '' || !isValidHttpUrl(raw)) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'invalid-hasPart-url',
              pageUrl: ctx.page.finalUrl,
              format: owner.format,
              entityType: firstType(owner),
              entityId: owner.id,
              graphScope: owner.graphScope,
              propertyPath: `${prefix}.hasPart`,
              observedValue: prop.boundedValue,
              expected: 'absolute http(s) URL or nested activity entity',
              severity: 'info',
              recommendation: 'Provide a valid absolute http(s) URL or nested entity for hasPart.',
              measurementState: {
                kind: 'measured',
                evidence: { content: `hasPart=${raw || 'empty'}`, sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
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
            ruleId: 'hasPart-nested-unresolvable',
            pageUrl: ctx.page.finalUrl,
            format: owner.format,
            entityType: firstType(owner),
            entityId: owner.id,
            graphScope: owner.graphScope,
            propertyPath: `${prefix}.hasPart`,
            observedValue: null,
            expected: 'resolvable activity entity',
            severity: 'info',
            recommendation:
              'The hasPart nested-entity relationship could not be resolved from the bounded extraction.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'hasPart nested-entity relationship is not resolvable from the current extraction.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
    }
  }

  return { findings, partial };
}

/** Validate InteractionCounter statistics for agentInteractionStatistic or interactionStatistic. */
function validateInteractionStatistic(
  owner: StructuredDataObservation,
  propName: 'interactionStatistic' | 'agentInteractionStatistic',
  allowedTypes: Set<string>,
  ctx: FeatureValidationContext,
  prefix: string,
  statsState: { observedValidCounter: boolean }
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;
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

    // Validate property-specific interactionType (exact documented action types only)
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

/** Normalize a Schema.org term value (full URL or schema: prefix) preserving case. */
function localTerm(raw: string): string {
  return raw
    .trim()
    .replace(/^https?:\/\/schema\.org\//i, '')
    .replace(/^schema:/i, '');
}

/** Validate identity: name or alternateName must be non-empty. */
function validateIdentity(
  owner: StructuredDataObservation,
  ctx: FeatureValidationContext,
  prefix: string
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  const name = textOf(owner, 'name');
  const alternateName = textOf(owner, 'alternateName');

  if (name !== null || alternateName !== null) {
    return { findings, partial: false };
  }

  findings.push(
    makeGoogleFeatureFinding(
      {
        featureId: FEATURE_ID,
        ruleId: 'missing-profile-identity',
        pageUrl: ctx.page.finalUrl,
        format: owner.format,
        entityType: firstType(owner),
        entityId: owner.id,
        graphScope: owner.graphScope,
        propertyPath: `${prefix}.name`,
        observedValue: null,
        expected: 'non-empty name or alternateName',
        severity: 'low',
        recommendation: 'Provide a non-empty name or alternateName for the Person or Organization mainEntity.',
        measurementState: {
          kind: 'measured',
          evidence: { content: 'name and alternateName not observed or empty', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
        },
      },
      ctx.page as unknown as CrawlPageResult
    )
  );

  return { findings, partial: false };
}

/** Validate recommended Person/Organization properties on the resolved main entity. */
function validatePersonOrgProperties(
  owner: StructuredDataObservation,
  ctx: FeatureValidationContext,
  prefix: string,
  statsState: { observedValidCounter: boolean }
): { findings: Finding[]; partial: boolean } {
  const findings: Finding[] = [];
  let partial = false;

  findings.push(...validateTextProperties(owner, ctx, prefix));
  findings.push(...validateSameAs(owner, ctx, prefix));

  const imgRes = validateImageProperty(owner, ctx, prefix);
  findings.push(...imgRes.findings);
  if (imgRes.partial) partial = true;

  const agentRes = validateInteractionStatistic(
    owner,
    'agentInteractionStatistic',
    AGENT_INTERACTION_TYPES,
    ctx,
    prefix,
    statsState
  );
  findings.push(...agentRes.findings);
  if (agentRes.partial) partial = true;

  const incomingRes = validateInteractionStatistic(
    owner,
    'interactionStatistic',
    INCOMING_INTERACTION_TYPES,
    ctx,
    prefix,
    statsState
  );
  findings.push(...incomingRes.findings);
  if (incomingRes.partial) partial = true;

  // Advisory omitted recommended interaction counters
  const present = new Set(owner.propertyNames);
  for (const rec of ['agentInteractionStatistic', 'interactionStatistic'] as const) {
    if (!present.has(rec)) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'recommended-property-missing',
            pageUrl: ctx.page.finalUrl,
            format: owner.format,
            entityType: firstType(owner),
            entityId: owner.id,
            graphScope: owner.graphScope,
            propertyPath: `${prefix}.${rec}`,
            observedValue: null,
            expected: `${rec} (recommended)`,
            severity: 'info',
            recommendation: `Consider adding the recommended "${rec}" property to the Person or Organization mainEntity.`,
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

  return { findings, partial };
}

export const profilePageValidator: FeatureValidator = {
  featureId: FEATURE_ID,
  applicableTypes: APPLICABLE_TYPES,
  matches: isProfilePageEntity,
  validate(ctx: FeatureValidationContext): GoogleFeatureResult {
    const findings: Finding[] = [];
    let partial = false;

    const profiles = ctx.observations.filter((o) => isProfilePageEntity(o, ctx.registry));

    // Group profiles by format + graphScope so unrelated graphs/formats never merge.
    const byScope = new Map<string, StructuredDataObservation[]>();
    for (const profile of profiles) {
      const key = `${profile.format}:${profile.graphScope}`;
      const list = byScope.get(key) ?? [];
      list.push(profile);
      byScope.set(key, list);
    }

    for (const scopeProfiles of byScope.values()) {
      for (let i = 0; i < scopeProfiles.length; i++) {
        const profile = scopeProfiles[i]!;
        const statsState = { observedValidCounter: false };
        const prefix = 'profile';

        if (i > 0) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'multiple-profile-page',
                pageUrl: ctx.page.finalUrl,
                format: profile.format,
                entityType: firstType(profile),
                entityId: profile.id,
                graphScope: profile.graphScope,
                propertyPath: 'ProfilePage',
                observedValue: String(scopeProfiles.length),
                expected: 'exactly one ProfilePage definition per page scope',
                severity: 'low',
                recommendation: 'Define only one ProfilePage entity per page.',
                measurementState: {
                  kind: 'measured',
                  evidence: {
                    content: `${scopeProfiles.length} ProfilePage entities observed in ${profile.format}:${profile.graphScope}`,
                    sourceUrl: ctx.page.finalUrl,
                    retrievedAt: new Date(),
                  },
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        }

        // Recommended page-level dates (advisory only)
        for (const field of PAGE_RECOMMENDED) {
          findings.push(...validateRecommendedDate(profile, field, ctx, prefix));
        }

        // Optional hasPart activity references (never mandatory)
        const hasPartRes = validateHasPart(profile, ctx, prefix);
        findings.push(...hasPartRes.findings);
        if (hasPartRes.partial) partial = true;

        const mainEntityProps = getPropertyValues(profile, 'mainEntity');

        if (mainEntityProps.length === 0) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'missing-main-entity',
                pageUrl: ctx.page.finalUrl,
                format: profile.format,
                entityType: firstType(profile),
                entityId: profile.id,
                graphScope: profile.graphScope,
                propertyPath: 'mainEntity',
                observedValue: null,
                expected: 'mainEntity (Person or Organization)',
                severity: 'low',
                recommendation: 'Provide a mainEntity resolving to a single Person or Organization entity.',
                measurementState: {
                  kind: 'measured',
                  evidence: { content: 'ProfilePage.mainEntity not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        } else {
          if (mainEntityProps.length > 1) {
            findings.push(
              makeGoogleFeatureFinding(
                {
                  featureId: FEATURE_ID,
                  ruleId: 'multiple-main-entity',
                  pageUrl: ctx.page.finalUrl,
                  format: profile.format,
                  entityType: firstType(profile),
                  entityId: profile.id,
                  graphScope: profile.graphScope,
                  propertyPath: 'mainEntity',
                  observedValue: String(mainEntityProps.length),
                  expected: 'exactly one Person or Organization under ProfilePage.mainEntity',
                  severity: 'low',
                  recommendation: 'Use ProfilePage for a single primary person or organization.',
                  measurementState: {
                    kind: 'measured',
                    evidence: {
                      content: `${mainEntityProps.length} mainEntity values observed on ProfilePage`,
                      sourceUrl: ctx.page.finalUrl,
                      retrievedAt: new Date(),
                    },
                  },
                },
                ctx.page as unknown as CrawlPageResult
              )
            );
          }

          for (const prop of mainEntityProps) {
            if (prop.valueKind !== 'nested') {
              findings.push(
                makeGoogleFeatureFinding(
                  {
                    featureId: FEATURE_ID,
                    ruleId: 'main-entity-not-entity',
                    pageUrl: ctx.page.finalUrl,
                    format: profile.format,
                    entityType: firstType(profile),
                    entityId: profile.id,
                    graphScope: profile.graphScope,
                    propertyPath: 'mainEntity',
                    observedValue: prop.boundedValue,
                    expected: 'Person or Organization entity',
                    severity: 'low',
                    recommendation: 'Represent ProfilePage.mainEntity as a nested Person or Organization entity.',
                    measurementState: {
                      kind: 'measured',
                      evidence: {
                        content: `mainEntity=${prop.boundedValue ?? 'none'}`,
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

            const mainEntity = resolveInScope(profile, prop.nestedEntityId, ctx);
            if (!mainEntity) {
              partial = true;
              findings.push(
                makeGoogleFeatureFinding(
                  {
                    featureId: FEATURE_ID,
                    ruleId: 'main-entity-nested-unresolvable',
                    pageUrl: ctx.page.finalUrl,
                    format: profile.format,
                    entityType: firstType(profile),
                    entityId: profile.id,
                    graphScope: profile.graphScope,
                    propertyPath: 'mainEntity',
                    observedValue: null,
                    expected: 'resolvable Person or Organization entity',
                    severity: 'info',
                    recommendation:
                      'The mainEntity nested-entity relationship could not be resolved from the bounded extraction.',
                    measurementState: {
                      kind: 'notMeasured',
                      reason: 'mainEntity nested-entity relationship is not resolvable from the current extraction.',
                    },
                  },
                  ctx.page as unknown as CrawlPageResult
                )
              );
              continue;
            }

            const types = getEntityTypeNames(mainEntity);
            const isPersonOrg = types.some(
              (t) =>
                isTypeOrEstablishedSubtype(t, 'Person', ctx.registry) ||
                isTypeOrEstablishedSubtype(t, 'Organization', ctx.registry)
            );
            if (!isPersonOrg) {
              findings.push(
                makeGoogleFeatureFinding(
                  {
                    featureId: FEATURE_ID,
                    ruleId: 'main-entity-unexpected-type',
                    pageUrl: ctx.page.finalUrl,
                    format: mainEntity.format,
                    entityType: firstType(mainEntity),
                    entityId: mainEntity.id,
                    graphScope: mainEntity.graphScope,
                    propertyPath: 'mainEntity',
                    observedValue: types.join(', ') || 'none',
                    expected: 'Person or Organization',
                    severity: 'low',
                    recommendation: 'Use a Person or Organization entity for ProfilePage.mainEntity.',
                    measurementState: {
                      kind: 'measured',
                      evidence: {
                        content: `mainEntity types=${types.join(', ') || 'none'}`,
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

            // Identity: name or alternateName
            const idRes = validateIdentity(mainEntity, ctx, 'mainEntity');
            findings.push(...idRes.findings);

            // Recommended Person/Organization properties
            const personOrgRes = validatePersonOrgProperties(mainEntity, ctx, 'mainEntity', statsState);
            findings.push(...personOrgRes.findings);
            if (personOrgRes.partial) partial = true;
          }
        }

        // Unverifiable page-focus, affiliation, and identity eligibility boundary
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'page-eligibility-not-measured',
              pageUrl: ctx.page.finalUrl,
              format: profile.format,
              entityType: firstType(profile),
              entityId: profile.id,
              graphScope: profile.graphScope,
              propertyPath: 'ProfilePage',
              observedValue: null,
              expected: 'single person/organization page focus, website affiliation, and visible content match',
              severity: 'info',
              recommendation:
                'No action; whether the visible page focuses on a single person or organization and is affiliated with the website cannot be confirmed from markup.',
              measurementState: {
                kind: 'notMeasured',
                reason:
                  'Page intent, website affiliation, visible content parity, and profile identity cannot be verified from static structured data.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );

        // Interaction counter authenticity remains unverifiable from markup
        if (statsState.observedValidCounter) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'interaction-authenticity-not-measured',
                pageUrl: ctx.page.finalUrl,
                format: profile.format,
                entityType: firstType(profile),
                entityId: profile.id,
                graphScope: profile.graphScope,
                propertyPath: 'mainEntity.interactionStatistic',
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
