/**
 * Rule: HTTPS analysis.
 *
 * Flags pages served over HTTP while noting redirect/canonical context.
 * Detects mixed HTTP/HTTPS internal URL usage.
 */

import { makeFinding } from '../finding.js';
import type { RuleContext, TechnicalRule } from '../rule-context.js';

export const httpsRule: TechnicalRule = (page, ctx: RuleContext) => {
  if (page.crawlStatus !== 'fetched') return [];
  const findings = [];

  if (page.finalUrl.startsWith('http://')) {
    const canonicalHttps = page.documentSignals?.canonical.some((c) =>
      c.resolved?.startsWith('https://')
    );
    findings.push(
      makeFinding({
        rule: 'served-over-http',
        title: 'Page served over HTTP',
        description: canonicalHttps
          ? 'This page is served over HTTP but declares an HTTPS canonical. HTTPS is a confirmed (lightweight) ranking signal and a trust issue.'
          : 'This page is served over HTTP with no observed HTTPS redirect. HTTPS is a confirmed (lightweight) ranking signal and a trust issue.',
        severity: 'medium',
        impact: 'medium',
        page,
        evidenceContent: `final URL: ${page.finalUrl}`,
        recommendation: canonicalHttps
          ? 'Serve the page over HTTPS (the canonical already points there).'
          : 'Serve the page over HTTPS and redirect HTTP to HTTPS.',
      })
    );
  }

  // Mixed HTTP/HTTPS internal URLs for the same host.
  const byHost = new Map<string, Set<string>>();
  for (const url of ctx.crawl.internalUrls) {
    try {
      const u = new URL(url);
      const set = byHost.get(u.host) ?? new Set<string>();
      set.add(u.protocol);
      byHost.set(u.host, set);
    } catch {
      /* ignore */
    }
  }
  for (const [host, schemes] of byHost) {
    if (schemes.has('http:') && schemes.has('https:')) {
      findings.push(
        makeFinding({
          rule: 'mixed-http-https',
          title: 'Mixed HTTP and HTTPS internal URLs',
          description: `Internal links reference both HTTP and HTTPS for ${host}.`,
          severity: 'low',
          impact: 'low',
          page,
          evidenceContent: `host ${host}: ${[...schemes].join(', ')}`,
          recommendation: 'Standardize internal links on HTTPS.',
          suffix: host,
        })
      );
    }
  }

  return findings;
};
