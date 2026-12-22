/**
 * Open SEO Crawler — crawl result types.
 */

import type { SafeHttpClientOptions } from './http.js';
import type { DocumentSignals } from './document-signals.js';
import type { SecurityHeaders } from './security-headers.js';
import type { TlsInfo } from './tls-info.js';
import type { ContentSignals } from './content-signals.js';
import type { EditorialSignals } from './editorial-signals.js';
import type { StructuredDataResult } from './structured-data.js';

/** Per-page crawl status. */
export type CrawlPageStatus =
  | 'fetched' // successfully retrieved
  | 'blocked' // disallowed by robots.txt
  | 'skipped' // depth/type/limit
  | 'failed' // network or HTTP error
  | 'cancelled'; // aborted

/** How a URL was discovered. */
export type DiscoverySource = 'start' | 'link' | 'sitemap' | 'redirect';

/** Maximum internal/external links retained per page. */
export const MAX_LINKS_PER_PAGE = 1000;

/** A navigable link discovered on a page (bounded observation). */
export interface PageLink {
  /** Resolved, normalized target URL. */
  readonly targetUrl: string;
  /** Original href attribute. */
  readonly href: string;
  /** Element that produced the link. */
  readonly element: 'a' | 'area';
  /** rel attribute tokens (lowercase). */
  readonly rel: readonly string[];
  /** Whether the target shares the crawl's effective origin. */
  readonly internal: boolean;
  /** Bounded normalized anchor text. */
  readonly anchorText?: string;
  /** aria-label attribute, if present. */
  readonly ariaLabel?: string;
  /** alt text of the first descendant image, if any. */
  readonly imageAlt?: string;
}

/** Result for a single crawled page. */
export interface CrawlPageResult {
  readonly requestedUrl: string;
  readonly finalUrl: string;
  readonly httpStatus: number | null;
  readonly contentType: string | null;
  readonly depth: number;
  readonly parentUrl: string | null;
  readonly discoverySource: DiscoverySource;
  /** Headers relevant to later audits (lowercased keys). */
  readonly headers: Readonly<Record<string, string>>;
  readonly crawlStatus: CrawlPageStatus;
  readonly error?: string;
  /** Redirect hops followed to reach the final URL (requested → … → final). */
  readonly redirectChain?: readonly string[];
  /** Bounded HTML observations (present only for successfully fetched HTML). */
  readonly documentSignals?: DocumentSignals;
  /** Bounded navigable links discovered on this page. */
  readonly links?: readonly PageLink[];
  /** False when link extraction hit the per-page bound (links may be missing). */
  readonly linksComplete?: boolean;
  /** Bounded security header observations (final response). */
  readonly securityHeaders?: SecurityHeaders;
  /** TLS connection metadata (HTTPS final response only). */
  readonly tls?: TlsInfo;
  /** Bounded content observations (HTML only). */
  readonly contentSignals?: ContentSignals;
  /** Bounded editorial observations (authorship, publisher, dates; HTML only). */
  readonly editorialSignals?: EditorialSignals;
  /** Bounded structured data observations (JSON-LD, Microdata, RDFa; HTML only). */
  readonly structuredData?: StructuredDataResult;
}

/** Aggregate crawl statistics. */
export interface CrawlStats {
  readonly requestsMade: number;
  readonly pagesFetched: number;
  readonly pagesSucceeded: number;
  readonly pagesFailed: number;
  readonly pagesSkipped: number;
  readonly pagesBlocked: number;
  readonly externalLinks: number;
  readonly durationMs: number;
}

/** Outcome of evaluating a single robots.txt product token against a path. */
export type RobotsTokenOutcome =
  | 'allowed-explicit'
  | 'disallowed-explicit'
  | 'allowed-wildcard'
  | 'disallowed-wildcard'
  | 'allowed-implicit';

/** Winning allow/disallow rule match for a robots token evaluation. */
export interface RobotsRuleMatch {
  readonly type: 'allow' | 'disallow';
  /** Bounded pattern string for evidence (capped at MAX_ROBOTS_PATTERN_EVIDENCE). */
  readonly pattern: string;
  /** True when the original pattern exceeded the evidence length cap. */
  readonly patternTruncated?: boolean;
}

