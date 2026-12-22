/**
 * CLI report rendering tests (Phase CLI.1).
 */
import { describe, it, expect } from 'vitest';
import type { AuditResult, Finding, FindingSeverity } from '@open-seo-agent-kit/core';
import { renderTextReport, serializeJsonReport } from '../src/report.js';

const finding = (o: Partial<Finding> & { severity: FindingSeverity; rule: string }): Finding => ({
  id: `${o.rule}:https://example.com/`,
  module: 'google-rich-results',
  title: `${o.rule} title`,
  description: 'description',
  impact: 'medium',
  url: 'https://example.com/',
  evidence: null,
  recommendation: 'Fix it.',
  measurementState: { kind: 'measured', evidence: { content: 'c', sourceUrl: 'https://example.com/', retrievedAt: new Date('2026-01-01T00:00:00Z') } },
  ...o,
});

const result = (findings: Finding[], o: Partial<AuditResult> = {}): AuditResult => ({
  target: { url: 'https://example.com/', domain: 'example.com' },
  status: 'completed',
  modules: [{ module: 'technical-seo', findings, status: 'completed' }],
  findings,
  startedAt: new Date('2026-01-01T00:00:00Z'),
  finishedAt: new Date('2026-01-01T00:00:01Z'),
  durationMs: 1000,
  ...o,
});

describe('renderTextReport', () => {
  it('includes target, status, duration, and finding count', () => {
    const text = renderTextReport(result([finding({ severity: 'low', rule: 'a-rule' })]));
    expect(text).toContain('https://example.com/');
    expect(text).toContain('completed');
    expect(text).toContain('1000 ms');
    expect(text).toContain('Findings:      1');
  });

  it('groups findings by severity in order critical → info', () => {
    const text = renderTextReport(
      result([
        finding({ severity: 'info', rule: 'info-rule' }),
        finding({ severity: 'critical', rule: 'crit-rule' }),
        finding({ severity: 'low', rule: 'low-rule' }),
      ])
    );
    const crit = text.indexOf('CRITICAL');
    const low = text.indexOf('LOW');
    const info = text.indexOf('INFO');
    expect(crit).toBeGreaterThan(-1);
    expect(crit).toBeLessThan(low);
    expect(low).toBeLessThan(info);
  });

  it('renders rule id, url, measurement state and recommendation', () => {
    const text = renderTextReport(result([finding({ severity: 'medium', rule: 'my-rule', recommendation: 'Do the thing.' })]));
    expect(text).toContain('my-rule');
    expect(text).toContain('URL: https://example.com/');
    expect(text).toContain('Measurement: measured');
    expect(text).toContain('Recommendation: Do the thing.');
  });

  it('shows "Not measured" for pages crawled when unavailable', () => {
    const text = renderTextReport(result([]));
    expect(text).toContain('Pages crawled: Not measured');
  });

  it('shows the observed page count when provided', () => {
    const text = renderTextReport(result([]), { pagesCrawled: 7 });
    expect(text).toContain('Pages crawled: 7');
  });

  it('omits the recommendation line when none is provided', () => {
    const text = renderTextReport(result([finding({ severity: 'low', rule: 'r', recommendation: '' })]));
    expect(text).not.toContain('Recommendation:');
  });

  it('reports notMeasured reason for notMeasured findings', () => {
    const text = renderTextReport(
      result([finding({ severity: 'info', rule: 'r', measurementState: { kind: 'notMeasured', reason: 'no data' } })])
    );
    expect(text).toContain('notMeasured (no data)');
  });

  it('prints "No findings." for an empty result', () => {
    expect(renderTextReport(result([]))).toContain('No findings.');
  });
});

describe('serializeJsonReport', () => {
  it('produces valid JSON preserving the AuditResult structure and findings', () => {
    const original = result([
      finding({ severity: 'high', rule: 'r1' }),
      finding({ severity: 'low', rule: 'r2' }),
    ]);
    const parsed = JSON.parse(serializeJsonReport(original)) as AuditResult;
    expect(parsed.target.url).toBe('https://example.com/');
    expect(parsed.status).toBe('completed');
    expect(parsed.findings).toHaveLength(2);
    expect(parsed.findings[0]!.rule).toBe('r1');
  });

  it('expands Error instances instead of dropping them', () => {
    const original = result([], {
      modules: [{ module: 'technical-seo', findings: [], status: 'failed', error: new Error('boom') }],
    });
    const parsed = JSON.parse(serializeJsonReport(original)) as { modules: Array<{ error?: { name: string; message: string } }> };
    expect(parsed.modules[0]!.error).toEqual({ name: 'Error', message: 'boom' });
  });
});
