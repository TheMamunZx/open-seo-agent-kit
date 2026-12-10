/**
 * Field vs lab comparison tests.
 */
import { describe, it, expect } from 'vitest';
import {
  compareFieldLab,
  type FieldMeasurement,
  type LabMeasurement,
} from '../../src/performance/comparison.js';

const field = (o: Partial<FieldMeasurement> = {}): FieldMeasurement => ({
  metric: 'lcp',
  value: 3000,
  unit: 'ms',
  scope: 'page',
  formFactor: 'phone',
  source: 'crux',
  ...o,
});

const lab = (o: Partial<LabMeasurement> = {}): LabMeasurement => ({
  metric: 'lcp',
  value: 2500,
  unit: 'ms',
  scope: 'page',
  formFactor: 'phone',
  source: 'lighthouse',
  ...o,
});

describe('compareFieldLab', () => {
  it('compares matching page/form-factor LCP', () => {
    const r = compareFieldLab('lcp', field({ value: 3000 }), lab({ value: 2500 }));
    expect(r.comparable).toBe(true);
    if (r.comparable) {
      expect(r.delta).toBe(500);
      expect(r.explanation).toMatch(/different environments/i);
    }
  });

  it('marks origin/page scope mismatch but stays comparable with a note', () => {
    const r = compareFieldLab('lcp', field({ scope: 'origin' }), lab());
    expect(r.comparable).toBe(true);
    if (r.comparable) expect(r.scopeNote).toMatch(/origin-level/i);
  });

  it('refuses PHONE field vs DESKTOP lab', () => {
    const r = compareFieldLab('lcp', field({ formFactor: 'phone' }), lab({ formFactor: 'desktop' }));
    expect(r.comparable).toBe(false);
    if (!r.comparable) expect(r.reason).toMatch(/Form factor/i);
  });

  it('refuses when field measurement is missing', () => {
    expect(compareFieldLab('lcp', undefined, lab()).comparable).toBe(false);
  });

  it('refuses when lab measurement is missing', () => {
    expect(compareFieldLab('lcp', field(), undefined).comparable).toBe(false);
  });

  it('normalizes LCP units (seconds → ms)', () => {
    const r = compareFieldLab('lcp', field({ value: 3000, unit: 'ms' }), lab({ value: 2.5, unit: 's' }));
    expect(r.comparable).toBe(true);
    if (r.comparable) expect(r.delta).toBe(500);
  });

  it('compares CLS with score units', () => {
    const r = compareFieldLab('cls', field({ metric: 'cls', value: 0.15, unit: 'score' }), lab({ metric: 'cls', value: 0.05, unit: 'score' }));
    expect(r.comparable).toBe(true);
    if (r.comparable) expect(r.delta).toBeCloseTo(0.1);
  });

  it('never compares INP to TBT', () => {
    const r = compareFieldLab('lcp', field(), lab({ metric: 'tbt' }));
    expect(r.comparable).toBe(false);
    if (!r.comparable) expect(r.reason).toMatch(/INP is never compared to TBT/i);
  });
});
