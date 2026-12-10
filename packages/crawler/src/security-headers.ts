/**
 * Open SEO Crawler — bounded HTTP security header observations.
 *
 * Preserves multiple header values separately (never merges CSP policies).
 * Header names are case-insensitive. Values and counts are bounded.
 */

/** Security-relevant response header names (lowercase). */
export const SECURITY_HEADER_NAMES = [
  'strict-transport-security',
  'content-security-policy',
  'content-security-policy-report-only',
  'x-content-type-options',
  'referrer-policy',
  'permissions-policy',
  'x-frame-options',
] as const;

export type SecurityHeaderName = (typeof SECURITY_HEADER_NAMES)[number];

/** Bounded multi-value security headers. */
export interface SecurityHeaders {
  readonly values: Readonly<Partial<Record<SecurityHeaderName, readonly string[]>>>;
  /** False when a value/count limit was reached. */
  readonly complete: boolean;
  readonly retrievedAt: Date;
}

const LIMITS = {
  maxValuesPerHeader: 5,
  maxValueLength: 2_048,
} as const;

/**
 * Extract the security-relevant headers from a distinct header map
 * (IncomingMessage.headersDistinct: Record<string, string[]>).
 */
export function extractSecurityHeaders(
  distinct: Record<string, string[] | undefined>,
  retrievedAt: Date
): SecurityHeaders {
  const values: Partial<Record<SecurityHeaderName, string[]>> = {};
  let complete = true;

  for (const name of SECURITY_HEADER_NAMES) {
    const raw = distinct[name];
    if (!raw || raw.length === 0) continue;

    const kept: string[] = [];
    for (const value of raw) {
      if (kept.length >= LIMITS.maxValuesPerHeader) {
        complete = false;
        break;
      }
      if (value.length > LIMITS.maxValueLength) {
        complete = false;
        kept.push(value.slice(0, LIMITS.maxValueLength));
      } else {
        kept.push(value);
      }
    }
    if (kept.length > 0) values[name] = kept;
  }

  return { values, complete, retrievedAt };
}
