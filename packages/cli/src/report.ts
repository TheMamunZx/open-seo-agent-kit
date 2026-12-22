/**
 * CLI report rendering (Phase CLI.1).
 *
 * Turns an existing AuditResult into either a readable terminal report or a
 * faithful JSON serialization. No crawler or audit logic lives here, and no
 * values are invented: unavailable data is shown as "Not measured".
 */

import type { AuditResult, Finding, FindingSeverity } from '@open-seo-agent-kit/core';

/** Severity display order (most severe first). */
const SEVERITY_ORDER: readonly FindingSeverity[] = ['critical', 'high', 'medium', 'low', 'info'];

/** Optional data not carried on AuditResult but observable by the CLI. */
export interface TextReportOptions {
  /** Number of pages actually crawled, when the CLI observed the crawl result. */
  readonly pagesCrawled?: number | null;
}

function heading(label: string): string {
  return `${label}\n${'='.repeat(label.length)}`;
}

function severityHeading(severity: FindingSeverity): string {
  const label = severity.toUpperCase();
  return `${label}\n${'-'.repeat(label.length)}`;
}

function measurementText(finding: Finding): string {
  const state = finding.measurementState;
  switch (state.kind) {
    case 'notMeasured':
      return `notMeasured (${state.reason})`;
    case 'unavailable':
      return `unavailable (${state.reason})`;
    case 'estimated':
      return `estimated (method: ${state.method})`;
    case 'measured':
    default:
      return 'measured';
  }
}

function renderFinding(finding: Finding): string[] {
  const lines: string[] = [];
  lines.push(`  ${finding.rule}`);
  lines.push(`    URL: ${finding.url}`);
  lines.push(`    Measurement: ${measurementText(finding)}`);
  lines.push(`    ${finding.title}`);
  if (finding.recommendation.trim() !== '') {
    lines.push(`    Recommendation: ${finding.recommendation}`);
  }
  return lines;
}

/**
 * Render a human-readable terminal report.
 *
 * Groups findings by severity (critical → info), preserving their original
 * order within each group. Empty severity groups are omitted.
 */
export function renderTextReport(result: AuditResult, options: TextReportOptions = {}): string {
  const lines: string[] = [];
  lines.push(heading('Open SEO audit report'));
  lines.push('');
  lines.push(`Target:        ${result.target.url}`);
  lines.push(`Status:        ${result.status}`);
  lines.push(`Duration:      ${result.durationMs} ms`);
  lines.push(
    `Pages crawled: ${options.pagesCrawled === undefined || options.pagesCrawled === null ? 'Not measured' : String(options.pagesCrawled)}`
  );
  lines.push(`Findings:      ${result.findings.length}`);
  lines.push('');

  if (result.findings.length === 0) {
    lines.push('No findings.');
    return lines.join('\n') + '\n';
  }

  const grouped = new Map<FindingSeverity, Finding[]>();
  for (const finding of result.findings) {
    const bucket = grouped.get(finding.severity) ?? [];
    bucket.push(finding);
    grouped.set(finding.severity, bucket);
  }

  for (const severity of SEVERITY_ORDER) {
    const bucket = grouped.get(severity);
    if (!bucket || bucket.length === 0) continue;
    lines.push(severityHeading(severity));
    lines.push(`Count: ${bucket.length}`);
    lines.push('');
    for (const finding of bucket) {
      lines.push(...renderFinding(finding));
      lines.push('');
    }
  }

  return lines.join('\n').replace(/\n+$/, '\n');
}

/**
 * Serialize the actual AuditResult as JSON without dropping findings or
 * evidence. Error instances (which JSON would otherwise render as `{}`) are
 * expanded to `{ name, message }` so failure information is never lost.
 */
export function serializeJsonReport(result: AuditResult): string {
  const replacer = (_key: string, value: unknown): unknown => {
    if (value instanceof Error) {
      return { name: value.name, message: value.message };
    }
    return value;
  };
  return JSON.stringify(result, replacer, 2);
}
