/**
 * PageSpeed / Lighthouse lab provider tests.
 */
import { describe, it, expect } from 'vitest';
import {
  parsePsiResponse,
  queryPsi,
  PSI_ENDPOINT,
} from '../../src/performance/providers/pagespeed-provider.js';
import type { ProviderTransport, ProviderRequest } from '../../src/performance/performance-provider.js';

const psiResponse = (overrides: Record<string, unknown> = {}) => ({
  lighthouseResult: {
    finalUrl: 'https://example.com/',
    fetchTime: '2026-02-01T00:00:00Z',
    lighthouseVersion: '12.0.0',
    warnings: ['Some warning'],
    categories: { performance: { score: 0.85 } },
    audits: {
      'largest-contentful-paint': { numericValue: 2200 },
      'cumulative-layout-shift': { numericValue: 0.03 },
      'first-contentful-paint': { numericValue: 1500 },
      'total-blocking-time': { numericValue: 120 },
      'speed-index': { numericValue: 3000 },
    },
    ...overrides,
  },
  // Field data that MUST be ignored:
  loadingExperience: { metrics: { LARGEST_CONTENTFUL_PAINT_MS: { percentile: 99999 } } },
  originLoadingExperience: { metrics: { CUMULATIVE_LAYOUT_SHIFT_SCORE: { percentile: 999 } } },
});

describe('parsePsiResponse', () => {
  it('parses lab metrics, version, score and final URL', () => {
    const lab = parsePsiResponse(psiResponse());
    expect(lab.lcp).toBe(2200);
    expect(lab.cls).toBe(0.03);
    expect(lab.fcp).toBe(1500);
    expect(lab.tbt).toBe(120);
    expect(lab.si).toBe(3000);
    expect(lab.performanceScore).toBe(0.85);
    expect(lab.lighthouseVersion).toBe('12.0.0');
    expect(lab.finalUrl).toBe('https://example.com/');
    expect(lab.warnings).toEqual(['Some warning']);
  });

  it('deliberately ignores PSI field data (loadingExperience)', () => {
    const lab = parsePsiResponse(psiResponse());
    expect(JSON.stringify(lab)).not.toContain('99999');
    expect(JSON.stringify(lab)).not.toContain('999');
  });

  it('does not report INP as a lab metric', () => {
    const lab = parsePsiResponse(psiResponse());
    expect('inp' in lab).toBe(false);
  });

  it('missing lab data → empty metrics (not inferred)', () => {
    const lab = parsePsiResponse({ lighthouseResult: { audits: {} } });
    expect(lab.lcp).toBeUndefined();
    expect(lab.tbt).toBeUndefined();
    expect(lab.warnings).toEqual([]);
  });

  it('malformed structure returns empty lab metrics', () => {
    expect(parsePsiResponse({}).lcp).toBeUndefined();
    expect(parsePsiResponse(null).lcp).toBeUndefined();
  });
});

function mockTransport(handler: (url: string, req: ProviderRequest) => { status: number; body: string }): {
  transport: ProviderTransport;
  calls: Array<{ url: string; req: ProviderRequest }>;
} {
  const calls: Array<{ url: string; req: ProviderRequest }> = [];
  return {
    calls,
    transport: async (url, req) => {
      calls.push({ url, req });
      return handler(url, req);
    },
  };
}

describe('queryPsi', () => {
  it('does nothing when disabled', async () => {
    const { transport, calls } = mockTransport(() => ({ status: 200, body: JSON.stringify(psiResponse()) }));
    const results = await queryPsi({ transport, enabled: false }, 'https://example.com/');
    expect(results).toEqual([]);
    expect(calls).toHaveLength(0);
  });

  it('queries mobile then desktop sequentially on the fixed endpoint', async () => {
    const { transport, calls } = mockTransport(() => ({ status: 200, body: JSON.stringify(psiResponse()) }));
    const results = await queryPsi({ transport, enabled: true }, 'https://example.com/');

    expect(results.map((r) => r.strategy)).toEqual(['mobile', 'desktop']);
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(c.url.startsWith(PSI_ENDPOINT)).toBe(true);
      expect(c.url).toContain('category=performance');
      expect(c.url).not.toContain('key=');
    }
    expect(calls[0]!.url).toContain('strategy=mobile');
    expect(calls[1]!.url).toContain('strategy=desktop');
    expect(results[0]!.lab?.lcp).toBe(2200);
  });

  it('includes the key when provided', async () => {
    const { transport, calls } = mockTransport(() => ({ status: 200, body: JSON.stringify(psiResponse()) }));
    await queryPsi({ transport, enabled: true, apiKey: 'KEY123' }, 'https://example.com/');
    expect(calls[0]!.url).toContain('key=KEY123');
  });

  it('records provider HTTP errors', async () => {
    const { transport } = mockTransport(() => ({ status: 500, body: '' }));
    const results = await queryPsi({ transport, enabled: true }, 'https://example.com/');
    expect(results.every((r) => r.status === 'error' && r.errorReason === 'http-500')).toBe(true);
  });

  it('records unexpected redirects as errors', async () => {
    const { transport } = mockTransport(() => ({ status: 302, body: '' }));
    const results = await queryPsi({ transport, enabled: true }, 'https://example.com/');
    expect(results[0]!.errorReason).toBe('http-302');
  });

  it('records malformed JSON', async () => {
    const { transport } = mockTransport(() => ({ status: 200, body: 'not json' }));
    const results = await queryPsi({ transport, enabled: true }, 'https://example.com/');
    expect(results[0]!.errorReason).toBe('malformed-json');
  });

  it('redacts the API key from errors', async () => {
    const SECRET = 'PSISECRET';
    const { transport } = mockTransport(() => {
      throw new Error(`failed key=${SECRET}`);
    });
    const results = await queryPsi({ transport, enabled: true, apiKey: SECRET }, 'https://example.com/');
    expect(results[0]!.errorReason).not.toContain(SECRET);
  });
});
