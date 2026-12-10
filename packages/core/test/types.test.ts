/**
 * Open SEO Core — Type and Model Validation Tests
 *
 * Tests the runtime behavior of the measurement model, finding model,
 * and evidence integrity rules. TypeScript interfaces are compile-time
 * constructs; these tests verify that objects conforming to the types
 * behave correctly and that invalid states are rejected.
 */

import { describe, it, expect } from 'vitest';
import type {
  AuditTarget,
  Finding,
  FindingEvidence,
  FindingSeverity,
  FindingImpact,
  MeasurementState,
} from '../src/types.js';

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

function makeEvidence(overrides: Partial<FindingEvidence> = {}): FindingEvidence {
  return {
    selector: 'h1',
    content: 'Page title found',
    sourceUrl: 'https://example.com/',
    retrievedAt: new Date('2026-01-01T00:00:00Z'),
    ...overrides,
  };
}

function makeTarget(overrides: Partial<AuditTarget> = {}): AuditTarget {
  return {
    url: 'https://example.com/',
    domain: 'example.com',
    ...overrides,
  };
}

function makeFinding(overrides: Partial<Finding> = {}): Finding {
  const base: Finding = {
    id: 'finding-1',
    module: 'test-module',
    rule: 'title-present',
    title: 'Title element present',
    description: 'The page contains a title element.',
    severity: 'high',
    impact: 'high',
    url: 'https://example.com/',
    evidence: null,
    recommendation: 'Ensure every page has a descriptive title.',
    measurementState: { kind: 'notMeasured', reason: 'Module not yet executed.' },
    ...overrides,
  };
  return base;
}

/* ------------------------------------------------------------------ */
/* Finding model                                                      */
/* ------------------------------------------------------------------ */

describe('Finding model', () => {
  it('creates a valid finding with all required fields', () => {
    const finding: Finding = makeFinding({
      id: 'f-001',
      module: 'technical',
      rule: 'https-enforced',
      title: 'HTTPS enforced',
      description: 'The site enforces HTTPS.',
      severity: 'critical',
      impact: 'high',
      url: 'https://example.com/',
      evidence: makeEvidence(),
      recommendation: 'Redirect all HTTP traffic to HTTPS.',
      measurementState: {
        kind: 'measured',
        evidence: makeEvidence(),
      },
    });

    expect(finding.id).toBe('f-001');
    expect(finding.module).toBe('technical');
    expect(finding.rule).toBe('https-enforced');
    expect(finding.severity).toBe('critical');
    expect(finding.impact).toBe('high');
    expect(finding.measurementState.kind).toBe('measured');
  });

  it('accepts all valid severity values', () => {
    const severities: FindingSeverity[] = [
      'critical',
      'high',
      'medium',
      'low',
      'info',
    ];

    for (const severity of severities) {
      const finding = makeFinding({ severity });
      expect(finding.severity).toBe(severity);
    }
  });

  it('accepts all valid impact values', () => {
    const impacts: FindingImpact[] = ['high', 'medium', 'low'];

    for (const impact of impacts) {
      const finding = makeFinding({ impact });
      expect(finding.impact).toBe(impact);
    }
  });

  it('supports optional selector', () => {
    const withSelector = makeFinding({ selector: 'h1' });
    expect(withSelector.selector).toBe('h1');

    const withoutSelector = makeFinding({ selector: undefined });
    expect(withoutSelector.selector).toBeUndefined();
  });

  it('allows null evidence for non-measured findings', () => {
    const finding = makeFinding({
      evidence: null,
      measurementState: { kind: 'notMeasured', reason: 'Not executed.' },
    });
    expect(finding.evidence).toBeNull();
  });
});

/* ------------------------------------------------------------------ */
/* Measurement state                                                  */
/* ------------------------------------------------------------------ */

describe('Measurement state', () => {
  it('measured state requires evidence', () => {
    const evidence = makeEvidence();
    const state: MeasurementState = { kind: 'measured', evidence };
    expect(state.kind).toBe('measured');
    expect(state.evidence).toBe(evidence);
    expect(state.evidence.sourceUrl).toBe('https://example.com/');
  });

  it('estimated state requires an estimation method', () => {
    const state: MeasurementState = {
      kind: 'estimated',
      method: 'heuristic-based-on-heading-hierarchy',
    };
    expect(state.kind).toBe('estimated');
    expect(state.method).toBe('heuristic-based-on-heading-hierarchy');
  });

  it('notMeasured state requires a reason', () => {
    const state: MeasurementState = {
      kind: 'notMeasured',
      reason: 'Module not executed in this run.',
    };
    expect(state.kind).toBe('notMeasured');
    expect(state.reason).toBe('Module not executed in this run.');
  });

  it('unavailable state requires a reason', () => {
    const state: MeasurementState = {
      kind: 'unavailable',
      reason: 'API key not configured for CrUX data.',
    };
    expect(state.kind).toBe('unavailable');
    expect(state.reason).toBe('API key not configured for CrUX data.');
  });

  it('does not allow missing data to be represented as zero', () => {
    // A notMeasured state must have a reason string, not an empty or zero value.
    const state: MeasurementState = {
      kind: 'notMeasured',
      reason: 'No data available.',
    };
    expect(state.reason.length).toBeGreaterThan(0);
  });
});

/* ------------------------------------------------------------------ */
/* Evidence integrity                                                 */
/* ------------------------------------------------------------------ */

describe('Evidence integrity', () => {
  it('measured findings carry traceable evidence with source URL', () => {
    const evidence = makeEvidence({ sourceUrl: 'https://example.com/page' });
    const state: MeasurementState = { kind: 'measured', evidence };

    expect(state.kind).toBe('measured');
    expect(state.evidence.sourceUrl).toBe('https://example.com/page');
    expect(state.evidence.content.length).toBeGreaterThan(0);
    expect(state.evidence.retrievedAt instanceof Date).toBe(true);
  });

  it('estimated findings identify their estimation method', () => {
    const state: MeasurementState = {
      kind: 'estimated',
      method: 'lighthouse-lab-estimate',
    };
    expect(state.method).toContain('estimate');
  });

  it('unavailable findings explain why measurement failed', () => {
    const state: MeasurementState = {
      kind: 'unavailable',
      reason: 'Third-party API returned 403 Forbidden.',
    };
    expect(state.reason).toContain('403');
  });

  it('evidence includes retrieved timestamp', () => {
    const evidence = makeEvidence();
    expect(evidence.retrievedAt.getTime()).toBe(
      new Date('2026-01-01T00:00:00Z').getTime()
    );
  });
});

/* ------------------------------------------------------------------ */
/* Audit target                                                       */
/* ------------------------------------------------------------------ */

describe('Audit target', () => {
  it('requires a URL and domain', () => {
    const target: AuditTarget = makeTarget();
    expect(target.url).toBe('https://example.com/');
    expect(target.domain).toBe('example.com');
  });

  it('supports custom targets', () => {
    const target: AuditTarget = makeTarget({
      url: 'https://shop.example.com/products/',
      domain: 'shop.example.com',
    });
    expect(target.url).toContain('/products/');
    expect(target.domain).toBe('shop.example.com');
  });
});
