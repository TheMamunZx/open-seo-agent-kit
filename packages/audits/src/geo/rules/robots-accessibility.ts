/**
 * GEO rule: robots.txt accessibility and crawl-policy observations.
 *
 * Uses only the shared CrawlResult produced by WebsiteCrawler.
 * - Does not re-fetch robots.txt.
 * - Evaluates only Open SEO's OpenSEO user-agent policy; AI-specific crawler
 *   directives (GPTBot, OAI-SearchBot, ClaudeBot, PerplexityBot, etc.) are not
 *   retained or evaluated in CrawlResult.
 * - Keeps robots.txt Sitemap directives distinct from independently discovered
 *   sitemap URLs.
 */

import type { Finding } from '@open-seo-agent-kit/core';
import { makeFinding } from '../../technical/finding.js';
import type { RuleContext, SiteRule } from '../../technical/rule-context.js';
import { syntheticPage } from '../../technical/site-rules/util.js';

const GEO_MODULE_ID = 'geo';
const RULE_ID = 'geo-robots-accessibility';

function buildRobotsUrl(effectiveOrigin: string): string {
  try {
    return new URL('/robots.txt', effectiveOrigin).href;
  } catch {
    return `${effectiveOrigin.replace(/\/+$/, '')}/robots.txt`;
  }
}

