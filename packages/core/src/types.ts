/**
 * Open SEO Core — Shared Types
 *
 * Defines the foundational types for the Open SEO audit engine.
 * These types are agent-agnostic and contain no SEO-specific logic.
 */

/**
 * Represents the target of an audit — a publicly accessible website URL.
 */
export interface AuditTarget {
  /** The full URL being audited. */
  readonly url: string;
  /** The registered domain of the target. */
  readonly domain: string;
}

/**
 * Context provided to audit modules during execution.
 */
export interface AuditContext {
  /** The target being audited. */
  readonly target: AuditTarget;
  /** AbortSignal for cooperative cancellation. */
  readonly signal: AbortSignal;
  /** Timestamp when the audit started. */
  readonly startedAt: Date;
}

/**
 * Evidence supporting a finding, traceable to a specific source.
 */
export interface FindingEvidence {
  /** Optional CSS/HTML selector pointing to the evidence element. */
  readonly selector?: string;
  /** The quoted or sanitized evidence content. */
  readonly content: string;
  /** The URL where the evidence was retrieved. */
  readonly sourceUrl: string;
  /** Timestamp when the evidence was retrieved. */
  readonly retrievedAt: Date;
}

/**
 * Measurement state discriminated union.
 *
 * Rules:
 * - measured: must have supporting evidence
 * - estimated: must identify the estimation method
 * - notMeasured: must provide a reason
 * - unavailable: must explain why measurement could not be obtained
 * Never represent missing data as zero. Never invent measurements.
 */
export type MeasurementState =
  | { readonly kind: 'measured'; readonly evidence: FindingEvidence }
  | { readonly kind: 'estimated'; readonly method: string }
  | { readonly kind: 'notMeasured'; readonly reason: string }
  | { readonly kind: 'unavailable'; readonly reason: string };

/**
 * Severity of a finding.
 */
export type FindingSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';

/**
 * Impact of a finding on SEO/GEO/AEO outcomes.
 */
export type FindingImpact = 'high' | 'medium' | 'low';

/**
 * Overall status of an audit run.
 */
export type AuditStatus = 'pending' | 'running' | 'completed' | 'cancelled' | 'failed';

/**
 * A single audit finding, traceable to evidence or explicitly estimated.
 */
export interface Finding {
  /** Unique identifier for the finding. */
  readonly id: string;
  /** Identifier of the audit module that produced this finding. */
  readonly module: string;
  /** Identifier of the specific rule/check. */
  readonly rule: string;
  /** Human-readable title. */
  readonly title: string;
  /** Detailed description of the finding. */
  readonly description: string;
  /** Severity level. */
  readonly severity: FindingSeverity;
  /** Business impact estimate. */
  readonly impact: FindingImpact;
  /** URL where the finding was observed. */
  readonly url: string;
  /** Optional selector pointing to the relevant element. */
  readonly selector?: string;
  /** Supporting evidence, or null if the finding is estimated/not measured/unavailable. */
  readonly evidence: FindingEvidence | null;
  /** Actionable recommendation for addressing the finding. */
  readonly recommendation: string;
  /** Measurement state of the finding. */
  readonly measurementState: MeasurementState;
}

/**
 * Result from a single audit module execution.
 */
export interface AuditModuleResult {
  /** Name of the module. */
  readonly module: string;
  /** Findings produced by the module. */
  readonly findings: readonly Finding[];
  /** Execution status of the module. */
  readonly status: 'completed' | 'failed' | 'cancelled';
  /** Error if the module failed. */
  readonly error?: Error;
}

/**
 * Complete result of an audit run.
 */
export interface AuditResult {
  /** The target that was audited. */
  readonly target: AuditTarget;
  /** Overall audit status. */
  readonly status: AuditStatus;
  /** Per-module results, in deterministic execution order. */
  readonly modules: readonly AuditModuleResult[];
  /** All findings aggregated from all modules. */
  readonly findings: readonly Finding[];
  /** Timestamp when the audit started. */
  readonly startedAt: Date;
  /** Timestamp when the audit finished. */
  readonly finishedAt: Date;
  /** Duration of the audit in milliseconds. */
  readonly durationMs: number;
}

/**
 * An audit module that can be registered with the audit engine.
 */
export interface AuditModule {
  /** Unique name of the module. */
  readonly name: string;
  /**
   * Execute the module against the target.
   * @param target - The audit target.
   * @param context - The audit context including abort signal.
   * @returns A promise resolving to the module result.
   */
  execute(target: AuditTarget, context: AuditContext): Promise<AuditModuleResult>;
}
