/**
 * Performance findings: field (CrUX), lab (Lighthouse), and field-vs-lab
 * comparison. Keeps field/lab, origin/page and phone/desktop strictly separate.
 */

import type { Finding } from '@open-seo-agent-kit/core';
import { makeFinding } from '../../technical/finding.js';
import { syntheticPage } from '../../technical/site-rules/util.js';
import type { SiteRule } from '../../technical/rule-context.js';
import { assessCwv, rateCls, rateInp, rateLcp, type VitalRating } from '../thresholds.js';
import { compareFieldLab } from '../comparison.js';
import { queryCrux, type CruxRecord, type CruxConfig } from '../providers/crux-provider.js';
import { queryPsi, type LabMetrics, type PsiResult, type PsiConfig } from '../providers/pagespeed-provider.js';
import type { ProviderTransport } from '../performance-provider.js';

function severityFor(rating: VitalRating): 'high' | 'medium' | 'info' {
  return rating === 'poor' ? 'high' : rating === 'needs-improvement' ? 'medium' : 'info';
}

function impactFor(rating: VitalRating): 'high' | 'medium' | 'low' {
  return rating === 'poor' ? 'high' : rating === 'needs-improvement' ? 'medium' : 'low';
}

function recommendFor(metric: 'lcp' | 'inp' | 'cls', rating: VitalRating): string {
  if (rating === 'good') return 'No action required for this metric.';
  if (metric === 'lcp') return 'Optimize the largest contentful element (image/text load, server response, render blocking).';
  if (metric === 'inp') return 'Reduce main-thread work and long tasks; optimize event handlers.';
  return 'Reduce layout shifts (reserve space for images/ads, avoid late-injected content).';
}

/** Field (CrUX) findings. Origin/page and phone/desktop are never merged. */
export function fieldVitalsFindings(records: readonly CruxRecord[]): Finding[] {
  const findings: Finding[] = [];
  for (const r of records) {
    const base = `${r.scope}:${r.formFactor}`;
    if (r.status === 'error') {
      findings.push(
        makeFinding({
          rule: 'field-data-unavailable',
          title: `CrUX ${r.scope} ${r.formFactor} unavailable`,
          description: `Field data could not be obtained: ${r.errorReason ?? 'unknown reason'}. This is not a failure of the audit.`,
          severity: 'info',
          impact: 'low',
          page: syntheticPage(r.identity),
          url: r.identity,
          measurementState: { kind: 'notMeasured', reason: r.errorReason ?? 'Field data unavailable.' },
          recommendation: 'Provide OPEN_SEO_GOOGLE_API_KEY or retry later (CrUX has quotas).',
          suffix: base,
        })
      );
      continue;
    }
    if (r.status === 'no-data') {
      findings.push(
        makeFinding({
          rule: 'field-data-no-record',
          title: `No CrUX record (${r.scope}, ${r.formFactor})`,
          description: 'CrUX has no record for this origin/page and form factor (insufficient traffic or no data).',
          severity: 'info',
          impact: 'low',
          page: syntheticPage(r.identity),
          url: r.identity,
          measurementState: { kind: 'notMeasured', reason: 'No CrUX record for this identity and form factor.' },
          recommendation: 'No action; low-traffic pages may lack field data.',
          suffix: base,
        })
      );
      continue;
    }

    const period = r.collectionPeriod
      ? `${r.collectionPeriod.firstDate}..${r.collectionPeriod.lastDate}`
      : 'unknown period';

    const emit = (m: 'lcp' | 'inp' | 'cls'): void => {
      const v = r.metrics[m];
      if (!v) return;
      const rating = m === 'lcp' ? rateLcp(v.p75) : m === 'inp' ? rateInp(v.p75) : rateCls(v.p75);
      findings.push(
        makeFinding({
          rule: `field-${m}-${rating}`,
          title: `Field ${m.toUpperCase()} ${rating} (${r.scope}, ${r.formFactor})`,
          description: `CrUX p75 ${m.toUpperCase()} = ${v.p75}${v.unit === 'ms' ? ' ms' : ''} over ${period}. p75 is aggregated real-user data over a rolling ~28-day window, not an instantaneous measurement.`,
          severity: severityFor(rating),
          impact: impactFor(rating),
          page: syntheticPage(r.identity),
          url: r.identity,
          evidenceContent: `p75=${v.p75}${v.unit === 'ms' ? 'ms' : ''}; scope=${r.scope}; formFactor=${r.formFactor}; period=${period}`,
          recommendation: recommendFor(m, rating),
          suffix: `${base}:${m}`,
        })
      );
    };
    emit('lcp');
    emit('inp');
    emit('cls');

    const assessment = assessCwv({
      ...(r.metrics.lcp ? { lcp: r.metrics.lcp.p75 } : {}),
      ...(r.metrics.inp ? { inp: r.metrics.inp.p75 } : {}),
      ...(r.metrics.cls ? { cls: r.metrics.cls.p75 } : {}),
    });
    findings.push(
      makeFinding({
        rule: `field-cwv-${assessment.assessment}`,
        title: `Field Core Web Vitals: ${assessment.assessment} (${r.scope}, ${r.formFactor})`,
        description: assessment.reason,
        severity: assessment.assessment === 'failed' ? 'medium' : 'info',
        impact: 'low',
        page: syntheticPage(r.identity),
        url: r.identity,
        measurementState: { kind: 'estimated', method: 'p75 threshold assessment from CrUX metrics' },
        recommendation: 'Review failing field metrics; the assessment is derived, not a Google signal.',
        suffix: base,
      })
    );
  }
  return findings;
}

