/**
 * Google Recipe feature validator (Phase 5B.2.2).
 *
 * Official documentation:
 * https://developers.google.com/search/docs/appearance/structured-data/recipe
 * Verification date: 2026-12-07.
 *
 * Required: name (usable text), image (URL or resolvable ImageObject).
 *
 * Recommended (informational only, never eligibility errors):
 * aggregateRating, author, cookTime, datePublished, description, keywords,
 * nutrition.calories, prepTime, recipeCategory, recipeCuisine,
 * recipeIngredient, recipeInstructions, recipeYield, totalTime, video.
 *
 * Conditional:
 * 1. If nutrition.calories is present, recipeYield must be provided.
 * 2. prepTime and cookTime should be used together when applicable.
 * 3. totalTime may be supplied as an alternative to cookTime + prepTime.
 *
 * Durations use ISO 8601 (PT...) syntax. Date/DateTime values are distinguished
 * from Duration values. No arbitrary time limits are imposed.
 *
 * Recipe-carousel eligibility is NOT validated in this phase.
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

const FEATURE_ID = 'recipe';

const APPLICABLE_TYPES = ['Recipe'];

const RECOMMENDED_PROPERTIES = [
  'aggregateRating',
  'author',
  'cookTime',
  'datePublished',
  'description',
  'keywords',
  'nutrition.calories',
  'prepTime',
  'recipeCategory',
  'recipeCuisine',
  'recipeIngredient',
  'recipeInstructions',
  'recipeYield',
  'totalTime',
  'video',
];

/** ISO 8601 duration (PT...H...M...S) - at least one component. */
const ISO8601_DURATION = /^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/i;

function firstType(obs: StructuredDataObservation): string | null {
  const names = getEntityTypeNames(obs);
  return names.length ? names[0] ?? null : null;
}

/** True for a valid ISO 8601 duration with at least one component. */
function isValidDuration(value: string): boolean {
  const m = value.match(ISO8601_DURATION);
  if (!m) return false;
  return Boolean(m[1] || m[2] || m[3]);
}

/** True for an ISO 8601 date or date-time (distinct from a Duration). */
function isDateTime(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value);
}

