/**
 * Google Product Group and Variants feature validator (Phase 5B.2.2).
 *
 * Bounded structural checks for ProductGroup / Product variants:
 * hasVariant, isVariantOf, productGroupID, inProductGroupWithID, variesBy.
 *
 * Requirements:
 * - ProductGroup.name is required.
 * - Preserve group identity and variant identity.
 * - Detect duplicate observable variant identifiers (sku, gtin).
 * - Detect inconsistent product-group IDs when both representations are supplied.
 * - Recognize sku and GTIN as possible variant identifiers.
 * - Do not confuse ProductGroup identity with Product identity.
 * - Preserve graph scope; never merge unrelated product groups.
 * - Support nested and separately declared variants where existing relationships resolve them.
 * - Preserve partial status for unresolved references.
 *
 * variesBy is validated only against documented supported properties:
 * color, size, suggestedAge, suggestedGender, material, pattern.
 *
 * Do not invent allowed values, infer variant differences from URL similarity,
 * claim variant switching, or treat ProductGroup as a standalone Product validator.
 *
 * Documentation:
 * https://developers.google.com/search/docs/appearance/structured-data/product-variants
 * Verification date: 2026-12-07.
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

const FEATURE_ID = 'product-variants';

// ProductGroup triggers the feature; Product entities are inspected for variants.
const APPLICABLE_TYPES = ['ProductGroup'];

const SUPPORTED_VARYSBY = new Set(['color', 'size', 'suggestedage', 'suggestedgender', 'material', 'pattern']);

function firstType(obs: StructuredDataObservation): string | null {
  const names = getEntityTypeNames(obs);
  return names.length ? names[0] ?? null : null;
}

function isProductTypes(obs: StructuredDataObservation): boolean {
  const types = getEntityTypeNames(obs);
  return types.includes('ProductGroup') || types.includes('Product');
}

function collectValues(obs: StructuredDataObservation, name: string): string[] {
  const out: string[] = [];
  for (const p of getPropertyValues(obs, name)) {
    if (p.boundedValue !== null && p.boundedValue !== '') out.push(String(p.boundedValue));
  }
  return out;
}

export const productVariantsValidator: FeatureValidator = {
  featureId: FEATURE_ID,
  applicableTypes: APPLICABLE_TYPES,

  validate(ctx: FeatureValidationContext): GoogleFeatureResult {
    const groups = ctx.observations.filter((o) => o.types.includes('ProductGroup'));
    const findings: Finding[] = [];
    let partial = false;

    // Per-group structural checks.
    for (const group of groups) {
      const nameP = getFirstProperty(group, 'name');
      if (!nameP || (nameP.boundedValue ?? '') === '') {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'missing-product-group-name',
              pageUrl: ctx.page.finalUrl,
              format: group.format,
              entityType: firstType(group),
              entityId: group.id,
              graphScope: group.graphScope,
              propertyPath: 'name',
              observedValue: null,
              expected: 'name',
              severity: 'low',
              recommendation: 'Provide a name for the ProductGroup entity.',
              measurementState: {
                kind: 'measured',
                evidence: { content: 'name not observed', sourceUrl: ctx.page.finalUrl, retrievedAt: new Date() },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }

      // Inconsistent identifiers when both are on the same entity.
      const pgid = collectValues(group, 'productGroupID');
      const ipgid = collectValues(group, 'inProductGroupWithID');
      if (pgid.length && ipgid.length && pgid[0] !== ipgid[0]) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'inconsistent-group-identifiers',
              pageUrl: ctx.page.finalUrl,
              format: group.format,
              entityType: firstType(group),
              entityId: group.id,
              graphScope: group.graphScope,
              propertyPath: 'productGroupID|inProductGroupWithID',
              observedValue: `${pgid[0]}/${ipgid[0]}`,
              expected: 'consistent product group identifiers',
              severity: 'info',
              recommendation:
                'Both productGroupID and inProductGroupWithID are supplied with different values. Review for consistency.',
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: `productGroupID=${pgid[0]}, inProductGroupWithID=${ipgid[0]}`,
                  sourceUrl: ctx.page.finalUrl,
                  retrievedAt: new Date(),
                },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }

      // variesBy validation.
      for (const value of collectValues(group, 'variesBy')) {
        if (!SUPPORTED_VARYSBY.has(value.toLowerCase())) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'unsupported-variesby-property',
                pageUrl: ctx.page.finalUrl,
                format: group.format,
                entityType: firstType(group),
                entityId: group.id,
                graphScope: group.graphScope,
                propertyPath: 'variesBy',
                observedValue: value,
                expected: 'color, size, suggestedAge, suggestedGender, material, pattern',
                severity: 'info',
                recommendation:
                  'Use a documented variesBy property: color, size, suggestedAge, suggestedGender, material, pattern.',
                measurementState: {
                  kind: 'measured',
                  evidence: {
                    content: `variesBy=${value}`,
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

      // Unresolved hasVariant references → partial.
      for (const variant of getPropertyValues(group, 'hasVariant')) {
        if (variant.valueKind === 'nested' && variant.nestedEntityId && !ctx.byId.get(variant.nestedEntityId)) {
          partial = true;
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'variant-nested-unresolvable',
                pageUrl: ctx.page.finalUrl,
                format: group.format,
                entityType: firstType(group),
                entityId: group.id,
                graphScope: group.graphScope,
                propertyPath: 'hasVariant',
                observedValue: null,
                expected: 'resolvable Product variant',
                severity: 'info',
                recommendation:
                  'The hasVariant nested-entity relationship could not be resolved from the bounded extraction.',
                measurementState: {
                  kind: 'notMeasured',
                  reason: 'Variant nested-entity relationship is not resolvable from the current extraction.',
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        }
      }
    }

    // Cross-entity duplicate identifier detection, grouped by graph scope so
    // unrelated graphs are never merged.
    const byScope = new Map<string, StructuredDataObservation[]>();
    for (const obs of ctx.byId.values()) {
      if (!isProductTypes(obs)) continue;
      const list = byScope.get(obs.graphScope) ?? [];
      list.push(obs);
      byScope.set(obs.graphScope, list);
    }

    for (const [scope, entities] of [...byScope.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      for (const idProp of ['sku', 'gtin'] as const) {
        const seen = new Map<string, string[]>();
        for (const entity of entities) {
          for (const value of collectValues(entity, idProp)) {
            const owners = seen.get(value) ?? [];
            owners.push(entity.id);
            seen.set(value, owners);
          }
        }
        for (const [value, owners] of [...seen.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
          if (owners.length > 1) {
            findings.push(
              makeGoogleFeatureFinding(
                {
                  featureId: FEATURE_ID,
                  ruleId: `duplicate-${idProp}`,
                  pageUrl: ctx.page.finalUrl,
                  format: entities[0]!.format,
                  entityType: firstType(entities[0]!),
                  entityId: owners[0]!,
                  graphScope: scope,
                  propertyPath: idProp,
                  observedValue: `${value} (${owners.join(', ')})`,
                  expected: `unique ${idProp} per variant within a graph scope`,
                  severity: 'low',
                  recommendation: `Duplicate ${idProp} "${value}" is shared by ${owners.length} entities in the same graph scope. Each variant should have a unique ${idProp}.`,
                  measurementState: {
                    kind: 'measured',
                    evidence: {
                      content: `${idProp}=${value}; owners=${owners.join(', ')}; scope=${scope}`,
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
    }

    return {
      featureId: FEATURE_ID,
      status: computeStatus(findings, partial),
      label: 'Google documented technical checks passed',
      findings,
    };
  },
};
