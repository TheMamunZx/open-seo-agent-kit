/**
 * Rule: page availability.
 *
 * Classifies non-success outcomes from the crawl. Does NOT treat every
 * skipped URL as broken (robots-blocked, unsupported types, depth limits
 * are distinct).
 */

import { makeFinding } from '../finding.js';
import type { RuleContext, TechnicalRule } from '../rule-context.js';

export const availabilityRule: TechnicalRule = (page, _ctx: RuleContext) => {
  if (page.crawlStatus === 'cancelled') return [];
  if (page.crawlStatus === 'blocked') {
    return [
      makeFinding({
        rule: 'robots-blocked',
        title: 'URL blocked by robots.txt',
        description:
          'This URL was disallowed by robots.txt, so it was not fetched. This is a crawl restriction, NOT a noindex directive, and does not by itself establish that the URL cannot be indexed.',
        severity: 'info',
        impact: 'low',
        page,
        evidenceContent: 'Blocked by robots.txt',
        recommendation:
          'If this page should be crawled, review the robots.txt Disallow rule. Do not rely on robots.txt to remove a page from search results.',
      }),
    ];
  }
  if (page.crawlStatus === 'skipped') return [];

  if (page.crawlStatus === 'failed') {
    const status = page.httpStatus;
    const error = page.error ?? 'unknown error';

    if (status === null) {
      const isRedirect = /redirect/i.test(error);
      return [
        makeFinding({
          rule: isRedirect ? 'redirect-failure' : 'unfetchable-page',
          title: isRedirect ? 'Redirect failed' : 'Page could not be fetched',
          description: isRedirect
            ? `Following redirects for this URL failed: ${error}.`
            : `A network-level error prevented fetching this URL: ${error}.`,
          severity: 'medium',
          impact: 'medium',
          page,
          measurementState: {
            kind: 'measured',
            evidence: {
              content: error,
              sourceUrl: page.requestedUrl,
              retrievedAt: new Date(),
            },
          },
          recommendation:
            'Verify the URL is reachable and the server responds. Check for redirect loops, timeouts, or connection failures.',
        }),
      ];
    }

    if (status === 404 || status === 410) {
      return [
        makeFinding({
          rule: 'broken-internal-page',
          title: `Internal page returns HTTP ${status}`,
          description: `This internal URL responded with HTTP ${status} (${status === 410 ? 'gone' : 'not found'}).`,
          severity: 'medium',
          impact: 'medium',
          page,
          evidenceContent: `HTTP ${status}`,
          recommendation:
            'Remove or update links to this URL, restore the page, or redirect it to a relevant live page (301).',
        }),
      ];
    }

    if (status >= 500) {
      return [
        makeFinding({
          rule: 'server-error',
          title: `Internal page returns HTTP ${status}`,
          description: `This internal URL responded with a server error (HTTP ${status}).`,
          severity: 'high',
          impact: 'high',
          page,
          evidenceContent: `HTTP ${status}`,
          recommendation:
            'Investigate the server error. Search engines may drop the URL if the error persists.',
        }),
      ];
    }

    if (status === 401 || status === 403) {
      return [
        makeFinding({
          rule: 'auth-restricted-page',
          title: `Internal page returns HTTP ${status}`,
          description: `This internal URL is restricted (HTTP ${status}). Crawlers may be unable to access it.`,
          severity: 'medium',
          impact: 'low',
          page,
          evidenceContent: `HTTP ${status}`,
          recommendation:
            'Confirm whether the page should be publicly accessible. If so, adjust access controls for crawlers.',
        }),
      ];
    }

    return [
      makeFinding({
        rule: 'unexpected-status',
        title: `Internal page returns unexpected HTTP ${status}`,
        description: `This internal URL responded with an unexpected non-success status (HTTP ${status}).`,
        severity: 'low',
        impact: 'low',
        page,
        evidenceContent: `HTTP ${status}`,
        recommendation: 'Review the response; if the URL is obsolete, remove links or redirect it.',
      }),
    ];
  }

  // fetched 2xx: availability OK.
  return [];
};
