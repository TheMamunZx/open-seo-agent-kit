/**
 * Core Web Vitals threshold classification (pure functions).
 *
 * Thresholds are evaluated at the 75th percentile (p75).
 * Reference: https://web.dev/articles/vitals and
 * https://developers.google.com/search/docs/appearance/core-web-vitals
 */

/** Rating of a single metric. */
export type VitalRating = 'good' | 'needs-improvement' | 'poor';

/** Overall Core Web Vitals assessment. */
export type CwvAssessment = 'passed' | 'failed' | 'not-assessed';

/** LCP thresholds (ms): good ≤ 2500, needs ≤ 4000, else poor. */
export function rateLcp(ms: number): VitalRating {
  if (ms <= 2_500) return 'good';
  if (ms <= 4_000) return 'needs-improvement';
  return 'poor';
}

/** INP thresholds (ms): good ≤ 200, needs ≤ 500, else poor. */
export function rateInp(ms: number): VitalRating {
  if (ms <= 200) return 'good';
  if (ms <= 500) return 'needs-improvement';
  return 'poor';
}

/** CLS thresholds (score): good ≤ 0.1, needs ≤ 0.25, else poor. */
export function rateCls(score: number): VitalRating {
  if (score <= 0.1) return 'good';
  if (score <= 0.25) return 'needs-improvement';
  return 'poor';
}

/** Inputs to the overall assessment (p75 values). */
export interface CwvInputs {
  readonly lcp?: number;
  readonly inp?: number;
  readonly cls?: number;
}

/** Assessment result with an explicit reason. */
export interface CwvAssessmentResult {
  readonly assessment: CwvAssessment;
  readonly reason: string;
}

/**
 * Overall Core Web Vitals assessment.
 *
 * - Passing requires LCP and CLS available and good, with INP good when
 *   INP data is available.
 * - Any available non-good metric prevents a pass.
 * - Missing LCP or CLS → not-assessed (never inferred good).
 * - Missing INP → can still pass, but explicitly noted as not assessed.
 */
export function assessCwv(input: CwvInputs): CwvAssessmentResult {
  const hasLcp = input.lcp !== undefined;
  const hasCls = input.cls !== undefined;
  const hasInp = input.inp !== undefined;

  if (!hasLcp || !hasCls) {
    return {
      assessment: 'not-assessed',
      reason: 'LCP and CLS are required to assess Core Web Vitals; missing data is not treated as good.',
    };
  }

  const lcp = rateLcp(input.lcp!);
  const cls = rateCls(input.cls!);
  const inp = hasInp ? rateInp(input.inp!) : undefined;

  const anyNonGood = lcp !== 'good' || cls !== 'good' || (inp !== undefined && inp !== 'good');
  if (anyNonGood) {
    return {
      assessment: 'failed',
      reason: `At least one available metric is not good (LCP=${lcp}, CLS=${cls}${inp ? `, INP=${inp}` : ''}).`,
    };
  }

  if (!hasInp) {
    return {
      assessment: 'passed',
      reason: 'LCP and CLS are good; INP data is unavailable and was not assessed.',
    };
  }

  return { assessment: 'passed', reason: 'LCP, CLS and INP are all good.' };
}
