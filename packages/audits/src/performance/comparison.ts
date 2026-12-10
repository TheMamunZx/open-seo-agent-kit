/**
 * Field (CrUX) vs lab (Lighthouse) comparison.
 *
 * Comparison is allowed only when metric, page identity, form factor and units
 * are compatible. Field and lab measure different environments and are not
 * expected to be identical. INP is never compared to TBT.
 */

/** Form factor. */
export type FormFactor = 'phone' | 'desktop';
/** Data scope. */
export type DataScope = 'origin' | 'page';

/** A field measurement (CrUX). */
export interface FieldMeasurement {
  readonly metric: 'lcp' | 'cls' | 'inp';
  readonly value: number;
  readonly unit: 'ms' | 'score' | 's';
  readonly scope: DataScope;
  readonly formFactor: FormFactor;
  readonly source: 'crux';
}

/** A lab measurement (Lighthouse). */
export interface LabMeasurement {
  readonly metric: 'lcp' | 'cls' | 'fcp' | 'tbt' | 'si' | 'inp';
  readonly value: number;
  readonly unit: 'ms' | 'score' | 's';
  readonly scope: 'page';
  readonly formFactor: FormFactor;
  readonly source: 'lighthouse';
}

/** Comparison outcome. */
export type ComparisonOutcome =
  | {
      readonly comparable: true;
      readonly delta: number;
      readonly scopeNote?: string;
      readonly explanation: string;
    }
  | { readonly comparable: false; readonly reason: string };

function toMs(value: number, unit: 'ms' | 'score' | 's'): number | null {
  if (unit === 'ms') return value;
  if (unit === 's') return value * 1000;
  return null;
}

/**
 * Compare a field measurement to a lab measurement for LCP or CLS.
 *
 * @param metric - 'lcp' or 'cls' (INP/TBT are never compared).
 */
export function compareFieldLab(
  metric: 'lcp' | 'cls',
  field?: FieldMeasurement,
  lab?: LabMeasurement
): ComparisonOutcome {
  if (!field) return { comparable: false, reason: 'No field measurement available.' };
  if (!lab) return { comparable: false, reason: 'No lab measurement available.' };

  if (field.metric !== metric) {
    return { comparable: false, reason: `Field metric is ${field.metric}, expected ${metric}.` };
  }
  if (lab.metric !== metric) {
    return {
      comparable: false,
      reason: `Lab metric is ${lab.metric}, not comparable to field ${metric} (INP is never compared to TBT).`,
    };
  }
  if (field.formFactor !== lab.formFactor) {
    return {
      comparable: false,
      reason: `Form factor mismatch: field ${field.formFactor} vs lab ${lab.formFactor}.`,
    };
  }

  let fieldValue: number;
  let labValue: number;
  if (metric === 'lcp') {
    const f = toMs(field.value, field.unit);
    const l = toMs(lab.value, lab.unit);
    if (f === null || l === null) {
      return { comparable: false, reason: 'LCP requires time units (ms or s).' };
    }
    fieldValue = f;
    labValue = l;
  } else {
    if (field.unit !== 'score' || lab.unit !== 'score') {
      return { comparable: false, reason: 'CLS requires score units.' };
    }
    fieldValue = field.value;
    labValue = lab.value;
  }

  const scopeNote =
    field.scope === 'origin'
      ? 'Field data is origin-level; lab data is page-level. Scope differs.'
      : undefined;

  return {
    comparable: true,
    delta: fieldValue - labValue,
    ...(scopeNote ? { scopeNote } : {}),
    explanation:
      'Field (CrUX) and lab (Lighthouse) measure different environments: field is real-user p75 over ~28 days; lab is a single synthetic run. They are not expected to be identical.',
  };
}