/** Lab (Lighthouse) findings. Lab measurements are not real-user experience. */
export function labVitalsFindings(results: readonly PsiResult[]): Finding[] {
  const findings: Finding[] = [];
  for (const res of results) {
    const base = `lab:${res.strategy}`;
    if (res.status === 'error') {
      findings.push(
        makeFinding({
          rule: 'lab-data-unavailable',
          title: `Lighthouse ${res.strategy} unavailable`,
          description: `Lab data could not be obtained: ${res.errorReason ?? 'unknown reason'}.`,
          severity: 'info',
          impact: 'low',
          page: syntheticPage('lab'),
          url: 'lab',
          measurementState: { kind: 'notMeasured', reason: res.errorReason ?? 'Lab data unavailable.' },
          recommendation: 'Retry or check PageSpeed API quota.',
          suffix: base,
        })
      );
      continue;
    }
    const lab = res.lab;
    if (!lab) continue;

    const emit = (name: keyof LabMetrics, unit: string, value: number | undefined): void => {
      if (value === undefined) return;
      findings.push(
        makeFinding({
          rule: `lab-${name}`,
          title: `Lighthouse lab ${String(name).toUpperCase()} (${res.strategy})`,
          description: `Lab ${String(name).toUpperCase()} = ${value}${unit}. This is a synthetic single-run measurement, not real-user experience.`,
          severity: 'info',
          impact: 'low',
          page: syntheticPage(lab.finalUrl ?? 'lab'),
          url: lab.finalUrl ?? 'lab',
          evidenceContent: `${String(name)}=${value}${unit}; strategy=${res.strategy}; lighthouse=${lab.lighthouseVersion ?? 'unknown'}`,
          recommendation: 'Use as a diagnostic; TBT is not INP.',
          suffix: `${base}:${String(name)}`,
        })
      );
    };
    emit('lcp', 'ms', lab.lcp);
    emit('cls', '', lab.cls);
    emit('fcp', 'ms', lab.fcp);
    emit('tbt', 'ms', lab.tbt);
    emit('si', 'ms', lab.si);

    if (lab.performanceScore !== undefined) {
      findings.push(
        makeFinding({
          rule: 'lab-performance-score',
          title: `Lighthouse performance score ${Math.round(lab.performanceScore * 100)} (${res.strategy})`,
          description: 'Lighthouse performance category score. A low score is not a confirmed Google ranking penalty.',
          severity: 'info',
          impact: 'low',
          page: syntheticPage(lab.finalUrl ?? 'lab'),
          url: lab.finalUrl ?? 'lab',
          evidenceContent: `score=${lab.performanceScore}; lighthouse=${lab.lighthouseVersion ?? 'unknown'}`,
          recommendation: 'Review individual Lighthouse diagnostics.',
          suffix: base,
        })
      );
    }
  }
  return findings;
}