/** Validate the name and image required properties. */
function validateRequired(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const findings: Finding[] = [];

  const nameP = getFirstProperty(obs, 'name');
  if (!nameP || (nameP.boundedValue ?? '') === '') {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'missing-recipe-name',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'name',
          observedValue: null,
          expected: 'name (usable text value)',
          severity: 'low',
          recommendation: 'Provide a name for the Recipe entity.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'name not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  const imageValues = getPropertyValues(obs, 'image');
  let hasImage = false;
  let imageUnresolved = false;
  for (const image of imageValues) {
    if (image.valueKind === 'url' || image.valueKind === 'string') {
      hasImage = true; // never fetched
    } else if (image.valueKind === 'nested' && image.nestedEntityId) {
      const related = ctx.byId.get(image.nestedEntityId);
      if (related && getEntityTypeNames(related).includes('ImageObject')) {
        hasImage = true;
      } else if (!related) {
        imageUnresolved = true;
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
          ruleId: 'missing-recipe-image',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'image',
          observedValue: null,
          expected: 'image URL or ImageObject',
          severity: 'low',
          recommendation: 'Provide at least one image URL or ImageObject for the Recipe entity.',
          measurementState: {
            kind: 'measured',
            evidence: { content: 'image not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  return findings;
}

/** Informational findings for absent recommended properties. */
function validateRecommended(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const findings: Finding[] = [];
  const present = new Set(obs.propertyNames);
  for (const rec of RECOMMENDED_PROPERTIES) {
    if (present.has(rec)) continue;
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
          recommendation: `Consider adding the recommended "${rec}" property to the Recipe entity.`,
          measurementState: {
            kind: 'notMeasured',
            reason: `Recommended property "${rec}" is not observed; it is advisory, not required.`,
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }
  return findings;
}

/** Conditional rules. */
function validateConditionals(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const findings: Finding[] = [];
  const present = new Set(obs.propertyNames);

  // Rule 1: nutrition.calories requires recipeYield.
  const caloriesP = getFirstProperty(obs, 'nutrition.calories');
  const hasCalories = Boolean(caloriesP && caloriesP.boundedValue !== null);
  if (hasCalories) {
    const yieldP = getFirstProperty(obs, 'recipeYield');
    if (!yieldP || (yieldP.boundedValue ?? '') === '') {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'calories-without-recipe-yield',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'recipeYield',
            observedValue: null,
            expected: 'recipeYield (required when nutrition.calories is present)',
            severity: 'low',
            recommendation: 'When nutrition.calories is provided, recipeYield must also be supplied.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: 'nutrition.calories present but recipeYield not observed',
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

  // Rule 2: prepTime and cookTime used together (informational).
  const hasPrep = present.has('prepTime');
  const hasCook = present.has('cookTime');
  const hasTotal = present.has('totalTime');
  if (hasPrep !== hasCook) {
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'prep-cook-time-unpaired',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: hasPrep ? 'cookTime' : 'prepTime',
          observedValue: hasPrep ? 'prepTime only' : 'cookTime only',
          expected: 'prepTime and cookTime together, or totalTime',
          severity: 'info',
          recommendation: hasTotal
            ? 'totalTime is supplied, which can stand in for cookTime + prepTime.'
            : 'Use prepTime and cookTime together, or supply totalTime.',
          measurementState: {
            kind: 'notMeasured',
            reason: 'prepTime and cookTime are recommended to be used together when applicable.',
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }

  return findings;
}

/** Duration syntax for prepTime / cookTime / totalTime when supplied. */
function validateDurations(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const findings: Finding[] = [];
  for (const prop of ['prepTime', 'cookTime', 'totalTime']) {
    const p = getFirstProperty(obs, prop);
    if (!p || p.boundedValue === null) continue;
    const value = String(p.boundedValue);
    // Distinguish Date/DateTime from Duration; only flag values that are neither.
    if (isValidDuration(value) || isDateTime(value)) continue;
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'invalid-duration',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: prop,
          observedValue: value,
          expected: 'ISO 8601 duration (for example PT30M)',
          severity: 'low',
          recommendation: `Provide a valid ISO 8601 duration for ${prop}.`,
          measurementState: {
            kind: 'measured',
            evidence: {
              content: `${prop}=${value}`,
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

/** Instructions: text, HowToStep, HowToSection, nested itemListElement. */
function validateInstructions(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const findings: Finding[] = [];
  for (const instr of getPropertyValues(obs, 'recipeInstructions')) {
    if (instr.valueKind !== 'nested' || !instr.nestedEntityId) continue;
    const related = ctx.byId.get(instr.nestedEntityId);
    if (!related) {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'instructions-nested-unresolvable',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'recipeInstructions',
            observedValue: null,
            expected: 'HowToStep or HowToSection entity',
            severity: 'info',
            recommendation:
              'The recipeInstructions nested-entity relationship could not be resolved from the bounded extraction.',
            measurementState: {
              kind: 'notMeasured',
              reason: 'Instructions nested-entity relationship is not resolvable from the current extraction.',
            },
          },
          ctx.page as unknown as CrawlPageResult
        )
      );
      continue;
    }
    const types = getEntityTypeNames(related);
    if (types.includes('HowToStep')) {
      const text = getFirstProperty(related, 'text') ?? getFirstProperty(related, 'name');
      const itemList = getPropertyValues(related, 'itemListElement');
      if ((!text || (text.boundedValue ?? '') === '') && itemList.length === 0) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'howto-step-empty',
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: firstType(obs),
              entityId: related.id,
              graphScope: related.graphScope,
              propertyPath: 'recipeInstructions',
              observedValue: 'HowToStep without text or itemListElement',
              expected: 'text or itemListElement in HowToStep',
              severity: 'info',
              recommendation: 'Provide text or itemListElement content for the HowToStep.',
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: 'HowToStep observed without content',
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
    // HowToSection is a valid structure; nested steps resolve through itemListElement.
  }
  return findings;
}

/** Author nested resolution: unresolved relationships are notMeasured, never fabricated failures. */
function validateAuthor(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const findings: Finding[] = [];
  for (const author of getPropertyValues(obs, 'author')) {
    if (author.valueKind !== 'nested' || !author.nestedEntityId) continue;
    if (ctx.byId.get(author.nestedEntityId)) continue;
    findings.push(
      makeGoogleFeatureFinding(
        {
          featureId: FEATURE_ID,
          ruleId: 'author-nested-unresolvable',
          pageUrl: ctx.page.finalUrl,
          format: obs.format,
          entityType: firstType(obs),
          entityId: obs.id,
          graphScope: obs.graphScope,
          propertyPath: 'author',
          observedValue: null,
          expected: 'Person or Organization entity',
          severity: 'info',
          recommendation:
            'The author nested-entity relationship could not be resolved from the bounded extraction.',
          measurementState: {
            kind: 'notMeasured',
            reason: 'Author nested-entity relationship is not resolvable from the current extraction.',
          },
        },
        ctx.page as unknown as CrawlPageResult
      )
    );
  }
  return findings;
}

/** Informational check for ingredient representation (never a count minimum). */
function validateIngredients(obs: StructuredDataObservation, ctx: FeatureValidationContext): Finding[] {
  const findings: Finding[] = [];
  for (const ingredient of getPropertyValues(obs, 'recipeIngredient')) {
    if (ingredient.boundedValue !== null && ingredient.valueKind !== 'string') {
      findings.push(
        makeGoogleFeatureFinding(
          {
            featureId: FEATURE_ID,
            ruleId: 'malformed-recipe-ingredient',
            pageUrl: ctx.page.finalUrl,
            format: obs.format,
            entityType: firstType(obs),
            entityId: obs.id,
            graphScope: obs.graphScope,
            propertyPath: 'recipeIngredient',
            observedValue: String(ingredient.valueKind),
            expected: 'string value',
            severity: 'info',
            recommendation: 'Provide recipeIngredient as a text string.',
            measurementState: {
              kind: 'measured',
              evidence: {
                content: `recipeIngredient value kind=${ingredient.valueKind}`,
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

export const recipeValidator: FeatureValidator = {
  featureId: FEATURE_ID,
  applicableTypes: APPLICABLE_TYPES,

  validate(ctx: FeatureValidationContext): GoogleFeatureResult {
    const observations = ctx.observations.filter((o) => APPLICABLE_TYPES.some((t) => o.types.includes(t)));
    const findings: Finding[] = [];
    let partial = false;

    for (const obs of observations) {
      findings.push(...validateRequired(obs, ctx));
      findings.push(...validateRecommended(obs, ctx));
      findings.push(...validateConditionals(obs, ctx));
      findings.push(...validateDurations(obs, ctx));
      findings.push(...validateInstructions(obs, ctx));
      findings.push(...validateAuthor(obs, ctx));
      findings.push(...validateIngredients(obs, ctx));
    }

    return {
      featureId: FEATURE_ID,
      status: computeStatus(findings, partial),
      label: 'Google documented technical checks passed',
      findings,
    };
  },
};
