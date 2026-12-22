/**
 * Google Feature Registry types (Phase 5B.2.1).
 *
 * Offline, versioned catalog of Google Search structured data features,
 * derived from the Google Search Central Search Gallery.
 * No runtime network access. Google documentation is authoritative;
 * this registry is a snapshot used only for technical validation.
 */

import type { Finding, MeasurementState } from '@open-seo-agent-kit/core';
import type { StructuredDataObservation } from '@open-seo-agent-kit/crawler';
import type { VocabularyRegistry } from '../vocabulary/registry.js';

/** Surface where a Google feature may appear. */
export type GoogleSearchSurface =
  | 'google-search-rich-results' // standard Google Search rich result
  | 'dataset-search' // Dataset Search only
  | 'google-images' // Google Images only
  | 'knowledge-panels' // Knowledge Panels / other Search appearances
  | 'google-assistant' // Google Assistant / Speakable
  | 'other'; // conditional or undocumented surface

/** Feature category. */
export type FeatureCategory =
  | 'article'
  | 'breadcrumb'
  | 'carousel'
  | 'course'
  | 'dataset'
  | 'discussion-forum'
  | 'education-qa'
  | 'employer-aggregate-rating'
  | 'event'
  | 'image-metadata'
  | 'job-posting'
  | 'local-business'
  | 'math-solver'
  | 'movie'
  | 'organization'
  | 'product'
  | 'profile-page'
  | 'qa'
  | 'recipe'
  | 'review-snippet'
  | 'software-app'
  | 'speakable'
  | 'subscription-paywalled'
  | 'vacation-rental'
  | 'video';

/** Technical validation status (NOT a guarantee of Google appearance). */
export type GoogleValidationStatus = 'passed' | 'issues' | 'partial' | 'notApplicable' | 'notMeasured';

/** Validator implementation status. */
export type ValidatorStatus = 'implemented' | 'not-implemented';

/** A single Google Search structured data feature entry. */
export interface GoogleFeature {
  readonly id: string; // stable feature identifier, e.g. 'article'
  readonly displayName: string; // e.g. 'Article'
  readonly docUrl: string; // official Google documentation URL
  readonly category: FeatureCategory;
  readonly searchSurface: GoogleSearchSurface;
  /** True if this is a standard Google Search rich result. */
  readonly isStandardRichResult: boolean;
  /** Schema.org local type names that trigger this feature. */
  readonly supportedTypes: readonly string[];
  readonly supportedFormats: readonly ('json-ld' | 'microdata' | 'rdfa')[];
  /** Properties Google documents as required for the feature. */
  readonly requiredProperties: readonly string[];
  /** Properties Google documents as recommended (advisory only). */
  readonly recommendedProperties: readonly string[];
  /** Conditional requirements documented by Google. */
  readonly conditionalRequirements: readonly string[];
  /** Availability limitations documented by Google. */
  readonly availabilityLimitations: readonly string[];
  readonly docVerificationDate: string;
  readonly validatorStatus: ValidatorStatus;
}

/** Registry metadata. */
export interface GoogleFeatureMetadata {
  readonly version: string;
  readonly verificationDate: string;
  readonly source: string;
  readonly totalFeatures: number;
  readonly implementedValidators: number;
  readonly notImplementedFeatures: readonly string[];
  readonly attribution: string;
}

/** Input for building a Google feature finding (reuses the core Finding contract). */
export interface GoogleFeatureFindingInput {
  readonly featureId: string;
  readonly ruleId: string;
  readonly pageUrl: string;
  readonly format: string;
  readonly entityType: string | null;
  readonly entityId: string | null;
  readonly graphScope: string | null;
  /** Property path, also exposed as the finding selector. */
  readonly propertyPath: string | null;
  readonly selector?: string;
  readonly observedValue: string | null;
  readonly expected: string | null;
  readonly severity: Finding['severity'];
  readonly recommendation: string;
  readonly measurementState: MeasurementState;
}

/** Result of validating one feature on one page. */
export interface GoogleFeatureResult {
  readonly featureId: string;
  readonly status: GoogleValidationStatus;
  /** User-facing label; never implies Google confirmation. */
  readonly label: string;
  readonly findings: readonly Finding[];
}

/** Context available to feature validators. */
export interface FeatureValidationContext {
  readonly page: {
    readonly finalUrl: string;
    readonly documentSignals?: { readonly metaRobots?: readonly string[] };
  };
  readonly observations: readonly StructuredDataObservation[];
  /** Observations keyed by observation id, for nested-entity traversal. */
  readonly byId: ReadonlyMap<string, StructuredDataObservation>;
  readonly registry: VocabularyRegistry;
  readonly signal: AbortSignal;
}

/** Structured data observation enriched with resolved nested entities. */
export interface StructuredDataObservationWithRelations extends StructuredDataObservation {
  readonly relatedById: ReadonlyMap<string, StructuredDataObservationWithRelations>;
}
