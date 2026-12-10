/**
 * Rule: canonical link analysis.
 *
 * Canonical is a hint, not an absolute directive. Absence is not an error.
 * Cross-origin canonicals are not invalid merely for being cross-origin.
 * Never claims Google selected or accepted the canonical.
 */

import { makeFinding } from '../finding.js';
import { isNoindex, parseDirectives, parseXRobotsTag } from '../finding.js';
import type { RuleContext, TechnicalRule } from '../rule-context.js';

function targetIsNoindex(ctx: RuleContext, url: string): boolean | null {
  const page = ctx.pageByUrl.get(url);
  if (!page || !page.documentSignals) return null;
  const general = parseDirectives([
    ...page.documentSignals.metaRobots,
    ...[...parseXRobotsTag(page.headers['x-robots-tag']).general],
  ]);
  const googlebot = parseDirectives([
    ...page.documentSignals.metaGooglebot,
  ]);
  return isNoindex(general) || isNoindex(googlebot);
}

export const canonicalRule: TechnicalRule = (page, ctx: RuleContext) => {
  if (page.crawlStatus !== 'fetched') return [];
  const signals = page.documentSignals;
  if (!signals) return [];

  const findings = [];
  const canonicals = signals.canonical;

  // Absence is not an automatic error.
  if (canonicals.length === 0) return [];

  const resolvedValues = new Set(
    canonicals.map((c) => c.resolved).filter((v): v is string => v !== null)
  );

  if (canonicals.length > 1) {
    const conflicting = resolvedValues.size > 1;
    findings.push(
      makeFinding({
        rule: conflicting ? 'conflicting-canonical' : 'multiple-canonical',
        title: conflicting ? 'Conflicting canonical declarations' : 'Multiple canonical declarations',
        description: conflicting
          ? 'The page declares multiple canonical URLs with different targets, which is ambiguous.'
          : 'The page declares more than one canonical link (same target).',
        severity: 'medium',
        impact: 'medium',
        page,
        evidenceContent: canonicals.map((c) => c.raw).join(' | '),
        selector: 'link[rel=canonical]',
        recommendation:
          'Declare exactly one canonical URL per page, pointing to the preferred version.',
      })
    );
  }

  for (const c of canonicals) {
    if (c.resolved === null) {
      findings.push(
        makeFinding({
          rule: 'invalid-canonical',
          title: 'Invalid canonical URL',
          description: 'A canonical link contains a URL that could not be resolved to a valid http(s) URL.',
          severity: 'low',
          impact: 'low',
          page,
          evidenceContent: c.raw,
          selector: 'link[rel=canonical]',
          recommendation: 'Use a valid absolute or resolvable http(s) URL in the canonical link.',
          suffix: c.raw,
        })
      );
      continue;
    }

    // Cross-origin is informative only.
    try {
      const target = new URL(c.resolved);
      const self = new URL(page.finalUrl);
      if (target.origin !== self.origin) {
        findings.push(
          makeFinding({
            rule: 'cross-origin-canonical',
            title: 'Cross-origin canonical',
            description:
              'The canonical points to a different origin. This is not inherently invalid but should be intentional.',
            severity: 'info',
            impact: 'low',
            page,
            evidenceContent: c.resolved,
            recommendation:
              'Confirm the canonical intentionally consolidates to another domain (e.g., an authoritative version).',
            suffix: c.resolved,
          })
        );
      }
    } catch {
      /* ignore */
    }

    const targetPage = ctx.pageByUrl.get(c.resolved);
    if (!targetPage) {
      findings.push(
        makeFinding({
          rule: 'canonical-target-not-crawled',
          title: 'Canonical target not observed',
          description:
            'The canonical target was not crawled, so its status could not be verified.',
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: c.resolved,
          measurementState: {
            kind: 'notMeasured',
            reason: `Canonical target ${c.resolved} was not crawled in this run.`,
          },
          recommendation:
            'Ensure the canonical target is a live, indexable page. Run a crawl that includes it to verify.',
          suffix: c.resolved,
        })
      );
      continue;
    }

    if (targetPage.httpStatus !== null && (targetPage.httpStatus === 404 || targetPage.httpStatus === 410 || targetPage.httpStatus >= 500)) {
      findings.push(
        makeFinding({
          rule: 'canonical-target-error',
          title: `Canonical target returns HTTP ${targetPage.httpStatus}`,
          description: 'The declared canonical URL responds with an error status.',
          severity: 'medium',
          impact: 'medium',
          page,
          evidenceContent: `${c.resolved} → HTTP ${targetPage.httpStatus}`,
          recommendation:
            'Point the canonical to a live 200 page, or fix the target.',
          suffix: c.resolved,
        })
      );
    }

    const noindex = targetIsNoindex(ctx, c.resolved);
    if (noindex === true) {
      findings.push(
        makeFinding({
          rule: 'canonical-target-noindex',
          title: 'Canonical target is noindex',
          description:
            'The declared canonical URL is itself marked noindex, which sends contradictory signals.',
          severity: 'medium',
          impact: 'medium',
          page,
          evidenceContent: c.resolved,
          recommendation:
            'Do not canonicalize to a noindex page. Point the canonical to an indexable page.',
          suffix: c.resolved,
        })
      );
    }

    if (targetPage.requestedUrl !== targetPage.finalUrl) {
      findings.push(
        makeFinding({
          rule: 'canonical-target-redirects',
          title: 'Canonical target redirects',
          description: `The canonical target redirects to another URL (${targetPage.finalUrl}).`,
          severity: 'low',
          impact: 'low',
          page,
          evidenceContent: `${c.resolved} → ${targetPage.finalUrl}`,
          recommendation: `Update the canonical to the final URL: ${targetPage.finalUrl}.`,
          suffix: c.resolved,
        })
      );
    }
  }

  return findings;
};
