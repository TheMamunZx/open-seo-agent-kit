/**
 * Site rule: sitemap consistency.
 *
 * Uses only the sitemap information already returned by WebsiteCrawler.
 * Does not treat a missing sitemap as an error, does not claim submission
 * guarantees indexing, and never labels an uncrawled URL as broken.
 */

import type { Finding } from '@open-seo-agent-kit/core';
import { makeFinding } from '../finding.js';
import type { RuleContext, SiteRule } from '../rule-context.js';
import { pageCanonical, pageIsNoindex, syntheticPage } from './util.js';

export const sitemapConsistencyRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];
  const sitemap = ctx.crawl.sitemap;
  const entries = sitemap.discoveredUrls;

  // No sitemap discovered: NOT an automatic error.
  if (entries.length === 0 && !sitemap.truncated) return findings;

  // Duplicate entries: prefer the crawler's preserved duplicate observations
  // (measured evidence). Fall back to scanning discoveredUrls only when the
  // duplicates field is absent (older fixtures) AND the array itself contains
  // duplicates (direct observation). Never infer duplicates from deduplicated data.
  const duplicateEntries: Array<{ url: string; count: number; source?: string }> =
    sitemap.duplicates !== undefined && sitemap.duplicates.length > 0
      ? sitemap.duplicates.map((d) => ({
          url: d.url,
          count: d.count,
          source: d.sourceSitemapUrl,
        }))
      : (() => {
          const counts = new Map<string, number>();
          for (const u of entries) counts.set(u, (counts.get(u) ?? 0) + 1);
          return [...counts]
            .filter(([, n]) => n > 1)
            .map(([url, count]) => ({ url, count }));
        })();

  for (const d of duplicateEntries) {
    findings.push(
      makeFinding({
        rule: 'sitemap-duplicate-entry',
        title: 'Duplicate sitemap entry',
        description: `This URL appears ${d.count} times in the sitemap data.`,
        severity: 'low',
        impact: 'low',
        page: syntheticPage(d.url),
        url: d.url,
        evidenceContent: `${d.url} listed ${d.count} times${d.source ? ` (source sitemap: ${d.source})` : ''}`,
        recommendation: 'List each canonical URL once in the sitemap.',
        suffix: String(d.count),
      })
    );
  }

  let unvisited = 0;
  let verified = 0;

  for (const u of entries) {
    const page = ctx.pageByUrl.get(u);
    if (!page) {
      unvisited += 1;
      findings.push(
        makeFinding({
          rule: 'sitemap-url-unvisited',
          title: 'Sitemap URL was not crawled',
          description:
            'This sitemap URL has no crawl result. It may be robots-blocked, beyond page/depth limits, or inaccessible. It is NOT marked broken.',
          severity: 'info',
          impact: 'low',
          page: syntheticPage(u),
          url: u,
          measurementState: {
            kind: 'notMeasured',
            reason: 'URL not present in crawl results (blocked, out of limits, or unreachable).',
          },
          recommendation: 'Verify the URL separately if its status matters.',
        })
      );
      continue;
    }

    verified += 1;

    if (page.crawlStatus === 'blocked') {
      findings.push(
        makeFinding({
          rule: 'sitemap-url-robots-blocked',
          title: 'Sitemap URL blocked by robots.txt',
          description: 'This sitemap URL is disallowed by robots.txt. This is not a noindex signal.',
          severity: 'info',
          impact: 'low',
          page,
          url: u,
          evidenceContent: 'blocked by robots.txt',
          recommendation: 'Remove the Disallow rule or the sitemap entry if intentional.',
        })
      );
      continue;
    }

    const status = page.httpStatus;
    if (page.crawlStatus === 'failed' && status !== null) {
      if (status >= 500) {
        findings.push(
          makeFinding({
            rule: 'sitemap-url-server-error',
            title: `Sitemap URL returns HTTP ${status}`,
            description: 'A URL listed in the sitemap responded with a server error.',
            severity: 'high',
            impact: 'high',
            page,
            url: u,
            evidenceContent: `HTTP ${status}`,
            recommendation: 'Fix the server error or remove the URL from the sitemap.',
          })
        );
      } else if (status >= 400) {
        findings.push(
          makeFinding({
            rule: 'sitemap-url-client-error',
            title: `Sitemap URL returns HTTP ${status}`,
            description: 'A URL listed in the sitemap responded with a client error.',
            severity: 'medium',
            impact: 'medium',
            page,
            url: u,
            evidenceContent: `HTTP ${status}`,
            recommendation: 'Remove obsolete URLs from the sitemap or restore them.',
          })
        );
      }
      continue;
    }

    if (page.requestedUrl !== page.finalUrl) {
      findings.push(
        makeFinding({
          rule: 'sitemap-url-redirects',
          title: 'Sitemap URL redirects',
          description: `The sitemap lists ${u}, which redirects to ${page.finalUrl}.`,
          severity: 'low',
          impact: 'low',
          page,
          url: u,
          evidenceContent: `${u} → ${page.finalUrl}`,
          recommendation: `List the final URL (${page.finalUrl}) in the sitemap instead.`,
        })
      );
    }

    const noindex = pageIsNoindex(page);
    if (noindex === true) {
      findings.push(
        makeFinding({
          rule: 'sitemap-url-noindex',
          title: 'Sitemap URL is noindex',
          description: 'A URL listed in the sitemap declares noindex.',
          severity: 'medium',
          impact: 'medium',
          page,
          url: u,
          evidenceContent: 'noindex directive observed',
          recommendation: 'Remove noindex or remove the URL from the sitemap.',
        })
      );
    } else if (noindex === null) {
      // cannot verify
    }

    const canonical = pageCanonical(page);
    if (canonical !== null && canonical !== page.finalUrl) {
      findings.push(
        makeFinding({
          rule: 'sitemap-canonical-mismatch',
          title: 'Sitemap URL canonicalizes elsewhere',
          description: `The sitemap lists ${u}, but the page declares canonical ${canonical}.`,
          severity: 'medium',
          impact: 'medium',
          page,
          url: u,
          evidenceContent: `canonical: ${canonical}`,
          recommendation: 'List the canonical URL in the sitemap.',
        })
      );
    }
  }

  if (sitemap.truncated) {
    findings.push(
      makeFinding({
        rule: 'sitemap-truncated',
        title: 'Sitemap analysis truncated',
        description:
          'Open SEO limits prevented complete sitemap processing. Not all sitemap URLs were validated.',
        severity: 'info',
        impact: 'low',
        page: syntheticPage(ctx.crawl.startUrl),
        measurementState: {
          kind: 'notMeasured',
          reason: 'Sitemap parsing was truncated by configured safety limits.',
        },
        recommendation: 'Raise sitemap limits if complete coverage is required.',
      })
    );
  }

  if (unvisited > 0) {
    findings.push(
      makeFinding({
        rule: 'sitemap-partial-coverage',
        title: 'Sitemap only partially verified',
        description: `${unvisited} of ${entries.length} sitemap URLs were not crawled, so the entire sitemap was not validated.`,
        severity: 'info',
        impact: 'low',
        page: syntheticPage(ctx.crawl.startUrl),
        measurementState: {
          kind: 'notMeasured',
          reason: `${unvisited} sitemap URLs were not in crawl results; ${verified} were verified.`,
        },
        recommendation: 'Increase crawl limits to verify more sitemap URLs.',
        suffix: String(unvisited),
      })
    );
  }

  return findings;
};
