/**
 * Site rule: internal link health.
 *
 * Analyzes bounded per-page link observations from CrawlResult. Distinguishes
 * confirmed broken links from redirecting, robots-blocked, and unverified
 * destinations. A link to an unvisited or robots-blocked page is NOT broken.
 */

import type { Finding } from '@open-seo-agent-kit/core';
import { makeFinding } from '../finding.js';
import type { RuleContext, SiteRule } from '../rule-context.js';
import { syntheticPage } from './util.js';

export const internalLinkHealthRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];

  // Aggregate internal links by target URL → set of source pages.
  const byTarget = new Map<string, Set<string>>();
  let incomplete = false;
  for (const p of ctx.crawl.pages) {
    if (p.linksComplete === false) incomplete = true;
    for (const link of p.links ?? []) {
      if (!link.internal) continue;
      const set = byTarget.get(link.targetUrl) ?? new Set<string>();
      set.add(p.finalUrl);
      byTarget.set(link.targetUrl, set);
    }
  }

  const unverified: string[] = [];

  // Deterministic iteration order.
  for (const target of [...byTarget.keys()].sort()) {
    const sources = [...byTarget.get(target)!].sort();
    const sourceCount = sources.length;
    const dest = ctx.pageByUrl.get(target);
    const sourceList = sources.slice(0, 5).join(', ') + (sources.length > 5 ? ` (+${sources.length - 5})` : '');

    if (!dest) {
      unverified.push(target);
      continue;
    }

    if (dest.crawlStatus === 'blocked') {
      findings.push(
        makeFinding({
          rule: 'internal-link-robots-blocked',
          title: 'Internal link to robots-blocked URL',
          description: `A link points to ${target}, which is disallowed by robots.txt. This is not a broken link.`,
          severity: 'info',
          impact: 'low',
          page: syntheticPage(target),
          url: target,
          evidenceContent: `linked from ${sourceCount} page(s): ${sourceList}`,
          recommendation: 'If the destination should be reachable, adjust robots.txt.',
        })
      );
      continue;
    }

    if (dest.crawlStatus === 'failed') {
      const status = dest.httpStatus;
      if (status === null && dest.error && /loop/i.test(dest.error)) {
        findings.push(
          makeFinding({
            rule: 'internal-link-redirect-loop',
            title: 'Internal link to a redirect loop',
            description: `A link points to ${target}, whose redirect chain loops.`,
            severity: 'high',
            impact: 'high',
            page: syntheticPage(target),
            url: target,
            evidenceContent: `${dest.error} (linked from ${sourceCount} page(s))`,
            recommendation: 'Fix the redirect loop and update the link.',
          })
        );
      } else if (status !== null && (status === 404 || status === 410)) {
        findings.push(
          makeFinding({
            rule: 'internal-link-broken',
            title: `Internal link to HTTP ${status} page`,
            description: `A link points to ${target}, which returns HTTP ${status}.`,
            severity: 'medium',
            impact: 'medium',
            page: syntheticPage(target),
            url: target,
            evidenceContent: `HTTP ${status}; linked from ${sourceCount} page(s): ${sourceList}`,
            recommendation: 'Remove the link, restore the page, or redirect to a live page.',
          })
        );
        if (sourceCount > 1) {
          findings.push(
            makeFinding({
              rule: 'broken-link-cluster',
              title: 'Broken link cluster',
              description: `${sourceCount} pages link to the broken URL ${target}.`,
              severity: 'medium',
              impact: 'medium',
              page: syntheticPage(target),
              url: target,
              evidenceContent: `sources: ${sourceList}`,
              recommendation: 'Fixing this one target resolves the cluster.',
            })
          );
        }
      } else if (status !== null && status >= 500) {
        findings.push(
          makeFinding({
            rule: 'internal-link-server-error',
            title: `Internal link to HTTP ${status} page`,
            description: `A link points to ${target}, which returns a server error.`,
            severity: 'high',
            impact: 'high',
            page: syntheticPage(target),
            url: target,
            evidenceContent: `HTTP ${status}; linked from ${sourceCount} page(s)`,
            recommendation: 'Fix the server error.',
          })
        );
      }
      continue;
    }

    // Redirecting destination.
    if (dest.requestedUrl !== dest.finalUrl) {
      const hops = (dest.redirectChain?.length ?? 2) - 1;
      if (hops > 1) {
        findings.push(
          makeFinding({
            rule: 'internal-link-redirect-chain',
            title: 'Internal link to a redirect chain',
            description: `A link points to ${target}, which passes through ${hops} redirect hops to ${dest.finalUrl}.`,
            severity: 'medium',
            impact: 'medium',
            page: syntheticPage(target),
            url: target,
            evidenceContent: `${(dest.redirectChain ?? []).join(' → ')} (linked from ${sourceCount} page(s))`,
            recommendation: `Link directly to ${dest.finalUrl}.`,
          })
        );
      } else {
        findings.push(
          makeFinding({
            rule: 'internal-link-redirects',
            title: 'Internal link to a redirecting URL',
            description: `A link points to ${target}, which redirects to ${dest.finalUrl}. Not necessarily severe, but linking directly is preferable.`,
            severity: 'low',
            impact: 'low',
            page: syntheticPage(target),
            url: target,
            evidenceContent: `${target} → ${dest.finalUrl}`,
            recommendation: `Update the link to ${dest.finalUrl}.`,
          })
        );
      }
    }
  }

  if (unverified.length > 0) {
    findings.push(
      makeFinding({
        rule: 'internal-link-unverified',
        title: 'Internal link destinations not verified',
        description:
          'Some internal link targets were not crawled (page/depth limits or blocked). They are NOT marked broken.',
        severity: 'info',
        impact: 'low',
        page: syntheticPage(ctx.crawl.startUrl),
        measurementState: {
          kind: 'notMeasured',
          reason: `${unverified.length} link target(s) were not crawled in this run.`,
        },
        recommendation: 'Increase crawl limits to verify these destinations.',
      })
    );
  }

  if (incomplete) {
    findings.push(
      makeFinding({
        rule: 'link-extraction-incomplete',
        title: 'Link extraction was truncated',
        description:
          'At least one page exceeded the per-page link limit, so the link graph may be incomplete.',
        severity: 'info',
        impact: 'low',
        page: syntheticPage(ctx.crawl.startUrl),
        measurementState: {
          kind: 'notMeasured',
          reason: 'Per-page link extraction limit reached on at least one page.',
        },
        recommendation: 'Raise the per-page link limit if complete coverage is required.',
      })
    );
  }

  return findings;
};
