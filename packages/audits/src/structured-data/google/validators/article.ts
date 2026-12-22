/**
 * Google Article feature validator (Phase 5B.2.1).
 *
 * Supports Article, NewsArticle and BlogPosting.
 *
 * Official rule: Article structured data has NO required properties. Missing
 * recommended properties are reported as informational only, never as
 * required-field errors.
 *
 * Documentation: https://developers.google.com/search/docs/appearance/structured-data/article
 * Verification date: 2026-12-07.
 */

import type { CrawlPageResult, StructuredDataObservation } from '@open-seo-agent-kit/crawler';
import {
  computeStatus,
  getEntityTypeNames,
  getFirstProperty,
  getPropertyValues,
  hasTimezone,
  isValidISO8601,
  isPositiveInteger,
  makeGoogleFeatureFinding,
} from './shared.js';
import type { FeatureValidator } from './shared.js';
import type { FeatureValidationContext, GoogleFeatureResult } from '../feature-types.js';

const FEATURE_ID = 'article';

const APPLICABLE_TYPES = ['Article', 'NewsArticle', 'BlogPosting'];

const RECOMMENDED_PROPERTIES = ['author', 'datePublished', 'dateModified', 'headline', 'image'];

/** Local type names for an observation. */
function typeNames(obs: StructuredDataObservation): string[] {
  return getEntityTypeNames(obs);
}

/** ISO 8601 date fields present check. */
function dateParts(value: string): { date: boolean; time: boolean; tz: boolean } {
  const hasDate = /\d{4}-\d{2}-\d{2}/.test(value);
  const hasTime = /T\d{2}:\d{2}/.test(value);
  const hasTz = hasTimezone(value);
  return { date: hasDate, time: hasTime, tz: hasTz };
}

