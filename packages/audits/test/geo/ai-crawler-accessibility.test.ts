/**
 * Focused unit and single-crawl integration tests for geo-ai-crawler-accessibility (Step 6F).
 */
import { describe, it, expect } from 'vitest';
import type { AuditContext, AuditTarget, Finding } from '@open-seo-agent-kit/core';
import type {
  CrawlOptions,
  CrawlPageResult,
  CrawlResult,
  RobotsTokenPolicy,
} from '@open-seo-agent-kit/crawler';
import {
  AI_CRAWLER_TOKEN_REGISTRY,
  AI_CRAWLER_TOKENS,
  GEO_MODULE_ID,
  aiCrawlerAccessibilityRule,
} from '../../src/geo/index.js';
import {
  TechnicalSeoAuditModule,
  type CrawlProvider,
} from '../../src/technical/technical-audit.js';
import type { RuleContext } from '../../src/technical/rule-context.js';
import { page, signals, crawl, byRule } from '../technical/helpers.js';

const FIXED_DATE = new Date('2026-01-15T12:00:00Z');
const target: AuditTarget = { url: 'https://example.com/', domain: 'example.com' };

function makeContext(signal: AbortSignal = new AbortController().signal): AuditContext {
  return { target, signal, startedAt: FIXED_DATE };
}

function makeRuleCtx(crawlResult: CrawlResult): RuleContext {
  const pageByUrl = new Map<string, CrawlPageResult>();
  for (const p of crawlResult.pages) {
    if (!pageByUrl.has(p.requestedUrl)) pageByUrl.set(p.requestedUrl, p);
    if (!pageByUrl.has(p.finalUrl)) pageByUrl.set(p.finalUrl, p);
  }
  return {
    crawl: crawlResult,
    target: { url: crawlResult.startUrl, domain: new URL(crawlResult.startUrl).hostname },
    signal: new AbortController().signal,
    pageByUrl,
    duplicateTitles: new Set(),
    duplicateDescriptions: new Set(),
  };
}

function policy(
  token: string,
  overrides: Partial<RobotsTokenPolicy> = {}
): RobotsTokenPolicy {
  return {
    token,
    path: '/',
    outcome: 'allowed-implicit',
    allowed: true,
    matchedGroup: 'none',
    matchedAgent: null,
    winningRule: null,
    ...overrides,
  };
}

function bySuffix(findings: readonly Finding[], suffix: string): Finding | undefined {
  return findings.find((f) => f.id.endsWith(`:${suffix}`));
}

class RecordingCrawler implements CrawlProvider {
  calls = 0;
  lastOptions: CrawlOptions | undefined;
  constructor(private readonly result: CrawlResult) {}
  async crawl(_target: string, options?: CrawlOptions): Promise<CrawlResult> {
    this.calls += 1;
    this.lastOptions = options;
    return this.result;
  }
}

describe('AI_CRAWLER_TOKEN_REGISTRY', () => {
  it('contains exactly the nine documented tokens and excludes ChatGPT-User', () => {
    expect(AI_CRAWLER_TOKEN_REGISTRY).toHaveLength(9);
    expect(AI_CRAWLER_TOKENS).toEqual([
      'OAI-SearchBot',
      'GPTBot',
      'Claude-SearchBot',
      'ClaudeBot',
      'Claude-User',
      'PerplexityBot',
      'Perplexity-User',
      'Googlebot',
      'Google-Extended',
    ]);
    expect(AI_CRAWLER_TOKENS).not.toContain('ChatGPT-User');
    expect(Object.isFrozen(AI_CRAWLER_TOKEN_REGISTRY)).toBe(true);
    expect(Object.isFrozen(AI_CRAWLER_TOKENS)).toBe(true);
  });

  it('preserves required categories, kinds, caveats, and official docs URLs', () => {
    const byToken = new Map(AI_CRAWLER_TOKEN_REGISTRY.map((e) => [e.token, e]));

    expect(byToken.get('OAI-SearchBot')!.category).toBe('search');
    expect(byToken.get('GPTBot')!.category).toBe('training');
    expect(byToken.get('GPTBot')!.caveat).toContain('does NOT block ChatGPT search');

    expect(byToken.get('Claude-SearchBot')!.category).toBe('search');
    expect(byToken.get('ClaudeBot')!.category).toBe('training');
    expect(byToken.get('Claude-User')!.category).toBe('user-initiated');
    expect(byToken.get('Claude-User')!.kind).toBe('user-fetcher');

    expect(byToken.get('PerplexityBot')!.category).toBe('search');
    expect(byToken.get('Perplexity-User')!.category).toBe('user-initiated');
    expect(byToken.get('Perplexity-User')!.robotsBehavior).toBe('generally-ignores');

    expect(byToken.get('Googlebot')!.category).toBe('general-search');
    expect(byToken.get('Google-Extended')!.kind).toBe('control-token');
    expect(byToken.get('Google-Extended')!.category).toBe('usage-control');
    expect(byToken.get('Google-Extended')!.caveat).toContain('AI Overviews');

    for (const entry of AI_CRAWLER_TOKEN_REGISTRY) {
      expect(entry.docsUrl.startsWith('https://')).toBe(true);
    }
  });
});

