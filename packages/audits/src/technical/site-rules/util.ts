/**
 * Shared helpers for site-level technical rules.
 */

import type { CrawlPageResult } from '@open-seo-agent-kit/crawler';
import { isNoindex, parseDirectives, parseXRobotsTag } from '../finding.js';

/** A minimal synthetic page for site-level findings that reference no real page. */
export function syntheticPage(url: string): CrawlPageResult {
  return {
    requestedUrl: url,
    finalUrl: url,
    httpStatus: null,
    contentType: null,
    depth: 0,
    parentUrl: null,
    discoverySource: 'sitemap',
    headers: {},
    crawlStatus: 'skipped',
  };
}

/** Effective noindex for a page (general or Googlebot), from observed signals. */
export function pageIsNoindex(page: CrawlPageResult): boolean | null {
  const signals = page.documentSignals;
  if (!signals) return null;
  const general = parseDirectives([...signals.metaRobots, ...[...parseXRobotsTag(page.headers['x-robots-tag']).general]]);
  const googlebot = parseDirectives([...signals.metaGooglebot]);
  return isNoindex(general) || isNoindex(googlebot);
}

/** First resolved canonical target declared by a page, if any. */
export function pageCanonical(page: CrawlPageResult): string | null {
  const refs = page.documentSignals?.canonical ?? [];
  return refs.find((c) => c.resolved !== null)?.resolved ?? null;
}

/** Stable short hash for deterministic identifiers. */
export function stableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}
