/**
 * GEO audit rules (Step 6C).
 *
 * Each rule is a SiteRule that reuses the shared CrawlResult produced by
 * TechnicalSeoAuditModule. No second crawl, no extra network requests, and
 * individual findings use module: 'geo'.
 */

import type { SiteRule } from '../technical/rule-context.js';
import { robotsAccessibilityRule } from './rules/robots-accessibility.js';
import {
  aiCrawlerAccessibilityRule,
  AI_CRAWLER_TOKEN_REGISTRY,
  AI_CRAWLER_TOKENS,
} from './rules/ai-crawler-accessibility.js';
import { contentExtractabilityRule } from './rules/content-extractability.js';
import { attributionSignalsRule } from './rules/attribution-signals.js';

export const GEO_MODULE_ID = 'geo';

export { robotsAccessibilityRule } from './rules/robots-accessibility.js';
export {
  aiCrawlerAccessibilityRule,
  AI_CRAWLER_TOKEN_REGISTRY,
  AI_CRAWLER_TOKENS,
  type AiCrawlerCategory,
  type AiCrawlerKind,
  type AiCrawlerRobotsBehavior,
  type AiCrawlerTokenSpec,
} from './rules/ai-crawler-accessibility.js';
export { contentExtractabilityRule } from './rules/content-extractability.js';
export { attributionSignalsRule } from './rules/attribution-signals.js';

/** All GEO rules in deterministic order. */
export const GEO_SITE_RULES: readonly SiteRule[] = [
  robotsAccessibilityRule,
  aiCrawlerAccessibilityRule,
  contentExtractabilityRule,
  attributionSignalsRule,
];
