/**
 * GEO rule: documented AI/search crawler robots.txt token policy observations.
 *
 * Uses only the bounded RobotsInfo.tokenPolicies already evaluated in memory
 * by WebsiteCrawler during its single robots.txt fetch.
 * - Never makes extra HTTP requests.
 * - Never recommends allowing every AI crawler (blocking training crawlers can
 *   be an intentional publisher preference).
 * - Never equates robots permission with actual network reachability, crawling,
 *   indexing, or AI citation likelihood.
 * - Keeps search, training/grounding control, and user-initiated retrieval distinct.
 */

import type { Finding } from '@open-seo-agent-kit/core';
import type { RobotsTokenPolicy } from '@open-seo-agent-kit/crawler';
import { makeFinding } from '../../technical/finding.js';
import type { RuleContext, SiteRule } from '../../technical/rule-context.js';
import { syntheticPage } from '../../technical/site-rules/util.js';

const GEO_MODULE_ID = 'geo';
const RULE_ID = 'geo-ai-crawler-accessibility';

export type AiCrawlerCategory =
  | 'search'
  | 'training'
  | 'user-initiated'
  | 'general-search'
  | 'usage-control';

export type AiCrawlerKind = 'crawler' | 'user-fetcher' | 'control-token';

export type AiCrawlerRobotsBehavior =
  | 'honored'
  | 'generally-ignores'
  | 'usage-control-token';

export interface AiCrawlerTokenSpec {
  readonly token: string;
  readonly provider: 'OpenAI' | 'Anthropic' | 'Perplexity' | 'Google';
  readonly purpose: string;
  readonly category: AiCrawlerCategory;
  readonly kind: AiCrawlerKind;
  readonly robotsBehavior: AiCrawlerRobotsBehavior;
  readonly caveat: string;
  readonly docsUrl: string;
}

/**
 * Fixed, immutable registry of the nine officially documented robots.txt tokens.
 * Note: OpenAI ChatGPT-User is intentionally excluded due to special robots
 * behavior and must not be treated as equivalent to OAI-SearchBot.
 */
export const AI_CRAWLER_TOKEN_REGISTRY: readonly AiCrawlerTokenSpec[] = Object.freeze([
  Object.freeze({
    token: 'OAI-SearchBot',
    provider: 'OpenAI',
    purpose: 'ChatGPT search',
    category: 'search',
    kind: 'crawler',
    robotsBehavior: 'honored',
    caveat:
      'Used for ChatGPT search indexing and citations; managed independently of GPTBot.',
    docsUrl: 'https://developers.openai.com/api/docs/bots',
  }),
  Object.freeze({
    token: 'GPTBot',
    provider: 'OpenAI',
    purpose: 'OpenAI training',
    category: 'training',
    kind: 'crawler',
    robotsBehavior: 'honored',
    caveat:
      'Collects content that may be used for OpenAI model training. Blocking GPTBot does NOT block ChatGPT search (OAI-SearchBot).',
    docsUrl: 'https://developers.openai.com/api/docs/bots',
  }),
  Object.freeze({
    token: 'Claude-SearchBot',
    provider: 'Anthropic',
    purpose: 'Claude search',
    category: 'search',
    kind: 'crawler',
    robotsBehavior: 'honored',
    caveat:
      'Indexes content for Claude search relevance; managed separately from ClaudeBot and Claude-User.',
    docsUrl:
      'https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler',
  }),
  Object.freeze({
    token: 'ClaudeBot',
    provider: 'Anthropic',
    purpose: 'Anthropic training',
    category: 'training',
    kind: 'crawler',
    robotsBehavior: 'honored',
    caveat:
      'Collects content to help train Anthropic models. Blocking ClaudeBot is a model-training preference and is separate from Claude-SearchBot.',
    docsUrl:
      'https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler',
  }),
  Object.freeze({
    token: 'Claude-User',
    provider: 'Anthropic',
    purpose: 'User-initiated retrieval',
    category: 'user-initiated',
    kind: 'user-fetcher',
    robotsBehavior: 'honored',
    caveat:
      'User-initiated on-demand fetcher; kept separate from ClaudeBot (training) and Claude-SearchBot (search).',
    docsUrl:
      'https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler',
  }),
  Object.freeze({
    token: 'PerplexityBot',
    provider: 'Perplexity',
    purpose: 'Perplexity search',
    category: 'search',
    kind: 'crawler',
    robotsBehavior: 'honored',
    caveat:
      'Discovers and indexes sites for Perplexity search citations (not foundation model training).',
    docsUrl: 'https://docs.perplexity.ai/docs/resources/perplexity-crawlers',
  }),
  Object.freeze({
    token: 'Perplexity-User',
    provider: 'Perplexity',
    purpose: 'User-initiated retrieval',
    category: 'user-initiated',
    kind: 'user-fetcher',
    robotsBehavior: 'generally-ignores',
    caveat:
      'Perplexity-User generally ignores robots.txt because fetches are triggered by direct user requests. The recorded rule reflects the site\'s declared robots.txt directive only, NOT effective access control.',
    docsUrl: 'https://docs.perplexity.ai/docs/resources/perplexity-crawlers',
  }),
  Object.freeze({
    token: 'Googlebot',
    provider: 'Google',
    purpose: 'General Google Search crawling',
    category: 'general-search',
    kind: 'crawler',
    robotsBehavior: 'honored',
    caveat:
      'General Google Search crawler, not a dedicated AI crawler. Google Search AI Overviews rely on the standard Google Search index.',
    docsUrl:
      'https://developers.google.com/crawling/docs/crawlers-fetchers/google-common-crawlers',
  }),
  Object.freeze({
    token: 'Google-Extended',
    provider: 'Google',
    purpose: 'Google training and non-Search grounding control',
    category: 'usage-control',
    kind: 'control-token',
    robotsBehavior: 'usage-control-token',
    caveat:
      'Google-Extended is a standalone robots.txt usage-control token, not a separate crawler. It does NOT control Google Search inclusion, ranking, or AI Overviews.',
    docsUrl: 'https://developers.google.com/crawling/docs/google-extended',
  }),
]);

