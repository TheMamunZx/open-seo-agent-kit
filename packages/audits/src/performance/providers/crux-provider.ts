/**
 * Chrome UX Report (CrUX) field data provider.
 *
 * Official endpoint: https://chromeuxreport.googleapis.com/v1/records:queryRecord
 * Docs: https://developer.chrome.com/docs/crux/api
 *
 * Field data is aggregated real-user data over a rolling ~28-day period. It is
 * NOT instantaneous and origin-level data is never assigned to individual pages.
 */

import {
  ProviderError,
  redactSecrets,
  safeParseJson,
  type ProviderTransport,
} from '../performance-provider.js';

/** CrUX API endpoint (fixed). */
export const CRUX_ENDPOINT = 'https://chromeuxreport.googleapis.com/v1/records:queryRecord';

const METRIC_KEYS: Record<string, 'lcp' | 'inp' | 'cls'> = {
  largest_contentful_paint: 'lcp',
  interaction_to_next_paint: 'inp',
  cumulative_layout_shift: 'cls',
};

const REQUESTED_METRICS = [
  'largest_contentful_paint',
  'interaction_to_next_paint',
  'cumulative_layout_shift',
] as const;

/** A parsed CrUX metric. */
export interface CruxMetric {
  readonly metric: 'lcp' | 'inp' | 'cls';
  readonly p75: number;
  readonly unit: 'ms' | 'score';
  readonly histogram?: ReadonlyArray<{ start?: number; end?: number; density: number }>;
}

/** A parsed CrUX record for one scope + form factor. */
export interface CruxRecord {
  readonly identity: string;
  readonly scope: 'origin' | 'page';
  readonly formFactor: 'phone' | 'desktop';
  readonly metrics: Readonly<Partial<Record<'lcp' | 'inp' | 'cls', CruxMetric>>>;
  readonly collectionPeriod?: { firstDate: string; lastDate: string };
  readonly fetchedAt: Date;
  readonly status: 'ok' | 'no-data' | 'error';
  readonly errorReason?: string;
}

/** CrUX query configuration. */
export interface CruxConfig {
  readonly apiKey?: string;
  readonly transport: ProviderTransport;
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  /** Max requests; default 4, hard max 8. */
  readonly maxRequests?: number;
}

const HARD_MAX_REQUESTS = 8;

