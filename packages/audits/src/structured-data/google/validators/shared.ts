/**
 * Shared Google feature validation engine (Phase 5B.2.1).
 *
 * Reusable engine that runs feature-specific validators over the existing
 * crawl result: no second crawl, no network requests. Results are advisory
 * technical checks only and never imply Google confirmation of rich results.
 */

import type { CrawlPageResult, StructuredDataObservation } from '@open-seo-agent-kit/crawler';
import type { Finding } from '@open-seo-agent-kit/core';
import { makeFinding } from '../../../technical/finding.js';
import type {
  FeatureValidationContext,
  GoogleFeatureFindingInput,
  GoogleFeatureResult,
  GoogleValidationStatus,
} from '../feature-types.js';
import { GOOGLE_FEATURE_MODULE_ID } from '../feature-registry.js';
import type { VocabularyRegistry } from '../../vocabulary/registry.js';

/** A feature-specific validator. */
export interface FeatureValidator {
  /** Stable feature identifier (matches GOOGLE_FEATURE_REGISTRY id). */
  readonly featureId: string;
  /** Schema.org local type names that trigger this validator. */
  readonly applicableTypes: readonly string[];
  /** Optional entity matcher (defaults to exact applicableTypes membership). */
  readonly matches?: (obs: StructuredDataObservation, registry: VocabularyRegistry) => boolean;
  /**
   * Validate the feature against applicable observations.
   * May throw; the engine isolates validator errors.
   */
  validate(ctx: FeatureValidationContext): GoogleFeatureResult;
}

/** ISO 8601 date/time tolerant pattern (date, optional time, optional tz). */
const ISO8601 = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/** True if a value carries an explicit timezone offset or Z. */
export function hasTimezone(value: string): boolean {
  return /(?:Z|[+-]\d{2}:?\d{2})$/.test(value);
}

/** True if a value looks like a recognizable ISO 8601 date or date/time. */
export function isValidISO8601(value: string | null): boolean {
  if (value === null || value === '') return false;
  return ISO8601.test(value.trim());
}

/** True if a string is a positive integer. */
export function isPositiveInteger(value: string | null): boolean {
  if (value === null || value === '') return false;
  const n = Number(value.trim());
  return Number.isInteger(n) && n > 0;
}

/** True if a value is a valid finite numeric value. */
export function isValidNumericValue(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value);
}

/** All property objects on an observation matching a name. */
export function getPropertyValues(obs: StructuredDataObservation, name: string): StructuredDataObservation['properties'] {
  return obs.properties.filter((p) => p.name === name);
}

/** The first property object on an observation matching a name. */
export function getFirstProperty(obs: StructuredDataObservation, name: string): StructuredDataObservation['properties'][number] | undefined {
  return obs.properties.find((p) => p.name === name);
}

/** The local Schema.org type names observed on an entity. */
export function getEntityTypeNames(obs: StructuredDataObservation): string[] {
  const out: string[] = [];
  for (const t of obs.types) {
    const resolved = String(t).replace(/^https?:\/\/schema\.org\//i, '').replace(/^schema:/i, '');
    out.push(resolved);
  }
  return out;
}

/** Find an observation by id within a page's observation set. */
export function findEntityById(byId: ReadonlyMap<string, StructuredDataObservation>, id: string | null): StructuredDataObservation | undefined {
  if (id === null) return undefined;
  return byId.get(id);
}

/** Build a Google feature finding as a core Finding. */
export function makeGoogleFeatureFinding(
  input: GoogleFeatureFindingInput & { title?: string; description?: string },
  page: CrawlPageResult
): Finding {
  const evidenceContent = [
    `feature=${input.featureId}`,
    `format=${input.format}`,
    `entityType=${input.entityType ?? 'none'}`,
    `entityId=${input.entityId ?? 'none'}`,
    `scope=${input.graphScope ?? 'none'}`,
    `property=${input.propertyPath ?? 'none'}`,
    `observed=${input.observedValue ?? 'none'}`,
    `expected=${input.expected ?? 'none'}`,
  ].join('; ');

  const rule = `google-${input.featureId}-${input.ruleId}`;
  const suffix = `${page.finalUrl}:${input.featureId}:${input.ruleId}:${input.entityId ?? 'none'}:${input.propertyPath ?? 'none'}`;

  const title = input.title ?? input.ruleId.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  const description =
    input.description ??
    (input.expected !== null
      ? `Expected ${input.expected}; observed ${input.observedValue ?? 'none'}.`
      : `Observed ${input.observedValue ?? 'none'}.`);

  return makeFinding({
    module: GOOGLE_FEATURE_MODULE_ID,
    rule,
    title,
    description,
    severity: input.severity,
    impact: input.severity === 'info' ? 'low' : 'medium',
    page,
    url: input.pageUrl,
    selector: input.selector ?? input.propertyPath ?? undefined,
    evidenceContent,
    measurementState: input.measurementState,
    recommendation: input.recommendation,
    suffix,
  });
}

/** Compute a GoogleValidationStatus from findings and a partial flag. */
export function computeStatus(
  findings: readonly Finding[],
  partial: boolean
): GoogleValidationStatus {
  const hasIssues = findings.some(
    (f) => f.severity === 'low' || f.severity === 'medium' || f.severity === 'high' || f.severity === 'critical'
  );
  if (hasIssues) return 'issues';
  if (partial) return 'partial';
  return 'passed';
}

/**
 * Shared validation engine. Registers feature validators and runs them over
 * one page's structured data observations.
 */
export class GoogleFeatureValidator {
  private readonly validators = new Map<string, FeatureValidator>();

  register(validator: FeatureValidator): void {
    this.validators.set(validator.featureId, validator);
  }

  validatePage(ctx: FeatureValidationContext): GoogleFeatureResult[] {
    if (ctx.signal.aborted) {
      throw new DOMException('The audit was aborted.', 'AbortError');
    }

    const results: GoogleFeatureResult[] = [];

    for (const validator of [...this.validators.values()].sort((a, b) => a.featureId.localeCompare(b.featureId))) {
      const applicable = ctx.observations.filter((o) =>
        validator.matches
          ? validator.matches(o, ctx.registry)
          : validator.applicableTypes.some((t) => o.types.includes(t))
      );
      if (applicable.length === 0) continue;

      let result: GoogleFeatureResult;
      try {
        result = validator.validate({
          ...ctx,
          observations: applicable,
        });
      } catch (error) {
        // Isolate validator errors: report as notMeasured, never fail the audit.
        result = {
          featureId: validator.featureId,
          status: 'notMeasured',
          label: `Google ${validator.featureId} validation not performed`,
          findings: [
            makeGoogleFeatureFinding(
              {
                featureId: validator.featureId,
                ruleId: 'validator-error',
                pageUrl: ctx.page.finalUrl,
                format: 'json-ld',
                entityType: null,
                entityId: null,
                graphScope: null,
                propertyPath: null,
                observedValue: null,
                expected: null,
                severity: 'info',
                recommendation: 'No action; validator encountered an error and was skipped.',
                measurementState: {
                  kind: 'notMeasured',
                  reason: `Validator error: ${error instanceof Error ? error.message : String(error)}`,
                },
              },
              ctx.page as unknown as CrawlPageResult
            ),
          ],
        };
      }
      results.push(result);
    }

    return results;
  }
}
