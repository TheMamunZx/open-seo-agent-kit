/**
 * Rule: indexability directives.
 *
 * Combines generic and Googlebot-specific directives from meta robots,
 * meta googlebot, and X-Robots-Tag (general + user-agent-prefixed). Applies
 * the most restrictive instruction: `index`/`follow`/`all` never override a
 * restrictive directive. Distinguishes crawl accessibility from
 * indexability. Googlebot-news directives are NOT treated as Googlebot
 * web-search directives.
 */

import type { Finding } from '@open-seo-agent-kit/core';
import { makeFinding } from '../finding.js';
import { isNofollow, isNoindex, parseXRobotsTagSources } from '../finding.js';
import type { RuleContext, TechnicalRule } from '../rule-context.js';

type Origin = 'meta-robots' | 'meta-googlebot' | 'x-robots-tag';

interface Source {
  readonly origin: Origin;
  readonly userAgent: string;
  readonly tokens: readonly string[];
}

const ORIGIN_LABEL: Record<Origin, string> = {
  'meta-robots': 'meta[name=robots]',
  'meta-googlebot': 'meta[name=googlebot]',
  'x-robots-tag': 'X-Robots-Tag',
};

function splitTokens(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[,\s]+/)
    .map((t) => t.trim())
    .filter((t) => t !== '');
}

function collectSources(page: Parameters<TechnicalRule>[0]): Source[] {
  const sources: Source[] = [];
  const signals = page.documentSignals;
  if (signals) {
    for (const content of signals.metaRobots) {
      sources.push({ origin: 'meta-robots', userAgent: 'all', tokens: splitTokens(content) });
    }
    for (const content of signals.metaGooglebot) {
      sources.push({ origin: 'meta-googlebot', userAgent: 'googlebot', tokens: splitTokens(content) });
    }
  }
  for (const src of parseXRobotsTagSources(page.headers['x-robots-tag'])) {
    sources.push({ origin: 'x-robots-tag', userAgent: src.userAgent, tokens: src.tokens });
  }
  return sources;
}

function union(sources: readonly Source[], predicate: (s: Source) => boolean): Set<string> {
  const set = new Set<string>();
  for (const s of sources) if (predicate(s)) for (const t of s.tokens) set.add(t);
  return set;
}

/** Provenance string: "<source> (<user-agent>): <directives>". */
function provenance(
  sources: readonly Source[],
  userAgent: string,
  matches: (token: string) => boolean
): string {
  const parts = sources
    .filter((s) => s.userAgent === userAgent && s.tokens.some(matches))
    .map((s) => `${ORIGIN_LABEL[s.origin]} (${s.userAgent}): ${s.tokens.join(', ')}`);
  return parts.join(' | ');
}

const noindexToken = (t: string): boolean => t === 'noindex' || t === 'none';
const nofollowToken = (t: string): boolean => t === 'nofollow' || t === 'none';

