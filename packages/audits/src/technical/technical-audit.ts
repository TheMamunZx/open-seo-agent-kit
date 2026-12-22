/**
 * TechnicalSeoAuditModule — runs one website crawl and applies all
 * technical SEO rules against the shared CrawlResult.
 */

import type {
  AuditContext,
  AuditModule,
  AuditModuleResult,
  AuditTarget,
  Finding,
} from '@open-seo-agent-kit/core';
import type { CrawlOptions, CrawlPageResult, CrawlResult } from '@open-seo-agent-kit/crawler';
import type { RuleContext, SiteRule, TechnicalRule } from './rule-context.js';
import { TECHNICAL_RULES } from './rules/index.js';
import { SITE_RULES } from './site-rules/index.js';
import { ONPAGE_SITE_RULES } from '../onpage/index.js';
import { STRUCTURED_DATA_SITE_RULES } from '../structured-data/index.js';
import { GEO_SITE_RULES, AI_CRAWLER_TOKENS } from '../geo/index.js';
import { AEO_SITE_RULES } from '../aeo/index.js';

/** Minimal crawler dependency (satisfied by WebsiteCrawler). */
export interface CrawlProvider {
  crawl(target: string, options?: CrawlOptions): Promise<CrawlResult>;
}

/** Options for the technical audit module. */
export interface TechnicalSeoAuditOptions {
  readonly crawlOptions?: CrawlOptions;
  /** Override rules (defaults to TECHNICAL_RULES); useful for testing isolation. */
  readonly rules?: readonly TechnicalRule[];
  /** Override site-level rules (defaults to SITE_RULES). */
  readonly siteRules?: readonly SiteRule[];
}

function duplicates(values: readonly string[]): Set<string> {
  const counts = new Map<string, number>();
  for (const v of values) {
    if (v === '') continue;
    counts.set(v, (counts.get(v) ?? 0) + 1);
  }
  const out = new Set<string>();
  for (const [v, c] of counts) if (c > 1) out.add(v);
  return out;
}

/** Technical SEO audit module implementing the core AuditModule contract. */
export class TechnicalSeoAuditModule implements AuditModule {
  readonly name = 'technical-seo';

  private readonly crawler: CrawlProvider;
  private readonly crawlOptions: CrawlOptions;
  private readonly rules: readonly TechnicalRule[];
  private readonly siteRules: readonly SiteRule[];

  constructor(crawler: CrawlProvider, options: TechnicalSeoAuditOptions = {}) {
    this.crawler = crawler;
    this.crawlOptions = options.crawlOptions ?? {};
    this.rules = options.rules ?? TECHNICAL_RULES;
    // On-page, structured-data, GEO, and AEO rules reuse the same CrawlResult (one crawl per audit).
    this.siteRules = options.siteRules ?? [
      ...SITE_RULES,
      ...ONPAGE_SITE_RULES,
      ...STRUCTURED_DATA_SITE_RULES,
      ...GEO_SITE_RULES,
      ...AEO_SITE_RULES,
    ];
  }

  async execute(target: AuditTarget, context: AuditContext): Promise<AuditModuleResult> {
    let crawl: CrawlResult;
    try {
      // Exactly one crawl per execution; merge GEO tokens without losing caller options or AbortSignal.
      const callerTokens = this.crawlOptions.robotsAuditTokens ?? [];
      const mergedRobotsAuditTokens = [...new Set([...AI_CRAWLER_TOKENS, ...callerTokens])];
      crawl = await this.crawler.crawl(target.url, {
        ...this.crawlOptions,
        robotsAuditTokens: mergedRobotsAuditTokens,
        signal: context.signal,
      });
    } catch (error) {
      const cancelled = context.signal.aborted;
      return {
        module: this.name,
        findings: [],
        status: cancelled ? 'cancelled' : 'failed',
        error: error instanceof Error ? error : new Error(String(error)),
      };
    }

    const pageByUrl = new Map<string, CrawlPageResult>();
    for (const page of crawl.pages) {
      if (!pageByUrl.has(page.requestedUrl)) pageByUrl.set(page.requestedUrl, page);
      if (!pageByUrl.has(page.finalUrl)) pageByUrl.set(page.finalUrl, page);
    }

    const duplicateTitles = duplicates(
      crawl.pages.map((p) => p.documentSignals?.title ?? '').filter((t) => t !== '')
    );
    const duplicateDescriptions = duplicates(
      crawl.pages.map((p) => p.documentSignals?.metaDescription ?? '').filter((d) => d !== '')
    );

    const ctx: RuleContext = {
      crawl,
      target,
      signal: context.signal,
      pageByUrl,
      duplicateTitles,
      duplicateDescriptions,
    };

    const findings: Finding[] = [];
    const seen = new Set<string>();

    // Deterministic: pages in crawl order, rules in declared order.
    for (const page of crawl.pages) {
      for (const rule of this.rules) {
        try {
          for (const finding of rule(page, ctx)) {
            if (!seen.has(finding.id)) {
              seen.add(finding.id);
              findings.push(finding);
            }
          }
        } catch {
          // Isolate individual rule errors; continue with other rules/pages.
        }
      }
    }

    // Site-level rules run once against the same CrawlResult.
    for (const siteRule of this.siteRules) {
      try {
        for (const finding of await siteRule(ctx)) {
          if (!seen.has(finding.id)) {
            seen.add(finding.id);
            findings.push(finding);
          }
        }
      } catch {
        // Isolate site-rule errors.
      }
    }

    const status = crawl.status === 'cancelled' || context.signal.aborted ? 'cancelled' : 'completed';
    return { module: this.name, findings, status };
  }
}
