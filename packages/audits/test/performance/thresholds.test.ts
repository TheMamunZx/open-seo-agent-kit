/**
 * Core Web Vitals threshold and assessment tests.
 */
import { describe, it, expect } from 'vitest';
import { rateLcp, rateInp, rateCls, assessCwv } from '../../src/performance/thresholds.js';

describe('LCP thresholds', () => {
  it('exact good boundary (2500)', () => expect(rateLcp(2500)).toBe('good'));
  it('just over good (2501)', () => expect(rateLcp(2501)).toBe('needs-improvement'));
  it('exact needs boundary (4000)', () => expect(rateLcp(4000)).toBe('needs-improvement'));
  it('just over needs (4001)', () => expect(rateLcp(4001)).toBe('poor'));
});

describe('INP thresholds', () => {
  it('exact good boundary (200)', () => expect(rateInp(200)).toBe('good'));
  it('just over good (201)', () => expect(rateInp(201)).toBe('needs-improvement'));
  it('exact needs boundary (500)', () => expect(rateInp(500)).toBe('needs-improvement'));
  it('just over needs (501)', () => expect(rateInp(501)).toBe('poor'));
});

describe('CLS thresholds', () => {
  it('exact good boundary (0.1)', () => expect(rateCls(0.1)).toBe('good'));
  it('just over good (0.11)', () => expect(rateCls(0.11)).toBe('needs-improvement'));
  it('exact needs boundary (0.25)', () => expect(rateCls(0.25)).toBe('needs-improvement'));
  it('just over needs (0.26)', () => expect(rateCls(0.26)).toBe('poor'));
});

describe('Overall CWV assessment', () => {
  it('passes with LCP+CLS good and no INP (INP not assessed)', () => {
    const r = assessCwv({ lcp: 2000, cls: 0.05 });
    expect(r.assessment).toBe('passed');
    expect(r.reason).toMatch(/INP/i);
  });
  it('passes with all three good', () => {
    expect(assessCwv({ lcp: 2000, cls: 0.05, inp: 150 }).assessment).toBe('passed');
  });
  it('fails when LCP is poor', () => {
    expect(assessCwv({ lcp: 5000, cls: 0.05 }).assessment).toBe('failed');
  });
  it('fails when INP is available and poor', () => {
    expect(assessCwv({ lcp: 2000, cls: 0.05, inp: 600 }).assessment).toBe('failed');
  });
  it('is not-assessed when CLS is missing', () => {
    expect(assessCwv({ lcp: 2000 }).assessment).toBe('not-assessed');
  });
  it('is not-assessed when empty', () => {
    expect(assessCwv({}).assessment).toBe('not-assessed');
  });
  it('never infers good from missing measurements', () => {
    expect(assessCwv({ cls: 0.05 }).assessment).not.toBe('passed');
  });
});
