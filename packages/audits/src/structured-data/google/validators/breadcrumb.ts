/**
 * Google Breadcrumb feature validator (Phase 5B.2.1).
 *
 * Supports BreadcrumbList with ListItem entities.
 *
 * Official rules:
 * - BreadcrumbList must contain at least two ListItem entities.
 * - ListItem.position is required and must be a positive integer.
 * - ListItem.item is required except for the last breadcrumb.
 * - ListItem.name is required unless item is represented by a Thing with its own name.
 *
 * Documentation: https://developers.google.com/search/docs/appearance/structured-data/breadcrumb
 * Verification date: 2026-12-07.
 */

import type { CrawlPageResult, StructuredDataObservation } from '@open-seo-agent-kit/crawler';
import {
  computeStatus,
  getEntityTypeNames,
  getFirstProperty,
  getPropertyValues,
  isPositiveInteger,
  makeGoogleFeatureFinding,
  type FeatureValidator,
} from './shared.js';
import type { FeatureValidationContext, GoogleFeatureResult } from '../feature-types.js';

const FEATURE_ID = 'breadcrumb';
const APPLICABLE_TYPES = ['BreadcrumbList'];

function typeNames(obs: StructuredDataObservation): string[] {
  return getEntityTypeNames(obs);
}

function firstType(obs: StructuredDataObservation): string | null {
  const names = typeNames(obs);
  return names.length ? (names[0] ?? null) : null;
}

interface ListItemRef {
  obs: StructuredDataObservation;
  position: number | null;
}

