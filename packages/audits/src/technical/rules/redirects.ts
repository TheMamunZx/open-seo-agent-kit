/**
 * Rule: redirect analysis.
 *
 * Uses the crawler's recorded redirect chain. Distinguishes single-hop
 * redirects (often fine) from multi-hop chains. Permanent vs temporary
 * status codes are not captured by the crawler in this phase.
 */

import type { Finding } from '@open-seo-agent-kit/core';
import { makeFinding } from '../finding.js';
import type { RuleContext, TechnicalRule } from '../rule-context.js';

export const redirectsRule: TechnicalRule = (page, _ctx: RuleContext) => {
  const findings: Finding[] = [];

  // Redirect loop / failure (crawler reports these as failed pages).
  if (page.crawlStatus === 'failed' && page.error && /loop/i.test(page.error)) {
    findings.push(
      makeFinding({
        rule: 'redirect-loop',
        title: 'Redirect loop detected',
        description: `Following redirects for this URL entered a loop: ${page.error}.`,
        severity: 'high',
        impact: 'high',
        page,
        measurementState: {
          kind: 'measured',
          evidence: {
            content: page.error,
            sourceUrl: page.requestedUrl,
            retrievedAt: new Date(),
          },
        },
        recommendation: 'Break the redirect loop by pointing to a final destination.',
      })
    );
    return findings;
  }

  const chain = page.redirectChain;
  if (!chain || chain.length < 2) return findings;

  const hops = chain.length - 1;
  const chainText = chain.join(' → ');

  if (hops === 1) {
    findings.push(
      makeFinding({
        rule: 'single-redirect',
        title: 'URL redirects',
        description:
          'This URL redirects to another URL. A single redirect is usually acceptable. Permanent vs temporary status is not captured in this phase.',
        severity: 'info',
        impact: 'low',
        page,
        evidenceContent: chainText,
        recommendation: page.discoverySource === 'link'
          ? `Update internal links to point directly to ${page.finalUrl}.`
          : 'No action required if the redirect is intentional.',
      })
    );
  } else {
    findings.push(
      makeFinding({
        rule: 'redirect-chain',
        title: 'Redirect chain',
        description: `This URL passes through ${hops} redirect hops before the final URL. Chains add latency and can dilute signals.`,
        severity: 'medium',
        impact: 'medium',
        page,
        evidenceContent: chainText,
        recommendation: `Collapse the chain into a single redirect (or link directly) to ${page.finalUrl}.`,
      })
    );
  }

  // Internal links pointing to a redirecting URL.
  if (page.discoverySource === 'link' && page.requestedUrl !== page.finalUrl) {
    findings.push(
      makeFinding({
        rule: 'internal-link-redirects',
        title: 'Internal link points to a redirecting URL',
        description: `An internal link targets ${page.requestedUrl}, which redirects to ${page.finalUrl}.`,
        severity: 'low',
        impact: 'low',
        page,
        evidenceContent: `${page.requestedUrl} → ${page.finalUrl}`,
        recommendation: `Update the linking page to point directly to ${page.finalUrl}.`,
        suffix: page.requestedUrl,
      })
    );
  }

  return findings;
};