/** Immutable list of token names passed via CrawlOptions.robotsAuditTokens. */
export const AI_CRAWLER_TOKENS: readonly string[] = Object.freeze(
  AI_CRAWLER_TOKEN_REGISTRY.map((entry) => entry.token)
);

function buildRobotsUrl(effectiveOrigin: string): string {
  try {
    return new URL('/robots.txt', effectiveOrigin).href;
  } catch {
    return `${effectiveOrigin.replace(/\/+$/, '')}/robots.txt`;
  }
}

function outcomePhrase(policy: RobotsTokenPolicy, spec: AiCrawlerTokenSpec): string {
  if (spec.robotsBehavior === 'generally-ignores') {
    switch (policy.outcome) {
      case 'allowed-explicit':
        return 'Declared allowed by explicit provider group (note: generally ignores robots.txt)';
      case 'disallowed-explicit':
        return 'Declared disallowed by explicit provider group (note: generally ignores robots.txt)';
      case 'allowed-wildcard':
        return 'Declared allowed by wildcard (*) group (note: generally ignores robots.txt)';
      case 'disallowed-wildcard':
        return 'Declared disallowed by wildcard (*) group (note: generally ignores robots.txt)';
      case 'allowed-implicit':
        return 'No applicable robots.txt restriction declared (note: generally ignores robots.txt)';
    }
  }

  switch (policy.outcome) {
    case 'allowed-explicit':
      return 'Allowed by explicit group';
    case 'disallowed-explicit':
      return 'Disallowed by explicit group';
    case 'allowed-wildcard':
      return 'Allowed via wildcard (*) group';
    case 'disallowed-wildcard':
      return 'Disallowed via wildcard (*) group';
    case 'allowed-implicit':
      return 'Implicitly allowed (no matching group)';
  }
}

function formatRule(policy: RobotsTokenPolicy): string {
  if (policy.winningRule === null) return 'none';
  const truncated = policy.winningRule.patternTruncated ? ' [truncated]' : '';
  return `${policy.winningRule.type}: ${policy.winningRule.pattern}${truncated}`;
}

export const aiCrawlerAccessibilityRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const { robots, effectiveOrigin, finishedAt } = ctx.crawl;
  const robotsUrl = buildRobotsUrl(effectiveOrigin);
  const robotsPage = syntheticPage(robotsUrl);

  if (
    robots.status === 'unavailable' ||
    robots.status === 'failClosed' ||
    robots.status === 'rateLimited'
  ) {
    const reasonByStatus = {
      unavailable:
        'robots.txt returned HTTP 4xx (unavailable); documented AI/search token policies could not be evaluated.',
      failClosed:
        'robots.txt fetch failed (HTTP 5xx or network/DNS error); documented AI/search token policies could not be evaluated.',
      rateLimited:
        'robots.txt request returned HTTP 429 (rate-limited); documented AI/search token policies could not be evaluated.',
    } as const;

    return [
      makeFinding({
        module: GEO_MODULE_ID,
        rule: RULE_ID,
        title: `AI/search robots token policies unavailable (${robots.status})`,
        description:
          `${reasonByStatus[robots.status]} ` +
          'No allowed or disallowed outcomes are inferred for any of the nine documented tokens. ' +
          'robots.txt policy does not prove actual network reachability, crawling, or indexing.',
        severity: 'info',
        impact: 'low',
        page: robotsPage,
        url: robotsUrl,
        measurementState: {
          kind: 'unavailable',
          reason: reasonByStatus[robots.status],
        },
        recommendation:
          'Ensure /robots.txt is reachable and returns a valid 2xx response if you want explicit token-policy evaluation.',
        suffix: 'unavailable',
      }),
    ];
  }

  if (robots.status === 'notFetched') {
    const reason = 'robots.txt was not fetched during this crawl.';
    return [
      makeFinding({
        module: GEO_MODULE_ID,
        rule: RULE_ID,
        title: 'AI/search robots token policies not measured (robots.txt not fetched)',
        description:
          `${reason} No allowed or disallowed outcomes were evaluated for the nine documented tokens.`,
        severity: 'info',
        impact: 'low',
        page: robotsPage,
        url: robotsUrl,
        measurementState: {
          kind: 'notMeasured',
          reason,
        },
        recommendation: 'Rerun with robots.txt fetching enabled to evaluate declared token policies.',
        suffix: 'not-fetched',
      }),
    ];
  }

  // robots.status === 'parsed'
  const tokenPolicies = robots.tokenPolicies;
  if (tokenPolicies === undefined || tokenPolicies.length === 0) {
    const reason = 'Per-token robots.txt evaluations were not collected during this crawl.';
    return [
      makeFinding({
        module: GEO_MODULE_ID,
        rule: RULE_ID,
        title: 'AI/search robots token policies not measured (not collected)',
        description:
          `${reason} Pass the GEO token registry via CrawlOptions.robotsAuditTokens to evaluate declared policies without extra requests.`,
        severity: 'info',
        impact: 'low',
        page: robotsPage,
        url: robotsUrl,
        measurementState: {
          kind: 'notMeasured',
          reason,
        },
        recommendation: 'Enable robotsAuditTokens collection in the audit pipeline.',
        suffix: 'not-collected',
      }),
    ];
  }

  const byToken = new Map<string, RobotsTokenPolicy>();
  for (const policy of tokenPolicies) {
    byToken.set(policy.token.toLowerCase(), policy);
  }

  const findings: Finding[] = [];
  for (const spec of AI_CRAWLER_TOKEN_REGISTRY) {
    const policy = byToken.get(spec.token.toLowerCase());
    const suffix = spec.token.toLowerCase();

    if (policy === undefined) {
      const reason = `robots.txt was parsed, but token "${spec.token}" was not included in tokenPolicies.`;
      findings.push(
        makeFinding({
          module: GEO_MODULE_ID,
          rule: RULE_ID,
          title: `${spec.token} (${spec.provider}) policy not measured`,
          description:
            `${reason} Purpose: ${spec.purpose} (${spec.kind}). ${spec.caveat} Docs: ${spec.docsUrl}`,
          severity: 'info',
          impact: 'low',
          page: robotsPage,
          url: robotsUrl,
          measurementState: {
            kind: 'notMeasured',
            reason,
          },
          recommendation: 'Ensure the full GEO token registry is supplied to CrawlOptions.robotsAuditTokens.',
          suffix,
        })
      );
      continue;
    }

    const ruleText = formatRule(policy);
    const groupText =
      policy.matchedGroup === 'none'
        ? 'none (implicit)'
        : `${policy.matchedGroup} (${policy.matchedAgent ?? 'unknown'})`;

    const evidenceContent =
      `token=${spec.token}; provider=${spec.provider}; purpose=${spec.purpose}; ` +
      `category=${spec.category}; kind=${spec.kind}; path=${policy.path}; ` +
      `outcome=${policy.outcome}; allowed=${policy.allowed}; ` +
      `matchedGroup=${policy.matchedGroup}; matchedAgent=${policy.matchedAgent ?? 'none'}; ` +
      `winningRule=${ruleText}`;

    const behaviorNote =
      spec.robotsBehavior === 'generally-ignores'
        ? 'This outcome reflects the site\'s declared robots.txt rule only, NOT effective access control. '
        : spec.robotsBehavior === 'usage-control-token'
          ? 'This outcome reflects a declared usage-control directive, not a crawler fetch test. '
          : '';

    const description =
      `${spec.provider} token "${spec.token}" (${spec.purpose}, ${spec.kind}): ${outcomePhrase(policy, spec)} ` +
      `for path "${policy.path}" (matched group: ${groupText}; winning rule: ${ruleText}). ` +
      `${spec.caveat} ${behaviorNote}` +
      'This reports declared robots.txt directives only — it does not prove actual network reachability, crawling, indexing, or AI citation likelihood. ' +
      `Docs: ${spec.docsUrl}`;

    findings.push(
      makeFinding({
        module: GEO_MODULE_ID,
        rule: RULE_ID,
        title: `${spec.token} (${spec.provider} — ${spec.purpose}): ${outcomePhrase(policy, spec)}`,
        description,
        severity: 'info',
        impact: 'low',
        page: robotsPage,
        url: robotsUrl,
        measurementState: {
          kind: 'measured',
          evidence: {
            content: evidenceContent,
            sourceUrl: robotsUrl,
            retrievedAt: finishedAt,
          },
        },
        recommendation:
          'Confirm this declared directive matches your intended policy. Blocking training or non-search tokens can be an intentional publisher preference.',
        suffix,
      })
    );
  }

  return findings;
};
