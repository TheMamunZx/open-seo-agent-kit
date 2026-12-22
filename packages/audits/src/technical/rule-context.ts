/**
 * Rule context and rule type for technical SEO rules.
 */

import type { AuditTarget, Finding } from '@open-seo-agent-kit/core';
import type { CrawlPageResult, CrawlResult } from '@open-seo-agent-kit/crawler';

/** Context shared by all technical rules during one audit. */
export interface RuleContext {
  readonly crawl: CrawlResult;
  readonly target: AuditTarget;
  /** Abort signal for the current audit (honored by async site rules). */
  readonly signal: AbortSignal;
  /** Pages keyed by both requested and final URL (first occurrence wins). */
  readonly pageByUrl: ReadonlyMap<string, CrawlPageResult>;
  /** Titles observed on more than one crawled page. */
  readonly duplicateTitles: ReadonlySet<string>;
  /** Meta descriptions observed on more than one crawled page. */
  readonly duplicateDescriptions: ReadonlySet<string>;
}

/** A technical rule: evaluates one page against shared context. */
export type TechnicalRule = (page: CrawlPageResult, ctx: RuleContext) => Finding[];

/** A site-level rule: evaluates the whole CrawlResult once (sync or async). */
export type SiteRule = (ctx: RuleContext) => Finding[] | Promise<Finding[]>;