function formatDate(d: { year: number; month: number; day: number } | undefined): string | null {
  if (!d) return null;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.year}-${pad(d.month)}-${pad(d.day)}`;
}

/** Parse a CrUX queryRecord response body into a record. */
export function parseCruxResponse(
  raw: unknown,
  meta: { identity: string; scope: 'origin' | 'page'; formFactor: 'phone' | 'desktop'; fetchedAt: Date }
): CruxRecord {
  const base = {
    identity: meta.identity,
    scope: meta.scope,
    formFactor: meta.formFactor,
    fetchedAt: meta.fetchedAt,
  };

  if (typeof raw !== 'object' || raw === null || !('record' in raw)) {
    return { ...base, metrics: {}, status: 'no-data' };
  }

  const record = (raw as { record?: unknown }).record;
  if (typeof record !== 'object' || record === null) {
    return { ...base, metrics: {}, status: 'no-data' };
  }

  const metricsRaw = (record as { metrics?: unknown }).metrics;
  const metrics: Partial<Record<'lcp' | 'inp' | 'cls', CruxMetric>> = {};

  if (typeof metricsRaw === 'object' && metricsRaw !== null) {
    for (const [key, value] of Object.entries(metricsRaw as Record<string, unknown>)) {
      const metric = METRIC_KEYS[key];
      if (!metric || typeof value !== 'object' || value === null) continue;
      const v = value as { percentile?: unknown; histogram?: unknown };
      const percentileNum =
        typeof v.percentile === 'number'
          ? v.percentile
          : typeof v.percentile === 'string'
            ? Number(v.percentile)
            : NaN;
      if (!Number.isFinite(percentileNum)) continue;

      const histogram = Array.isArray(v.histogram)
        ? v.histogram
            .filter((h): h is { density: number; start?: number; end?: number } =>
              typeof h === 'object' && h !== null && typeof (h as { density?: unknown }).density === 'number')
            .map((h) => ({
              ...(typeof h.start === 'number' ? { start: h.start } : {}),
              ...(typeof h.end === 'number' ? { end: h.end } : {}),
              density: h.density,
            }))
        : undefined;

      metrics[metric] = {
        metric,
        p75: percentileNum,
        unit: metric === 'cls' ? 'score' : 'ms',
        ...(histogram ? { histogram } : {}),
      };
    }
  }

  const period = (record as { collectionPeriod?: { firstDate?: { year: number; month: number; day: number }; lastDate?: { year: number; month: number; day: number } } })
    .collectionPeriod;
  const firstDate = formatDate(period?.firstDate);
  const lastDate = formatDate(period?.lastDate);

  return {
    ...base,
    metrics,
    ...(firstDate && lastDate ? { collectionPeriod: { firstDate, lastDate } } : {}),
    status: Object.keys(metrics).length > 0 ? 'ok' : 'no-data',
  };
}

/** Targets for a CrUX audit (origin + seed page). */
export interface CruxTargets {
  readonly origin: string;
  readonly pageUrl: string;
}

/**
 * Query CrUX with a bounded number of requests:
 * origin PHONE, origin DESKTOP, page PHONE, page DESKTOP (max 4 by default).
 */
export async function queryCrux(config: CruxConfig, targets: CruxTargets): Promise<CruxRecord[]> {
  const max = Math.min(config.maxRequests ?? 4, HARD_MAX_REQUESTS);
  const variants: Array<{ scope: 'origin' | 'page'; identity: string; formFactor: 'phone' | 'desktop' }> = [
    { scope: 'origin', identity: targets.origin, formFactor: 'phone' },
    { scope: 'origin', identity: targets.origin, formFactor: 'desktop' },
    { scope: 'page', identity: targets.pageUrl, formFactor: 'phone' },
    { scope: 'page', identity: targets.pageUrl, formFactor: 'desktop' },
  ].slice(0, max) as Array<{ scope: 'origin' | 'page'; identity: string; formFactor: 'phone' | 'desktop' }>;

  const results: CruxRecord[] = [];
  for (const variant of variants) {
    const fetchedAt = new Date();
    const base = {
      identity: variant.identity,
      scope: variant.scope,
      formFactor: variant.formFactor,
      fetchedAt,
    };

    if (!config.apiKey) {
      results.push({ ...base, metrics: {}, status: 'error', errorReason: 'missing-api-key' });
      continue;
    }

    const url = `${CRUX_ENDPOINT}?key=${encodeURIComponent(config.apiKey)}`;
    const body = JSON.stringify({
      [variant.scope === 'origin' ? 'origin' : 'url']: variant.identity,
      formFactor: variant.formFactor.toUpperCase(),
      metrics: [...REQUESTED_METRICS],
    });

    try {
      const response = await config.transport(url, {
        method: 'POST',
        body,
        ...(config.signal ? { signal: config.signal } : {}),
        ...(config.timeoutMs ? { timeoutMs: config.timeoutMs } : {}),
      });

      if (response.status !== 200) {
        const reason = response.status === 429 ? 'quota-exceeded' : response.status === 403 || response.status === 401 ? 'authentication-failed' : `http-${response.status}`;
        results.push({ ...base, metrics: {}, status: 'error', errorReason: redactSecrets(reason, config.apiKey) });
        continue;
      }

      const json = safeParseJson(response.body);
      if (json === null) {
        results.push({ ...base, metrics: {}, status: 'error', errorReason: 'malformed-json' });
        continue;
      }
      results.push(parseCruxResponse(json, { identity: variant.identity, scope: variant.scope, formFactor: variant.formFactor, fetchedAt }));
    } catch (error) {
      const message = redactSecrets((error as Error).message, config.apiKey);
      const reason = error instanceof ProviderError ? `${error.code}: ${message}` : message;
      results.push({ ...base, metrics: {}, status: 'error', errorReason: reason });
    }
  }

  return results;
}