/** Bounded robots.txt evaluation result for a single caller-supplied token. */
export interface RobotsTokenPolicy {
  /** Exact evaluated product token (as supplied by caller). */
  readonly token: string;
  /** Normalized URL path (pathname + search) evaluated against the policy. */
  readonly path: string;
  readonly outcome: RobotsTokenOutcome;
  readonly allowed: boolean;
  readonly matchedGroup: 'explicit' | 'wildcard' | 'none';
  /** Lowercased matched agent token, '*', or null when implicit. */
  readonly matchedAgent: string | null;
  /** Winning allow/disallow rule, or null when no rule matched the path. */
  readonly winningRule: RobotsRuleMatch | null;
}

/** Robots policy summary included in the result. */
export interface RobotsInfo {
  readonly status: 'parsed' | 'unavailable' | 'failClosed' | 'rateLimited' | 'notFetched';
  readonly allowed: boolean;
  readonly crawlDelayMs?: number;
  readonly sitemaps: readonly string[];
  /** Bounded per-token policy evaluations (only for caller-supplied robotsAuditTokens). */
  readonly tokenPolicies?: readonly RobotsTokenPolicy[];
}

/** A duplicate sitemap entry observation. */
export interface SitemapDuplicate {
  readonly url: string;
  readonly count: number;
  /** Sitemap URL where the duplicated entry was first observed. */
  readonly sourceSitemapUrl: string;
}

/** Sitemap summary included in the result. */
export interface SitemapInfo {
  /** Unique sitemap URLs (deduplicated; safe to schedule for crawling). */
  readonly discoveredUrls: readonly string[];
  readonly urlsFound: number;
  readonly truncated: boolean;
  readonly errors: readonly string[];
  /** Bounded duplicate-entry observations (evidence for consistency checks). */
  readonly duplicates?: readonly SitemapDuplicate[];
}

/** Overall completion status. */
export type CrawlCompletion =
  | 'completed'
  | 'cancelled'
  | 'maxPages'
  | 'maxDepth'
  | 'timeout';

/** Full crawl result. */
export interface CrawlResult {
  readonly startUrl: string;
  /** The seed URL exactly as requested. */
  readonly seedRequestedUrl: string;
  /** The final seed URL after redirects. */
  readonly seedFinalUrl: string;
  /** The frozen effective crawl origin (established by the seed redirect chain). */
  readonly effectiveOrigin: string;
  readonly pages: readonly CrawlPageResult[];
  readonly pagesVisited: number;
  readonly pagesSkipped: number;
  readonly pagesFailed: number;
  readonly internalUrls: readonly string[];
  readonly externalLinks: readonly string[];
  readonly sitemap: SitemapInfo;
  readonly robots: RobotsInfo;
  readonly stats: CrawlStats;
  readonly status: CrawlCompletion;
  readonly startedAt: Date;
  readonly finishedAt: Date;
  readonly durationMs: number;
}

/** Crawl configuration. */
export interface CrawlOptions {
  readonly maxPages?: number;
  readonly maxDepth?: number;
  readonly maxConcurrency?: number;
  readonly minRequestIntervalMs?: number;
  readonly maxAuditDurationMs?: number;
  readonly signal?: AbortSignal;
  readonly userAgent?: string;
  readonly followSitemaps?: boolean;
  /** Optional caller-supplied robots.txt product tokens to evaluate in memory. */
  readonly robotsAuditTokens?: readonly string[];
  /** Options forwarded to SafeHttpClient (authorization, limits, resolver). */
  readonly clientOptions?: SafeHttpClientOptions;
}

/** Documented hard limits for CrawlOptions. */
export const CRAWL_HARD_LIMITS = {
  maxPages: 5_000,
  maxDepth: 20,
  maxConcurrency: 16,
  maxAuditDurationMs: 30 * 60 * 1000,
} as const;

/** Default CrawlOptions. */
export const CRAWL_DEFAULTS = {
  maxPages: 100,
  maxDepth: 3,
  maxConcurrency: 2,
  minRequestIntervalMs: 1_000,
  maxAuditDurationMs: 120_000,
} as const;
