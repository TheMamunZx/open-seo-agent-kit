/**
 * PageSpeed Insights / Lighthouse lab data provider.
 *
 * Official endpoint: https://pagespeedonline.googleapis.com/pagespeedonline/v5/runPagespeed
 * Docs: https://developers.google.com/speed/docs/insights/v5/get-started
 *
 * Only Lighthouse LAB results are used. The PSI response's field data
 * (loadingExperience / originLoadingExperience) is deliberately IGNORED:
 * CrUX field data comes exclusively from the CrUX provider.
 */

import {
  ProviderError,
  redactSecrets,
  safeParseJson,
  type ProviderTransport,
} from '../performance-provider.js';

/** PageSpeed Insights endpoint (fixed). */
export const PSI_ENDPOINT = 'https://pagespeedonline.googleapis.com/pagespeedonline/v5/runPagespeed';

/** Lighthouse lab metrics (bounded, serializable). */
export interface LabMetrics {
  readonly lcp?: number;
  readonly cls?: number;
  readonly fcp?: number;
  readonly tbt?: number;
  readonly si?: number;
  readonly performanceScore?: number;
  readonly lighthouseVersion?: string;
  readonly finalUrl?: string;
  readonly fetchTime?: string;
  readonly warnings: readonly string[];
}

/** A PSI result for one strategy. */
export interface PsiResult {
  readonly strategy: 'mobile' | 'desktop';
  readonly fetchedAt: Date;
  readonly status: 'ok' | 'error';
  readonly lab?: LabMetrics;
  readonly errorReason?: string;
}

/** PageSpeed configuration. */
export interface PsiConfig {
  readonly apiKey?: string;
  readonly transport: ProviderTransport;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  /** Must be explicitly enabled; never sends URLs to Google by default. */
  readonly enabled: boolean;
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** Parse Lighthouse lab metrics from a PSI runPagespeed response. */
export function parsePsiResponse(raw: unknown): LabMetrics {
  const lab: {
    lcp?: number; cls?: number; fcp?: number; tbt?: number; si?: number;
    performanceScore?: number; lighthouseVersion?: string; finalUrl?: string; fetchTime?: string;
    warnings: string[];
  } = { warnings: [] };

  if (typeof raw !== 'object' || raw === null) return lab;

  // Deliberately ignore loadingExperience / originLoadingExperience.
  const lh = (raw as { lighthouseResult?: unknown }).lighthouseResult;
  if (typeof lh !== 'object' || lh === null) return lab;
  const result = lh as {
    finalUrl?: unknown;
    fetchTime?: unknown;
    lighthouseVersion?: unknown;
    warnings?: unknown;
    categories?: { performance?: { score?: unknown } };
    audits?: Record<string, { numericValue?: unknown }>;
  };

  if (typeof result.finalUrl === 'string') lab.finalUrl = result.finalUrl;
  if (typeof result.fetchTime === 'string') lab.fetchTime = result.fetchTime;
  if (typeof result.lighthouseVersion === 'string') lab.lighthouseVersion = result.lighthouseVersion;
  if (Array.isArray(result.warnings)) {
    lab.warnings = result.warnings.filter((w): w is string => typeof w === 'string').slice(0, 20);
  }
  const score = result.categories?.performance?.score;
  if (typeof score === 'number') lab.performanceScore = score;

  const audits = result.audits ?? {};
  lab.lcp = num(audits['largest-contentful-paint']?.numericValue);
  lab.cls = num(audits['cumulative-layout-shift']?.numericValue);
  lab.fcp = num(audits['first-contentful-paint']?.numericValue);
  lab.tbt = num(audits['total-blocking-time']?.numericValue);
  lab.si = num(audits['speed-index']?.numericValue);
  // INP is NOT a Lighthouse lab metric; TBT is a separate diagnostic.

  const cleaned: LabMetrics = {
    ...(lab.lcp !== undefined ? { lcp: lab.lcp } : {}),
    ...(lab.cls !== undefined ? { cls: lab.cls } : {}),
    ...(lab.fcp !== undefined ? { fcp: lab.fcp } : {}),
    ...(lab.tbt !== undefined ? { tbt: lab.tbt } : {}),
    ...(lab.si !== undefined ? { si: lab.si } : {}),
    ...(lab.performanceScore !== undefined ? { performanceScore: lab.performanceScore } : {}),
    ...(lab.lighthouseVersion !== undefined ? { lighthouseVersion: lab.lighthouseVersion } : {}),
    ...(lab.finalUrl !== undefined ? { finalUrl: lab.finalUrl } : {}),
    ...(lab.fetchTime !== undefined ? { fetchTime: lab.fetchTime } : {}),
    warnings: lab.warnings,
  };
  return cleaned;
}

/**
 * Query PSI for mobile and desktop (sequential). Requires explicit `enabled`.
 * Returns [] when disabled.
 */
export async function queryPsi(config: PsiConfig, targetUrl: string): Promise<PsiResult[]> {
  if (!config.enabled) return [];

  const results: PsiResult[] = [];
  for (const strategy of ['mobile', 'desktop'] as const) {
    const fetchedAt = new Date();
    const params = new URLSearchParams({ url: targetUrl, strategy, category: 'performance' });
    const url = `${PSI_ENDPOINT}?${params.toString()}${config.apiKey ? `&key=${encodeURIComponent(config.apiKey)}` : ''}`;

    try {
      const response = await config.transport(url, {
        method: 'GET',
        ...(config.signal ? { signal: config.signal } : {}),
        ...(config.timeoutMs ? { timeoutMs: config.timeoutMs } : {}),
      });
      if (response.status !== 200) {
        results.push({ strategy, fetchedAt, status: 'error', errorReason: `http-${response.status}` });
        continue;
      }
      const json = safeParseJson(response.body);
      if (json === null) {
        results.push({ strategy, fetchedAt, status: 'error', errorReason: 'malformed-json' });
        continue;
      }
      results.push({ strategy, fetchedAt, status: 'ok', lab: parsePsiResponse(json) });
    } catch (error) {
      const message = redactSecrets((error as Error).message, config.apiKey);
      const reason = error instanceof ProviderError ? `${error.code}: ${message}` : message;
      results.push({ strategy, fetchedAt, status: 'error', errorReason: reason });
    }
  }
  return results;
}
