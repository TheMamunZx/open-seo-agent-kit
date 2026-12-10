/**
 * CrUX provider tests (mock transport, static fixtures).
 */
import { describe, it, expect } from 'vitest';
import {
  parseCruxResponse,
  queryCrux,
  CRUX_ENDPOINT,
  type CruxRecord,
} from '../../src/performance/providers/crux-provider.js';
import { ProviderError, type ProviderTransport, type ProviderRequest } from '../../src/performance/performance-provider.js';

const record = (o: { formFactor?: string; identityKey?: string; metrics?: Record<string, unknown> } = {}) => ({
  record: {
    key: { [o.identityKey ?? 'origin']: 'https://example.com', formFactor: o.formFactor ?? 'PHONE' },
    metrics: o.metrics ?? {
      largest_contentful_paint: { percentile: 2500, histogram: [{ start: 0, end: 2500, density: 0.8 }, { start: 2500, density: 0.2 }] },
      interaction_to_next_paint: { percentile: 150 },
      cumulative_layout_shift: { percentile: '0.05' },
    },
    collectionPeriod: { firstDate: { year: 2026, month: 1, day: 1 }, lastDate: { year: 2026, month: 1, day: 28 } },
  },
});

const meta = { identity: 'https://example.com', scope: 'origin' as const, formFactor: 'phone' as const, fetchedAt: new Date('2026-02-01T00:00:00Z') };

describe('parseCruxResponse', () => {
  it('parses LCP/INP/CLS p75, histogram and collection period', () => {
    const r = parseCruxResponse(record(), meta);
    expect(r.status).toBe('ok');
    expect(r.metrics.lcp?.p75).toBe(2500);
    expect(r.metrics.lcp?.unit).toBe('ms');
    expect(r.metrics.inp?.p75).toBe(150);
    expect(r.metrics.cls?.p75).toBeCloseTo(0.05);
    expect(r.metrics.cls?.unit).toBe('score');
    expect(r.metrics.lcp?.histogram).toHaveLength(2);
    expect(r.collectionPeriod).toEqual({ firstDate: '2026-01-01', lastDate: '2026-01-28' });
  });

  it('parses CLS string p75', () => {
    const r = parseCruxResponse(record({ metrics: { cumulative_layout_shift: { percentile: '0.12' } } }), meta);
    expect(r.metrics.cls?.p75).toBeCloseTo(0.12);
  });

  it('no record → no-data', () => {
    expect(parseCruxResponse({}, meta).status).toBe('no-data');
  });

  it('missing individual metric is simply absent', () => {
    const r = parseCruxResponse(record({ metrics: { largest_contentful_paint: { percentile: 2000 } } }), meta);
    expect(r.metrics.lcp?.p75).toBe(2000);
    expect(r.metrics.inp).toBeUndefined();
    expect(r.metrics.cls).toBeUndefined();
  });

  it('malformed metric values are ignored', () => {
    const r = parseCruxResponse(record({ metrics: { largest_contentful_paint: { percentile: 'not-a-number' } } }), meta);
    expect(r.metrics.lcp).toBeUndefined();
  });
});

function mockTransport(handler: (url: string, req: ProviderRequest) => { status: number; body: string } | Promise<never>): {
  transport: ProviderTransport;
  calls: Array<{ url: string; req: ProviderRequest }>;
} {
  const calls: Array<{ url: string; req: ProviderRequest }> = [];
  const transport: ProviderTransport = async (url, req) => {
    calls.push({ url, req });
    return handler(url, req);
  };
  return { transport, calls };
}

const targets = { origin: 'https://example.com', pageUrl: 'https://example.com/' };

describe('queryCrux', () => {
  it('uses the fixed endpoint, includes the key, and issues bounded origin/page phone/desktop requests', async () => {
    const { transport, calls } = mockTransport((url, req) => {
      const body = JSON.parse(req.body ?? '{}');
      return {
        status: 200,
        body: JSON.stringify(
          record({ identityKey: body.origin ? 'origin' : 'url', formFactor: body.formFactor })
        ),
      };
    });

    const results = await queryCrux({ apiKey: 'TESTKEY', transport }, targets);
    expect(results).toHaveLength(4);
    expect(calls).toHaveLength(4);
    for (const c of calls) {
      expect(c.url.startsWith(CRUX_ENDPOINT)).toBe(true);
      expect(c.url).toContain('key=TESTKEY');
      expect(c.req.method).toBe('POST');
    }
    expect(results.map((r) => r.scope)).toEqual(['origin', 'origin', 'page', 'page']);
    expect(results.map((r) => r.formFactor)).toEqual(['phone', 'desktop', 'phone', 'desktop']);
  });

  it('missing key → error records (not a failed audit)', async () => {
    const { transport, calls } = mockTransport(() => ({ status: 200, body: '{}' }));
    const results = await queryCrux({ transport }, targets);
    expect(results).toHaveLength(4);
    expect(results.every((r) => r.status === 'error' && r.errorReason === 'missing-api-key')).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('maps 429 to quota-exceeded and 403 to authentication-failed', async () => {
    const t1 = mockTransport(() => ({ status: 429, body: '' }));
    const r1 = await queryCrux({ apiKey: 'k', transport: t1.transport, maxRequests: 1 }, targets);
    expect(r1[0]!.errorReason).toBe('quota-exceeded');

    const t2 = mockTransport(() => ({ status: 403, body: '' }));
    const r2 = await queryCrux({ apiKey: 'k', transport: t2.transport, maxRequests: 1 }, targets);
    expect(r2[0]!.errorReason).toBe('authentication-failed');
  });

  it('malformed JSON → error', async () => {
    const { transport } = mockTransport(() => ({ status: 200, body: '{not json' }));
    const r = await queryCrux({ apiKey: 'k', transport, maxRequests: 1 }, targets);
    expect(r[0]!.errorReason).toBe('malformed-json');
  });

  it('transport failure (oversize/timeout/cancel) is captured as an error', async () => {
    const { transport } = mockTransport(() => {
      throw new ProviderError('response-too-large', 'Provider response exceeded the size limit.');
    });
    const r = await queryCrux({ apiKey: 'k', transport, maxRequests: 1 }, targets);
    expect(r[0]!.status).toBe('error');
    expect(r[0]!.errorReason).toContain('response-too-large');
  });

  it('redacts the API key from error reasons', async () => {
    const SECRET = 'SECRETKEY123';
    const { transport } = mockTransport(() => {
      throw new Error(`request failed for key=${SECRET}`);
    });
    const r = await queryCrux({ apiKey: SECRET, transport, maxRequests: 1 }, targets);
    expect(r[0]!.errorReason).not.toContain(SECRET);
    expect(r[0]!.errorReason).toContain('REDACTED');
  });
});