describe('geo-ai-crawler-accessibility', () => {
  it('emits one deterministic measured finding per token distinguishing explicit, wildcard, and implicit outcomes', () => {
    const tokenPolicies: RobotsTokenPolicy[] = [
      policy('OAI-SearchBot', {
        outcome: 'allowed-explicit',
        allowed: true,
        matchedGroup: 'explicit',
        matchedAgent: 'oai-searchbot',
        winningRule: { type: 'allow', pattern: '/' },
      }),
      policy('GPTBot', {
        outcome: 'disallowed-explicit',
        allowed: false,
        matchedGroup: 'explicit',
        matchedAgent: 'gptbot',
        winningRule: { type: 'disallow', pattern: '/' },
      }),
      policy('Claude-SearchBot', {
        outcome: 'allowed-wildcard',
        allowed: true,
        matchedGroup: 'wildcard',
        matchedAgent: '*',
        winningRule: null,
      }),
      policy('ClaudeBot', {
        outcome: 'disallowed-wildcard',
        allowed: false,
        matchedGroup: 'wildcard',
        matchedAgent: '*',
        winningRule: { type: 'disallow', pattern: '/' },
      }),
      policy('Claude-User'),
      policy('PerplexityBot', {
        outcome: 'allowed-explicit',
        allowed: true,
        matchedGroup: 'explicit',
        matchedAgent: 'perplexitybot',
        winningRule: { type: 'allow', pattern: '/' },
      }),
      policy('Perplexity-User', {
        outcome: 'disallowed-explicit',
        allowed: false,
        matchedGroup: 'explicit',
        matchedAgent: 'perplexity-user',
        winningRule: { type: 'disallow', pattern: '/' },
      }),
      policy('Googlebot'),
      policy('Google-Extended', {
        outcome: 'disallowed-explicit',
        allowed: false,
        matchedGroup: 'explicit',
        matchedAgent: 'google-extended',
        winningRule: {
          type: 'disallow',
          pattern: '/' + 'x'.repeat(512),
          patternTruncated: true,
        },
      }),
    ];

    const c = crawl([page()], {
      robots: { status: 'parsed', allowed: true, sitemaps: [], tokenPolicies },
      finishedAt: FIXED_DATE,
    });

    const f = aiCrawlerAccessibilityRule(makeRuleCtx(c));
    expect(f).toHaveLength(9);

    for (const item of f) {
      expect(item.module).toBe(GEO_MODULE_ID);
      expect(item.rule).toBe('geo-ai-crawler-accessibility');
      expect(item.severity).toBe('info');
      expect(item.measurementState.kind).toBe('measured');
      expect(item.evidence?.sourceUrl).toBe('https://example.com/robots.txt');
      expect(item.evidence?.retrievedAt).toEqual(FIXED_DATE);
      expect(item.description).toContain('does not prove actual network reachability');
    }

    const gpt = bySuffix(f, 'gptbot')!;
    expect(gpt.id).toBe('geo-ai-crawler-accessibility:https://example.com/robots.txt:gptbot');
    expect(gpt.evidence!.content).toContain('outcome=disallowed-explicit');
    expect(gpt.description).toContain('does NOT block ChatGPT search');

    const claudeSearch = bySuffix(f, 'claude-searchbot')!;
    expect(claudeSearch.evidence!.content).toContain('outcome=allowed-wildcard');
    expect(claudeSearch.evidence!.content).toContain('matchedGroup=wildcard');

    const claudeUser = bySuffix(f, 'claude-user')!;
    expect(claudeUser.evidence!.content).toContain('outcome=allowed-implicit');
    expect(claudeUser.evidence!.content).toContain('matchedGroup=none');

    const pplxUser = bySuffix(f, 'perplexity-user')!;
    expect(pplxUser.title).toContain('generally ignores robots.txt');
    expect(pplxUser.description).toContain('NOT effective access control');

    const googleExt = bySuffix(f, 'google-extended')!;
    expect(googleExt.description).toContain('standalone robots.txt usage-control token');
    expect(googleExt.description).toContain('AI Overviews');
    expect(googleExt.evidence!.content).toContain('[truncated]');
  });

  it('emits bounded unavailable finding for unavailable, failClosed, and rateLimited without inventing outcomes', () => {
    for (const status of ['unavailable', 'failClosed', 'rateLimited'] as const) {
      const c = crawl([page()], {
        robots: { status, allowed: status !== 'failClosed', sitemaps: [] },
        finishedAt: FIXED_DATE,
      });
      const f = aiCrawlerAccessibilityRule(makeRuleCtx(c));
      expect(f).toHaveLength(1);
      expect(f[0]!.id).toBe('geo-ai-crawler-accessibility:https://example.com/robots.txt:unavailable');
      expect(f[0]!.measurementState.kind).toBe('unavailable');
      expect(f[0]!.evidence).toBeNull();
      expect(f[0]!.description).toContain('No allowed or disallowed outcomes are inferred');
    }
  });

  it('emits notMeasured when robots.txt was not fetched or tokenPolicies were not collected', () => {
    const notFetched = crawl([page()], {
      robots: { status: 'notFetched', allowed: true, sitemaps: [] },
      finishedAt: FIXED_DATE,
    });
    const nf = aiCrawlerAccessibilityRule(makeRuleCtx(notFetched));
    expect(nf).toHaveLength(1);
    expect(nf[0]!.measurementState.kind).toBe('notMeasured');
    expect(nf[0]!.evidence).toBeNull();

    const missingPolicies = crawl([page()], {
      robots: { status: 'parsed', allowed: true, sitemaps: [] },
      finishedAt: FIXED_DATE,
    });
    const mp = aiCrawlerAccessibilityRule(makeRuleCtx(missingPolicies));
    expect(mp).toHaveLength(1);
    expect(mp[0]!.id).toBe('geo-ai-crawler-accessibility:https://example.com/robots.txt:not-collected');
    expect(mp[0]!.measurementState.kind).toBe('notMeasured');
    expect(mp[0]!.evidence).toBeNull();
  });

  it('merges GEO tokens safely with caller options and AbortSignal in exactly one crawl', async () => {
    const controller = new AbortController();
    const tokenPolicies = AI_CRAWLER_TOKENS.map((t) => policy(t));
    const fake = new RecordingCrawler(
      crawl([page({ documentSignals: signals({ title: null }) })], {
        robots: { status: 'parsed', allowed: true, sitemaps: [], tokenPolicies },
        finishedAt: FIXED_DATE,
      })
    );

    const mod = new TechnicalSeoAuditModule(fake, {
      crawlOptions: { maxPages: 5, robotsAuditTokens: ['CustomBot', 'GPTBot'] },
    });
    const result = await mod.execute(target, makeContext(controller.signal));

    expect(fake.calls).toBe(1);
    expect(fake.lastOptions?.maxPages).toBe(5);
    expect(fake.lastOptions?.signal).toBe(controller.signal);
    expect(fake.lastOptions?.robotsAuditTokens).toEqual([...AI_CRAWLER_TOKENS, 'CustomBot']);

    expect(byRule(result.findings, 'missing-title')).toHaveLength(1);
    expect(byRule(result.findings, 'geo-robots-accessibility').length).toBeGreaterThan(0);
    expect(byRule(result.findings, 'geo-ai-crawler-accessibility')).toHaveLength(9);
    const ids = result.findings.map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
