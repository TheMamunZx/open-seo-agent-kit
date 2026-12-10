/**
 * Open SEO Core — Public API
 *
 * Exports all shared types, the measurement model, the finding model,
 * and the pluggable audit engine. Contains no SEO-specific logic.
 */

export type {
  AuditTarget,
  AuditContext,
  FindingEvidence,
  MeasurementState,
  FindingSeverity,
  FindingImpact,
  AuditStatus,
  Finding,
  AuditModuleResult,
  AuditResult,
  AuditModule,
} from './types.js';

export { AuditEngine } from './audit-engine.js';