/** Compare field vs lab for LCP and CLS when scopes/form factors are compatible. */
export function performanceComparisonFindings(
  records: readonly CruxRecord[],
  results: readonly PsiResult[]
): Finding[] {
  const findings: Finding[] = [];
  for (const r of records) {
    if (r.status !== 'ok') continue;
    const psi = results.find(
      (p) =>
        p.status === 'ok' &&
        p.lab !== undefined &&
        p.strategy === (r.formFactor === 'phone' ? 'mobile' : 'desktop')
    );
    if (!psi?.lab) continue;

    for (const metric of ['lcp', 'cls'] as const) {
      const fv = r.metrics[metric];
      const lv = metric === 'lcp' ? psi.lab.lcp : psi.lab.cls;
      if (!fv || lv === undefined) continue;

      const outcome = compareFieldLab(
        metric,
        { metric, value: fv.p75, unit: fv.unit, scope: r.scope, formFactor: r.formFactor, source: 'crux' },
        { metric, value: lv, unit: metric === 'lcp' ? 'ms' : 'score', scope: 'page', formFactor: r.formFactor, source: 'lighthouse' }
      );

      if (outcome.comparable) {
        findings.push(
          makeFinding({
            rule: `comparison-${metric}`,
            title: `Field vs lab ${metric.toUpperCase()} (${r.scope}, ${r.formFactor})`,
            description: `${outcome.explanation} Field p75=${fv.p75}; lab=${lv}.`,
            severity: 'info',
            impact: 'low',
            page: syntheticPage(r.identity),
            url: r.identity,
            evidenceContent: `field=${fv.p75}; lab=${lv}; delta=${outcome.delta}${outcome.scopeNote ? `; ${outcome.scopeNote}` : ''}`,
            recommendation: 'Interpret field and lab together; do not expect them to be equal.',
            suffix: `${r.scope}:${r.formFactor}:${metric}`,
          })
        );
      } else {
        findings.push(
          makeFinding({
            rule: `comparison-${metric}-not-comparable`,
            title: `Field vs lab ${metric.toUpperCase()} not comparable`,
            description: outcome.reason,
            severity: 'info',
            impact: 'low',
            page: syntheticPage(r.identity),
            url: r.identity,
            measurementState: { kind: 'notMeasured', reason: outcome.reason },
            recommendation: 'Ensure matching page identity, form factor and units.',
            suffix: `${r.scope}:${r.formFactor}:${metric}`,
          })
        );
      }
    }
  }
  return findings;
}

/** Configuration for performance site rules. */
export interface PerformanceConfig {
  readonly transport: ProviderTransport;
  readonly cruxApiKey?: string;
  readonly cruxEnabled?: boolean;
  readonly cruxMaxRequests?: number;
  readonly psiApiKey?: string;
  readonly psiEnabled?: boolean;
  readonly timeoutMs?: number;
}

/**
 * Create performance site rules that reuse the existing CrawlResult seed URL.
 * CrUX and PSI failures are isolated; a missing CrUX key does not stop PSI.
 */
export function createPerformanceSiteRules(config: PerformanceConfig): SiteRule[] {
  return [
    async (ctx): Promise<Finding[]> => {
      const seed = ctx.crawl.seedFinalUrl || ctx.crawl.startUrl;
      const origin = new URL(seed).origin;
      const findings: Finding[] = [];

      let records: CruxRecord[] = [];
      if (config.cruxEnabled !== false) {
        try {
          const cruxConfig: CruxConfig = {
            transport: config.transport,
            signal: ctx.signal,
            ...(config.cruxApiKey ? { apiKey: config.cruxApiKey } : {}),
            ...(config.cruxMaxRequests ? { maxRequests: config.cruxMaxRequests } : {}),
            ...(config.timeoutMs ? { timeoutMs: config.timeoutMs } : {}),
          };
          records = await queryCrux(cruxConfig, { origin, pageUrl: seed });
          findings.push(...fieldVitalsFindings(records));
        } catch {
          // Isolated: CrUX failure never erases lab results.
        }
      }

      let psiResults: PsiResult[] = [];
      if (config.psiEnabled) {
        try {
          const psiConfig: PsiConfig = {
            transport: config.transport,
            enabled: true,
            signal: ctx.signal,
            ...(config.psiApiKey ? { apiKey: config.psiApiKey } : {}),
            ...(config.timeoutMs ? { timeoutMs: config.timeoutMs } : {}),
          };
          psiResults = await queryPsi(psiConfig, seed);
          findings.push(...labVitalsFindings(psiResults));
        } catch {
          // Isolated: PSI failure never erases field results.
        }
      }

      if (records.length > 0 && psiResults.length > 0) {
        findings.push(...performanceComparisonFindings(records, psiResults));
      }

      return findings;
    },
  ];
}