export const breadcrumbValidator: FeatureValidator = {
  featureId: FEATURE_ID,
  applicableTypes: APPLICABLE_TYPES,

  validate(ctx: FeatureValidationContext): GoogleFeatureResult {
    const observations = ctx.observations.filter((o) =>
      APPLICABLE_TYPES.some((t) => o.types.includes(t))
    );
    const findings: ReturnType<typeof makeGoogleFeatureFinding>[] = [];
    let partial = false;

    for (const list of observations) {
      if (!list.propertyNames.includes('itemListElement')) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'missing-item-list-element',
              pageUrl: ctx.page.finalUrl,
              format: list.format,
              entityType: 'BreadcrumbList',
              entityId: list.id,
              graphScope: list.graphScope,
              propertyPath: 'itemListElement',
              observedValue: null,
              expected: 'itemListElement with at least two ListItem entities',
              severity: 'low',
              recommendation: 'Add an itemListElement containing at least two ListItem entities.',
              measurementState: {
                kind: 'notMeasured',
                reason: 'itemListElement property is not observed on the BreadcrumbList entity.',
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
        continue;
      }

      // Resolve ListItem entities via nestedEntityId links.
      const items: ListItemRef[] = [];
      for (const prop of getPropertyValues(list, 'itemListElement')) {
        if (prop.valueKind !== 'nested') continue;
        const related = prop.nestedEntityId ? ctx.byId.get(prop.nestedEntityId) : undefined;
        if (!related) {
          partial = true;
          continue;
        }
        const positionProp = getFirstProperty(related, 'position');
        const positionRaw = positionProp ? positionProp.boundedValue : null;
        items.push({
          obs: related,
          position: isPositiveInteger(positionRaw) ? Number(positionRaw) : null,
        });
      }

      if (items.length < 2) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'insufficient-list-items',
              pageUrl: ctx.page.finalUrl,
              format: list.format,
              entityType: 'BreadcrumbList',
              entityId: list.id,
              graphScope: list.graphScope,
              propertyPath: 'itemListElement',
              observedValue: String(items.length),
              expected: 'at least two ListItem entities',
              severity: 'low',
              recommendation: 'Provide at least two ListItem entities in itemListElement.',
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: `listItems=${items.length}`,
                  sourceUrl: ctx.page.finalUrl,
                  retrievedAt: new Date(),
                },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }

      // Sort by position for first/last determination; items without position go last.
      const sorted = items.slice().sort((a, b) => {
        if (a.position === null && b.position === null) return 0;
        if (a.position === null) return 1;
        if (b.position === null) return -1;
        return a.position - b.position;
      });

      // Duplicate position check.
      const positions = sorted.map((i) => i.position).filter((p): p is number => p !== null);
      const dups = [...new Set(positions)].filter((p) => positions.filter((x) => x === p).length > 1);
      if (dups.length > 0) {
        findings.push(
          makeGoogleFeatureFinding(
            {
              featureId: FEATURE_ID,
              ruleId: 'duplicate-positions',
              pageUrl: ctx.page.finalUrl,
              format: list.format,
              entityType: 'BreadcrumbList',
              entityId: list.id,
              graphScope: list.graphScope,
              propertyPath: 'itemListElement[].position',
              observedValue: dups.join(', '),
              expected: 'unique positive integer positions',
              severity: 'low',
              recommendation: 'Ensure each ListItem has a unique position.',
              measurementState: {
                kind: 'measured',
                evidence: {
                  content: `duplicatePositions=${dups.join(', ')}`,
                  sourceUrl: ctx.page.finalUrl,
                  retrievedAt: new Date(),
                },
              },
            },
            ctx.page as unknown as CrawlPageResult
          )
        );
      }

      const lastIndex = sorted.length - 1;
      for (let i = 0; i < sorted.length; i += 1) {
        const ref = sorted[i];
        if (!ref) continue;
        const { obs: item, position } = ref;
        const isLast = i === lastIndex;

        // Position required and positive integer.
        if (position === null) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'missing-position',
                pageUrl: ctx.page.finalUrl,
                format: list.format,
                entityType: firstType(item),
                entityId: item.id,
                graphScope: item.graphScope,
                propertyPath: 'position',
                observedValue: null,
                expected: 'positive integer',
                severity: 'low',
                recommendation: 'Add a position property to each ListItem.',
                measurementState: {
                  kind: 'notMeasured',
                  reason: 'ListItem.position is not observed.',
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        }

        // item required except for the last breadcrumb.
        const itemProp = getFirstProperty(item, 'item');
        if (!isLast && !itemProp) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'missing-item-on-non-final',
                pageUrl: ctx.page.finalUrl,
                format: list.format,
                entityType: firstType(item),
                entityId: item.id,
                graphScope: item.graphScope,
                propertyPath: 'item',
                observedValue: null,
                expected: 'item (URL or Thing)',
                severity: 'low',
                recommendation: 'Provide an item for each non-final ListItem.',
                measurementState: {
                  kind: 'notMeasured',
                  reason: 'ListItem.item is not observed on a non-final breadcrumb.',
                },
              },
              ctx.page as unknown as CrawlPageResult
            )
          );
        }

        // name required unless item is a Thing with its own name.
        const nameProp = getFirstProperty(item, 'name');
        let itemIsThingWithName = false;
        if (itemProp && itemProp.valueKind === 'nested' && itemProp.nestedEntityId !== null) {
          const thing = ctx.byId.get(itemProp.nestedEntityId);
          if (thing) {
            itemIsThingWithName = typeNames(thing).includes('Thing') && Boolean(getFirstProperty(thing, 'name'));
          }
        }
        if (!nameProp && !itemIsThingWithName) {
          findings.push(
            makeGoogleFeatureFinding(
              {
                featureId: FEATURE_ID,
                ruleId: 'missing-name',
                pageUrl: ctx.page.finalUrl,
                format: list.format,
                entityType: firstType(item),
                entityId: item.id,
                graphScope: item.graphScope,
                propertyPath: 'name',
                observedValue: null,
                expected: 'name (unless item is a Thing with its own name)',
                severity: 'low',
                recommendation: 'Provide a name for the ListItem, or an item Thing with its own name.',
                measurementState: {
                  kind: 'notMeasured',
                  reason: 'ListItem.name is not observed and no item Thing with a name was resolved.',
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
