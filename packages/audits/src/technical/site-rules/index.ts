/**
 * Ordered site-level technical rules (run once per CrawlResult).
 */

import type { SiteRule } from '../rule-context.js';
import { sitemapConsistencyRule } from './sitemap-consistency.js';
import { internalLinkHealthRule } from './internal-links.js';
import { urlVariantRule } from './url-variants.js';

export { sitemapConsistencyRule } from './sitemap-consistency.js';
export { internalLinkHealthRule } from './internal-links.js';
export { urlVariantRule } from './url-variants.js';

export const SITE_RULES: readonly SiteRule[] = [
  sitemapConsistencyRule,
  internalLinkHealthRule,
  urlVariantRule,
];