export const articleValidator: FeatureValidator = {
  featureId: FEATURE_ID,
  applicableTypes: APPLICABLE_TYPES,

  validate(ctx: FeatureValidationContext): GoogleFeatureResult {
    const observations = ctx.observations.filter((o) =>
      APPLICABLE_TYPES.some((t) => o.types.includes(t))
    );
    const findings: ReturnType<typeof makeGoogleFeatureFinding>[] = [];
    let partial = false;

    for (const obs of observations) {
      const present = new Set(obs.propertyNames);

      // No required properties for Article. Recommended are advisory only.
      for (const rec of RECOMMENDED_PROPERTIES) {
        if (!present.has(rec)) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'recommended-property-missing',
                pageUrl: ctx.page.finalUrl,
                format: obs.format,
                entityType: typeNames(obs).length ? typeNames(obs)[0] ?? null : null,
                entityId: obs.id,
                graphScope: obs.graphScope,
                propertyPath: rec,
                observedValue: null,
                expected: `${rec} (recommended)`,
                severity: 'info',
                recommendation: `Consider adding the recommended "${rec}" property to the ${typeNames(obs).join(', ')} entity.`,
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

      // Author checks.
      for (const author of getPropertyValues(obs, 'author')) {
        const authorValue = author.boundedValue;
        if (author.valueKind === 'string') {
          if (authorValue !== null && authorValue.includes(',')) {
            findings.push(
              makeGoogleFeatureFinding(
                {
                  featureId: FEATURE_ID,
                  ruleId: 'author-combined-name',
                  pageUrl: ctx.page.finalUrl,
                  format: obs.format,
                  entityType: typeNames(obs).length ? typeNames(obs)[0] ?? null : null,
                  entityId: obs.id,
                  graphScope: obs.graphScope,
                  propertyPath: 'author',
                  observedValue: authorValue,
                  expected: 'Separate Person or Organization values',
                  severity: 'info',
                  recommendation:
                    'The author appears to be a combined comma-separated name. Consider providing separate Person or Organization entities.',
                  measurementState: {
                    kind: 'measured',
                    evidence: {
                      content: `author=${authorValue}`,
                      sourceUrl: ctx.page.finalUrl,
                      retrievedAt: new Date(),
                    },
                  },
                },
                ctx.page as unknown as CrawlPageResult
              )
            );
          }
        } else if (author.valueKind === 'nested') {
          const related = author.nestedEntityId ? ctx.byId.get(author.nestedEntityId) : undefined;
          if (!related) {
            partial = true;
            findings.push(
              makeGoogleFeatureFinding(
                {
                  featureId: FEATURE_ID,
                  ruleId: 'author-nested-unresolvable',
                  pageUrl: ctx.page.finalUrl,
                  format: obs.format,
                  entityType: typeNames(obs).length ? typeNames(obs)[0] ?? null : null,
                  entityId: obs.id,
                  graphScope: obs.graphScope,
                  propertyPath: 'author',
                  observedValue: null,
                  expected: 'Person or Organization entity',
                  severity: 'info',
                  recommendation:
                    'The author is a nested object whose relationship could not be resolved from the bounded extraction.',
                  measurementState: {
                    kind: 'notMeasured',
                    reason: 'Author nested-entity relationship is not resolvable from the current extraction.',
                  },
                },
                ctx.page as unknown as CrawlPageResult
              )
            );
          } else {
            const relatedTypes = typeNames(related);
            const authorTypeActive = relatedTypes.some(
              (t) => ctx.registry.lookupType(t).status === 'active'
            );
            if (!authorTypeActive) {
              findings.push(
                makeGoogleFeatureFinding(
                  {
                    featureId: FEATURE_ID,
                    ruleId: 'author-unknown-type',
                    pageUrl: ctx.page.finalUrl,
                    format: obs.format,
                    entityType: typeNames(obs).length ? typeNames(obs)[0] ?? null : null,
                    entityId: obs.id,
                    graphScope: obs.graphScope,
                    propertyPath: 'author',
                    observedValue: relatedTypes.join(', ') || 'none',
                    expected: 'a known Schema.org type (Person or Organization)',
                    severity: 'info',
                    recommendation:
                      'Validate the nested author type against the Schema.org vocabulary.',
                    measurementState: {
                      kind: 'notMeasured',
                      reason: `Author type(s) ${relatedTypes.join(', ') || 'none'} are not active in the pinned Schema.org vocabulary.`,
                    },
                  },
                  ctx.page as unknown as CrawlPageResult
                )
              );
            } else if (!relatedTypes.some((t) => t === 'Person' || t === 'Organization')) {
              findings.push(
                makeGoogleFeatureFinding(
                  {
                    featureId: FEATURE_ID,
                    ruleId: 'author-unexpected-type',
                    pageUrl: ctx.page.finalUrl,
                    format: obs.format,
                    entityType: typeNames(obs).length ? typeNames(obs)[0] ?? null : null,
                    entityId: obs.id,
                    graphScope: obs.graphScope,
                    propertyPath: 'author',
                    observedValue: relatedTypes.join(', ') || 'none',
                    expected: 'Person or Organization',
                    severity: 'info',
                    recommendation: 'Use a Person or Organization entity as the article author.',
                    measurementState: {
                      kind: 'measured',
                      evidence: {
                        content: `author entity types=${relatedTypes.join(', ')}`,
                        sourceUrl: ctx.page.finalUrl,
                        retrievedAt: new Date(),
                      },
                    },
                  },
                  ctx.page as unknown as CrawlPageResult
                )
              );
            }

            // Inspect nested author properties (recommended, advisory only).
            for (const authorProp of ['name', 'url', 'sameAs']) {
              const ap = getFirstProperty(related, authorProp);
              if (!ap || (ap.boundedValue ?? '') === '') {
                findings.push(
                  makeGoogleFeatureFinding(
                    {
                      featureId: FEATURE_ID,
                      ruleId: 'author-property-missing',
                      pageUrl: ctx.page.finalUrl,
                      format: obs.format,
                      entityType: typeNames(obs).length ? typeNames(obs)[0] ?? null : null,
                      entityId: obs.id,
                      graphScope: obs.graphScope,
                      propertyPath: `author.${authorProp}`,
                      observedValue: null,
                      expected: `${authorProp} (recommended)`,
                      severity: 'info',
                      recommendation: `Consider adding author.${authorProp} to the ${relatedTypes.join(', ')} author.`,
                      measurementState: {
                        kind: 'notMeasured',
                        reason: `Author property "${authorProp}" is not observed; it is advisory, not required.`,
                      },
                    },
                    ctx.page as unknown as CrawlPageResult
                  )
                );
              }
            }
          }
        }
      }

      // Date checks.
      for (const dateProp of ['datePublished', 'dateModified']) {
        const prop = getFirstProperty(obs, dateProp);
        if (!prop) continue;
        const value = prop.boundedValue;
        if (value === null || value === '') continue;
        if (!isValidISO8601(value)) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'invalid-date',
                pageUrl: ctx.page.finalUrl,
                format: obs.format,
                entityType: typeNames(obs).length ? typeNames(obs)[0] ?? null : null,
                entityId: obs.id,
                graphScope: obs.graphScope,
                propertyPath: dateProp,
                observedValue: value,
                expected: 'ISO 8601 date or date/time',
                severity: 'low',
                recommendation: `Provide a valid ISO 8601 value for ${dateProp}.`,
                measurementState: {
                  kind: 'measured',
                  evidence: {
                    content: `${dateProp}=${value}`,
                    sourceUrl: ctx.page.finalUrl,
                    retrievedAt: new Date(),
                  },
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        } else {
          const parts = dateParts(value);
          if (!parts.tz) {
            findings.push(
              makeGoogleFeatureFinding(
                {
                  featureId: FEATURE_ID,
                  ruleId: 'date-missing-timezone',
                  pageUrl: ctx.page.finalUrl,
                  format: obs.format,
                  entityType: typeNames(obs).length ? typeNames(obs)[0] ?? null : null,
                  entityId: obs.id,
                  graphScope: obs.graphScope,
                  propertyPath: dateProp,
                  observedValue: value,
                  expected: 'ISO 8601 date/time with timezone',
                  severity: 'info',
                  recommendation: `Consider adding a timezone offset to ${dateProp}.`,
                  measurementState: {
                    kind: 'measured',
                    evidence: {
                      content: `${dateProp}=${value}`,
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

      // Headline: presence only, no length limits.
      const headline = getFirstProperty(obs, 'headline');
      if (!headline || (headline.boundedValue ?? '') === '') {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'recommended-property-missing',
              pageUrl: ctx.page.finalUrl,
              format: obs.format,
              entityType: typeNames(obs).length ? typeNames(obs)[0] ?? null : null,
              entityId: obs.id,
              graphScope: obs.graphScope,
              propertyPath: 'headline',
              observedValue: null,
              expected: 'headline (recommended)',
              severity: 'info',
              recommendation: 'Consider adding a headline to the article entity.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'Recommended property "headline" is not observed; it is advisory, not required.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }

      // Image checks.
      for (const image of getPropertyValues(obs, 'image')) {
        if (image.valueKind === 'nested') {
          const related = image.nestedEntityId ? ctx.byId.get(image.nestedEntityId) : undefined;
          if (!related) {
            partial = true;
            findings.push(
              makeGoogleFeatureFinding(
                {
                  featureId: FEATURE_ID,
                  ruleId: 'image-nested-unresolvable',
                  pageUrl: ctx.page.finalUrl,
                  format: obs.format,
                  entityType: typeNames(obs).length ? typeNames(obs)[0] ?? null : null,
                  entityId: obs.id,
                  graphScope: obs.graphScope,
                  propertyPath: 'image',
                  observedValue: null,
                  expected: 'ImageObject entity or URL',
                  severity: 'info',
                  recommendation: 'The image nested-entity relationship could not be resolved from the bounded extraction.',
                  measurementState: {
                    kind: 'notMeasured',
                    reason: 'Image nested-entity relationship is not resolvable from the current extraction.',
                  },
                },
                ctx.page as unknown as CrawlPageResult
              )
            );
          } else {
            const relatedTypes = typeNames(related);
            const imageTypeActive = relatedTypes.some(
              (t) => ctx.registry.lookupType(t).status === 'active'
            );
            if (!imageTypeActive) {
              findings.push(
                makeGoogleFeatureFinding(
                  {
                    featureId: FEATURE_ID,
                    ruleId: 'image-unknown-type',
                    pageUrl: ctx.page.finalUrl,
                    format: obs.format,
                    entityType: typeNames(obs).length ? typeNames(obs)[0] ?? null : null,
                    entityId: obs.id,
                    graphScope: obs.graphScope,
                    propertyPath: 'image',
                    observedValue: relatedTypes.join(', ') || 'none',
                    expected: 'a known Schema.org type (ImageObject)',
                    severity: 'info',
                    recommendation: 'Validate the nested image type against the Schema.org vocabulary.',
                    measurementState: {
                      kind: 'notMeasured',
                      reason: `Image type(s) ${relatedTypes.join(', ') || 'none'} are not active in the pinned Schema.org vocabulary.`,
                    },
                  },
                  ctx.page as unknown as CrawlPageResult
                )
              );
            } else if (!relatedTypes.includes('ImageObject')) {
              findings.push(
                makeGoogleFeatureFinding(
                  {
                    featureId: FEATURE_ID,
                    ruleId: 'image-unexpected-type',
                    pageUrl: ctx.page.finalUrl,
                    format: obs.format,
                    entityType: typeNames(obs).length ? typeNames(obs)[0] ?? null : null,
                    entityId: obs.id,
                    graphScope: obs.graphScope,
                    propertyPath: 'image',
                    observedValue: relatedTypes.join(', ') || 'none',
                    expected: 'ImageObject',
                    severity: 'info',
                    recommendation: 'Use an ImageObject or a URL for the article image.',
                    measurementState: {
                      kind: 'measured',
                      evidence: {
                        content: `image entity types=${relatedTypes.join(', ')}`,
                        sourceUrl: ctx.page.finalUrl,
                        retrievedAt: new Date(),
                      },
                    },
                  },
                  ctx.page as unknown as CrawlPageResult
                )
              );
            }

            // Inspect nested ImageObject properties (recommended, advisory only).
            for (const imageProp of ['url', 'contentUrl']) {
              const ip = getFirstProperty(related, imageProp);
              if (!ip || (ip.boundedValue ?? '') === '') {
                findings.push(
                  makeGoogleFeatureFinding(
                    {
                      featureId: FEATURE_ID,
                      ruleId: 'image-property-missing',
                      pageUrl: ctx.page.finalUrl,
                      format: obs.format,
                      entityType: typeNames(obs).length ? typeNames(obs)[0] ?? null : null,
                      entityId: obs.id,
                      graphScope: obs.graphScope,
                      propertyPath: `image.${imageProp}`,
                      observedValue: null,
                      expected: `${imageProp} (recommended)`,
                      severity: 'info',
                      recommendation: `Consider adding ImageObject.${imageProp} for the article image.`,
                      measurementState: {
                        kind: 'notMeasured',
                        reason: `ImageObject property "${imageProp}" is not observed; it is advisory, not required.`,
                      },
                    },
                    ctx.page as unknown as CrawlPageResult
                  )
                );
              }
            }
          }
        }
        // URL or string image values are observable; we never fetch them.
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