export const indexabilityRule: TechnicalRule = (page, _ctx: RuleContext): Finding[] => {
  // Crawl blocked by robots.txt: page-level directives are not observable.
  // Do not infer noindex, and do not infer indexable.
  if (page.crawlStatus === 'blocked') {
    return [
      makeFinding({
        rule: 'indexability-unavailable',
        title: 'Indexability directives not observable (robots.txt blocked)',
        description:
          'robots.txt disallowed crawling of this URL, so page-level indexing directives could not be observed. This is a crawl restriction; it is not evidence of noindex, nor of being indexable.',
        severity: 'info',
        impact: 'low',
        page,
        measurementState: {
          kind: 'notMeasured',
          reason: 'robots.txt blocked crawling; page-level indexing directives could not be observed.',
        },
        recommendation:
          'Allow crawling if you need to verify indexing directives. Do not rely on robots.txt to control indexing.',
      }),
    ];
  }

  if (page.crawlStatus !== 'fetched') return [];

  const signals = page.documentSignals;
  if (!signals) {
    return [
      makeFinding({
        rule: 'indexability-unavailable',
        title: 'Indexability directives not observable',
        description:
          'No HTML document signals were captured for this page, so indexability directives could not be evaluated.',
        severity: 'info',
        impact: 'low',
        page,
        measurementState: {
          kind: 'notMeasured',
          reason: 'Document signals unavailable (non-HTML or parse failure).',
        },
        recommendation: 'Ensure the page is served as crawlable HTML to evaluate indexability.',
      }),
    ];
  }

  const sources = collectSources(page);

  const general = union(sources, (s) => s.userAgent === 'all');
  const googlebot = union(sources, (s) => s.userAgent === 'googlebot');

  const findings: Finding[] = [];

  if (isNoindex(general)) {
    findings.push(
      makeFinding({
        rule: 'meta-noindex',
        title: 'Page declares noindex (all crawlers)',
        description:
          'A robots directive requests that this page not be indexed by any crawler. This is an explicit indexation directive, distinct from a robots.txt crawl block.',
        severity: 'high',
        impact: 'high',
        page,
        evidenceContent: provenance(sources, 'all', noindexToken) || [...general].join(', '),
        selector: 'meta[name=robots] or X-Robots-Tag',
        recommendation:
          'If this page should appear in search, remove the noindex directive. Confirm intent before removing.',
      })
    );
  }

  if (isNoindex(googlebot)) {
    findings.push(
      makeFinding({
        rule: 'googlebot-noindex',
        title: 'Page declares noindex for Googlebot',
        description:
          'A Googlebot-specific directive requests that Google not index this page. Evaluated separately from the Open SEO user-agent rules. A generic restrictive directive is never overridden by a Googlebot "index".',
        severity: 'high',
        impact: 'high',
        page,
        evidenceContent: provenance(sources, 'googlebot', noindexToken) || [...googlebot].join(', '),
        selector: 'meta[name=googlebot] or X-Robots-Tag: googlebot',
        recommendation:
          'If this page should be indexed by Google, remove the Googlebot noindex directive.',
      })
    );
  }

  if (isNofollow(general)) {
    findings.push(
      makeFinding({
        rule: 'meta-nofollow',
        title: 'Page declares nofollow',
        description: 'A robots directive requests that crawlers not follow links on this page.',
        severity: 'low',
        impact: 'medium',
        page,
        evidenceContent: provenance(sources, 'all', nofollowToken) || [...general].join(', '),
        recommendation: 'If links on this page should pass discovery, remove the nofollow directive.',
      })
    );
  }

  if (isNofollow(googlebot)) {
    findings.push(
      makeFinding({
        rule: 'googlebot-nofollow',
        title: 'Page declares nofollow for Googlebot',
        description: 'A Googlebot-specific directive requests that Google not follow links on this page.',
        severity: 'low',
        impact: 'medium',
        page,
        evidenceContent: provenance(sources, 'googlebot', nofollowToken) || [...googlebot].join(', '),
        recommendation: 'Remove the Googlebot nofollow directive if links should be followed.',
      })
    );
  }

  // Conflicting signals between general and Googlebot scopes.
  if (googlebot.size > 0 && isNoindex(general) !== isNoindex(googlebot)) {
    findings.push(
      makeFinding({
        rule: 'conflicting-indexation-directives',
        title: 'Conflicting indexation directives',
        description: 'General and Googlebot-specific robots directives disagree about indexing.',
        severity: 'medium',
        impact: 'medium',
        page,
        evidenceContent: `general: ${[...general].join(', ') || 'none'}; googlebot: ${[...googlebot].join(', ') || 'none'}`,
        recommendation: 'Align the directives to a single intended indexation state.',
      })
    );
  }

  // Other bot-specific directives (e.g. googlebot-news) are NOT applied to
  // Googlebot web search; surface them as informational only.
  const otherBots = sources.filter((s) => s.userAgent !== 'all' && s.userAgent !== 'googlebot');
  if (otherBots.length > 0) {
    findings.push(
      makeFinding({
        rule: 'other-bot-directive',
        title: 'Directives for other user-agents (informational)',
        description:
          'Directives targeting user-agents other than Googlebot web search (e.g. googlebot-news) were found and are not applied to general Googlebot evaluation.',
        severity: 'info',
        impact: 'low',
        page,
        evidenceContent: otherBots
          .map((s) => `${ORIGIN_LABEL[s.origin]} (${s.userAgent}): ${s.tokens.join(', ')}`)
          .join(' | '),
        recommendation: 'No action required unless these directives are unintended.',
      })
    );
  }

  return findings;
};