export const robotsAccessibilityRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];
  const { robots, sitemap, effectiveOrigin, finishedAt } = ctx.crawl;
  const robotsUrl = buildRobotsUrl(effectiveOrigin);
  const robotsPage = syntheticPage(robotsUrl);

  switch (robots.status) {
    case 'parsed': {
      const content =
        `status=parsed; allowed=${robots.allowed}; ` +
        `robotsSitemapDirectives=${robots.sitemaps.length}; ` +
        `crawlDelayMs=${robots.crawlDelayMs ?? 'none'}`;
      findings.push(
        makeFinding({
          module: GEO_MODULE_ID,
          rule: RULE_ID,
          title: 'robots.txt parsed for OpenSEO user-agent',
          description:
            'robots.txt was fetched and parsed for the OpenSEO user-agent policy only. ' +
            'The allowed flag only indicates the crawler did not fail closed; it does NOT prove every URL path is allowed. ' +
            'AI-specific crawler policies (such as GPTBot, OAI-SearchBot, ClaudeBot, or PerplexityBot) are not retained or evaluated in this crawl result.',
          severity: 'info',
          impact: 'low',
          page: robotsPage,
          url: robotsUrl,
          measurementState: {
            kind: 'measured',
            evidence: {
              content,
              sourceUrl: robotsUrl,
              retrievedAt: finishedAt,
            },
          },
          recommendation:
            'Review robots.txt rules directly if you need to verify policies for specific AI crawlers or individual URL paths.',
          suffix: 'robots-status',
        })
      );

      const directiveList =
        robots.sitemaps.length > 0 ? robots.sitemaps.slice(0, 10).join(', ') : 'none';
      findings.push(
        makeFinding({
          module: GEO_MODULE_ID,
          rule: RULE_ID,
          title:
            robots.sitemaps.length > 0
              ? `${robots.sitemaps.length} Sitemap directive(s) declared in robots.txt`
              : 'No Sitemap directives declared in robots.txt',
          description:
            robots.sitemaps.length > 0
              ? 'Sitemap directives explicitly declared in robots.txt. These are reported separately from sitemap URLs independently discovered by the crawler (such as probing /sitemap.xml).'
              : 'No Sitemap directive lines were found in the parsed robots.txt. This is informational only and distinct from whether a sitemap exists at /sitemap.xml.',
          severity: 'info',
          impact: 'low',
          page: robotsPage,
          url: robotsUrl,
          measurementState: {
            kind: 'measured',
            evidence: {
              content: `robotsSitemapDirectives=${robots.sitemaps.length}; values=${directiveList}`,
              sourceUrl: robotsUrl,
              retrievedAt: finishedAt,
            },
          },
          recommendation:
            robots.sitemaps.length > 0
              ? 'No action required.'
              : 'Optionally declare canonical sitemap URLs using Sitemap directives in robots.txt.',
          suffix: 'robots-sitemaps',
        })
      );
      break;
    }

    case 'unavailable':
      findings.push(
        makeFinding({
          module: GEO_MODULE_ID,
          rule: RULE_ID,
          title: 'robots.txt unavailable (HTTP 4xx)',
          description:
            'robots.txt returned a 4xx response (other than 429). Under RFC 9309, the crawler treats crawling as allowed by default, ' +
            'and Sitemap directives from robots.txt could not be read. AI-specific crawler policies were not checked.',
          severity: 'info',
          impact: 'low',
          page: robotsPage,
          url: robotsUrl,
          measurementState: {
            kind: 'unavailable',
            reason:
              'robots.txt returned HTTP 4xx (unavailable); Sitemap directives could not be read from robots.txt.',
          },
          recommendation:
            'Publish a valid robots.txt if you want explicit crawl directives and Sitemap declarations.',
          suffix: 'robots-status',
        })
      );
      break;

    case 'failClosed':
      findings.push(
        makeFinding({
          module: GEO_MODULE_ID,
          rule: RULE_ID,
          title: 'robots.txt could not be retrieved (fail-closed)',
          description:
            'robots.txt failed to load due to an HTTP 5xx, DNS, or network error. The crawler failed closed and disallowed subsequent crawling. ' +
            'Because robots.txt was not read, neither OpenSEO rules nor AI-specific crawler policies could be evaluated.',
          severity: 'medium',
          impact: 'medium',
          page: robotsPage,
          url: robotsUrl,
          measurementState: {
            kind: 'unavailable',
            reason:
              'robots.txt fetch failed (HTTP 5xx or network/DNS error); crawler failed closed and disallowed crawling.',
          },
          recommendation:
            'Ensure /robots.txt is reliably reachable and returns a valid 2xx or 404 response.',
          suffix: 'robots-status',
        })
      );
      break;

    case 'rateLimited':
      findings.push(
        makeFinding({
          module: GEO_MODULE_ID,
          rule: RULE_ID,
          title: 'robots.txt request was rate-limited (HTTP 429)',
          description:
            'The request to /robots.txt received HTTP 429, so robots.txt directives and Sitemap declarations could not be read. ' +
            'AI-specific crawler policies were not checked.',
          severity: 'info',
          impact: 'low',
          page: robotsPage,
          url: robotsUrl,
          measurementState: {
            kind: 'unavailable',
            reason: 'robots.txt request returned HTTP 429 (rate-limited).',
          },
          recommendation:
            'Avoid rate-limiting /robots.txt requests so crawlers can read your crawl policy.',
          suffix: 'robots-status',
        })
      );
      break;

    case 'notFetched':
      findings.push(
        makeFinding({
          module: GEO_MODULE_ID,
          rule: RULE_ID,
          title: 'robots.txt was not fetched',
          description:
            'robots.txt was not fetched during this crawl, so robots directives, Sitemap declarations, and AI-specific crawler policies were not evaluated.',
          severity: 'info',
          impact: 'low',
          page: robotsPage,
          url: robotsUrl,
          measurementState: {
            kind: 'notMeasured',
            reason: 'robots.txt was not fetched during this crawl.',
          },
          recommendation: 'No action; rerun with robots fetching enabled to inspect crawl policy.',
          suffix: 'robots-status',
        })
      );
      break;
  }

  // Independently discovered sitemap URLs (kept distinct from robots.sitemaps).
  const sitemapOriginUrl = effectiveOrigin || ctx.crawl.startUrl;
  const sitemapPage = syntheticPage(sitemapOriginUrl);
  if (sitemap.truncated) {
    findings.push(
      makeFinding({
        module: GEO_MODULE_ID,
        rule: RULE_ID,
        title: 'Discovered sitemap URL count incomplete (truncated)',
        description:
          `The crawler independently discovered at least ${sitemap.discoveredUrls.length} unique sitemap URL(s) (with ${sitemap.errors.length} error(s)), ` +
          'but sitemap processing hit safety limits. This count is distinct from Sitemap directives declared in robots.txt and may be a lower bound.',
        severity: 'info',
        impact: 'low',
        page: sitemapPage,
        url: sitemapOriginUrl,
        measurementState: {
          kind: 'notMeasured',
          reason: 'Sitemap discovery was truncated by safety limits; counts may be lower bounds.',
        },
        recommendation: 'Raise sitemap limits if complete sitemap discovery is required.',
        suffix: 'discovered-sitemaps',
      })
    );
  } else {
    findings.push(
      makeFinding({
        module: GEO_MODULE_ID,
        rule: RULE_ID,
        title:
          sitemap.discoveredUrls.length > 0
            ? `${sitemap.discoveredUrls.length} sitemap URL(s) discovered by crawler`
            : 'No sitemap URLs discovered by crawler',
        description:
          'Unique URLs independently discovered from fetched sitemaps (including default /sitemap.xml probing). ' +
          'This is distinct from Sitemap directives declared in robots.txt.',
        severity: 'info',
        impact: 'low',
        page: sitemapPage,
        url: sitemapOriginUrl,
        measurementState: {
          kind: 'measured',
          evidence: {
            content: `discoveredSitemapUrls=${sitemap.discoveredUrls.length}; urlsFound=${sitemap.urlsFound}; truncated=false; errors=${sitemap.errors.length}`,
            sourceUrl: sitemapOriginUrl,
            retrievedAt: finishedAt,
          },
        },
        recommendation: 'No action required.',
        suffix: 'discovered-sitemaps',
      })
    );
  }

  // Discovered pages blocked by robots.txt (never claim the seed page was blocked).
  for (const page of ctx.crawl.pages) {
    if (page.crawlStatus !== 'blocked' || page.discoverySource === 'start') continue;
    const reason = page.error ?? 'disallowed by robots.txt';
    findings.push(
      makeFinding({
        module: GEO_MODULE_ID,
        rule: RULE_ID,
        title: 'Discovered URL blocked by robots.txt',
        description:
          'This discovered URL was disallowed by the OpenSEO robots.txt policy and was not fetched. ' +
          'This is a crawl restriction, not a noindex directive, and does not indicate how AI-specific crawlers are configured.',
        severity: 'info',
        impact: 'low',
        page,
        url: page.requestedUrl,
        measurementState: {
          kind: 'measured',
          evidence: {
            content: `crawlStatus=blocked; discoverySource=${page.discoverySource}; depth=${page.depth}; error=${reason}`,
            sourceUrl: page.requestedUrl,
            retrievedAt: finishedAt,
          },
        },
        recommendation:
          'Confirm whether blocking this URL from crawling is intentional. Do not rely on robots.txt to control indexing.',
        suffix: 'blocked-page',
      })
    );
  }

  return findings;
};
