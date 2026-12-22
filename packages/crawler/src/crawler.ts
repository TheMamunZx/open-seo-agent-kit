/**
 * Open SEO Crawler — breadth-first website crawler.
 *
 * Deterministic BFS over a frozen effective origin. The seed redirect chain
 * establishes the effective origin; redirects from discovered pages never
 * expand scope. All fetches go through SafeHttpClient. Robots.txt and
 * sitemaps are honored. Cancellation is cooperative via AbortSignal.
 */

import { SafeHttpClient, type HttpResponse } from './http.js';
import { normalizeUrl, validateUrl } from './url.js';
import { extractLinks } from './html.js';
import { extractDocumentSignals, type DocumentSignals } from './document-signals.js';
import type { SecurityHeaders } from './security-headers.js';
import type { TlsInfo } from './tls-info.js';
import { extractContentSignals, type ContentSignals } from './content-signals.js';
import { extractEditorialSignals, type EditorialSignals } from './editorial-signals.js';
import { extractStructuredData, type StructuredDataResult } from './structured-data.js';
import {
  evaluateRobotsToken,
  fetchRobotsResult,
  type RobotsFetchResult,
  type RobotsPolicy,
} from './robots.js';
import { fetchSitemaps } from './sitemap.js';
import { OriginScheduler } from './scheduler.js';
import { RequestCancelledError } from './errors.js';
import { MAX_LINKS_PER_PAGE, type PageLink, type SitemapDuplicate } from './crawl-types.js';
import {
  CRAWL_DEFAULTS,
  CRAWL_HARD_LIMITS,
  type CrawlCompletion,
  type CrawlOptions,
  type CrawlPageResult,
  type CrawlPageStatus,
  type CrawlResult,
  type DiscoverySource,
  type RobotsInfo,
  type SitemapInfo,
} from './crawl-types.js';

interface FrontierItem {
  readonly url: string;
  readonly depth: number;
  readonly parent: string | null;
  readonly source: DiscoverySource;
  readonly seq: number;
}

const HTML_TYPES = new Set(['text/html', 'application/xhtml+xml']);

function clamp(value: number | undefined, def: number, max: number): number {
  if (value === undefined) return def;
  if (!Number.isFinite(value) || value < 0) return def;
  return Math.min(value, max);
}

function contentBaseType(contentType: string | string[] | undefined): string | null {
  if (typeof contentType !== 'string') return null;
  return contentType.split(';')[0]!.trim().toLowerCase();
}

function flattenHeaders(headers: HttpResponse['headers']): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) continue;
    out[key.toLowerCase()] = Array.isArray(value) ? value.join(', ') : String(value);
  }
  return out;
}

function parseRetryAfter(header: string | string[] | undefined): number | undefined {
  if (typeof header !== 'string') return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(header);
  if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  return undefined;
}

async function runBounded<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = Array.from(
    { length: Math.max(1, Math.min(concurrency, items.length)) },
    async () => {
      while (true) {
        const index = next++;
        if (index >= items.length) return;
        results[index] = await fn(items[index]!, index);
      }
    }
  );
  await Promise.all(workers);
  return results;
}

/** Website crawler. */
export class WebsiteCrawler {
  /** Crawl a target website breadth-first. */
  async crawl(target: string, options: CrawlOptions = {}): Promise<CrawlResult> {
    const startedAt = new Date();
    const signal = options.signal;

    const maxPages = clamp(options.maxPages, CRAWL_DEFAULTS.maxPages, CRAWL_HARD_LIMITS.maxPages);
    const maxDepth = clamp(options.maxDepth, CRAWL_DEFAULTS.maxDepth, CRAWL_HARD_LIMITS.maxDepth);
    const maxConcurrency = clamp(
      options.maxConcurrency,
      CRAWL_DEFAULTS.maxConcurrency,
      CRAWL_HARD_LIMITS.maxConcurrency
    );
    const minInterval = clamp(
      options.minRequestIntervalMs,
      CRAWL_DEFAULTS.minRequestIntervalMs,
      Number.MAX_SAFE_INTEGER
    );
    const maxDuration = clamp(
      options.maxAuditDurationMs,
      CRAWL_DEFAULTS.maxAuditDurationMs,
      CRAWL_HARD_LIMITS.maxAuditDurationMs
    );
    const deadline = startedAt.getTime() + maxDuration;
    const followSitemaps = options.followSitemaps ?? true;

    const client = new SafeHttpClient({
      ...(options.clientOptions ?? {}),
      ...(options.userAgent !== undefined ? { userAgent: options.userAgent } : {}),
    });

    validateUrl(target, options.clientOptions?.urlPolicy ?? {});
    const start = normalizeUrl(target)!;
    const startOrigin = start.origin;
    const seedRequestedUrl = target;

    const scheduler = new OriginScheduler({
      maxConcurrency,
      minIntervalMs: minInterval,
      ...(signal !== undefined ? { signal } : {}),
    });

    const visited = new Set<string>([start.href]);
    const internalUrls = new Set<string>([start.href]);
    const externalLinks = new Set<string>();
    const pageEntries: Array<{ seq: number; page: CrawlPageResult }> = [];
    let requestsMade = 0;
    let fetched = 0;
    let failed = 0;
    let skipped = 0;
    let blocked = 0;

    const timeLeft = (): number => deadline - Date.now();
    const isDone = (): boolean => signal?.aborted === true || timeLeft() <= 0;

    const sleep = (ms: number): Promise<void> =>
      new Promise((resolve) => {
        if (ms <= 0) return resolve();
        const timer = setTimeout(resolve, ms);
        if (typeof timer.unref === 'function') timer.unref();
        signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
      });

    const fetchWithRetry = async (url: string): Promise<HttpResponse | { error: string }> => {
      const maxRetries = 2;
      let attempt = 0;
      let backoff = Math.max(minInterval, 1000);
      while (true) {
        if (isDone()) return { error: 'cancelled' };
        try {
          const res = await scheduler.schedule(() => client.get(url, signal ? { signal } : {}));
          requestsMade += 1;
          if ((res.status === 429 || res.status === 503) && attempt < maxRetries) {
            const retryAfter = parseRetryAfter(res.headers['retry-after']) ?? backoff;
            const wait = Math.min(retryAfter, Math.max(0, timeLeft()));
            scheduler.setMinInterval(Math.max(minInterval, wait));
            backoff *= 2;
            await sleep(wait);
            attempt += 1;
            continue;
          }
          return res;
        } catch (error) {
          if (signal?.aborted || error instanceof RequestCancelledError) return { error: 'cancelled' };
          const err = error instanceof Error ? error : new Error(String(error));
          // Preserve the typed error code (e.g. TLS authorization failures)
          // without exposing secrets.
          const code = (err as NodeJS.ErrnoException).code;
          return { error: code ? `${err.message} (${code})` : err.message };
        }
      }
    };

    /* ---------------- seed resolution ---------------- */
    // robots for the initial origin (politeness before fetching the seed).
    const robotsStartResult = await fetchRobotsResult(client, startOrigin, signal);
    const robotsStart = robotsStartResult.policy;
    const startUrlObj = new URL(start.href);
    const startPath = `${startUrlObj.pathname}${startUrlObj.search}`;

    let seedFinalUrl = start.href;
    let seedFinalPath: string | null = startPath;
    let effectiveOrigin = startOrigin;
    let seq = 0;

    // Fetch the seed once; its redirect chain establishes the effective origin.
    let seedLinks: string[] = [];
    const seedItem: FrontierItem = { url: start.href, depth: 0, parent: null, source: 'start', seq: seq++ };
    fetched += 1;
    const seedRes = await fetchWithRetry(start.href);

    if ('error' in seedRes) {
      if (seedRes.error !== 'cancelled') failed += 1;
      pageEntries.push({
        seq: seedItem.seq,
        page: pageResult(seedItem, null, null, null, {}, seedRes.error === 'cancelled' ? 'cancelled' : 'failed', seedRes.error),
      });
    } else {
      const finalNorm = normalizeUrl(seedRes.finalUrl);
      if (finalNorm) {
        const finalUrlObj = new URL(finalNorm.href);
        seedFinalUrl = finalNorm.href;
        seedFinalPath = `${finalUrlObj.pathname}${finalUrlObj.search}`;
        effectiveOrigin = finalNorm.origin;
        visited.add(finalNorm.href);
        internalUrls.add(finalNorm.href);
      } else {
        seedFinalPath = null;
      }
      const contentType = contentBaseType(seedRes.headers['content-type']);
      const headers = flattenHeaders(seedRes.headers);
      const isHtml = contentType !== null && HTML_TYPES.has(contentType);
      const htmlText = isHtml ? seedRes.body.toString('utf8') : null;
      const docSignals = htmlText !== null ? extractDocumentSignals(htmlText, seedFinalUrl, new Date()) : undefined;
      const contentSignals = htmlText !== null ? extractContentSignals(htmlText, new Date()) : undefined;
      const editorialSignals = htmlText !== null ? extractEditorialSignals(htmlText, seedFinalUrl, new Date()) : undefined;
      const structuredData = htmlText !== null ? extractStructuredData(htmlText, seedFinalUrl, new Date()) : undefined;
      const extracted = htmlText !== null ? extractLinks(htmlText, seedFinalUrl) : null;

      const seedPageLinks: PageLink[] = [];
      let seedLinksComplete = true;
      if (extracted) {
        for (const link of extracted.links) {
          const norm = normalizeUrl(link.url);
          if (!norm) continue;
          const internal = norm.origin === effectiveOrigin;
          if (seedPageLinks.length < MAX_LINKS_PER_PAGE) {
            seedPageLinks.push({
              targetUrl: norm.href,
              href: link.raw,
              element: link.element,
              rel: link.rel,
              internal,
              anchorText: link.anchorText,
              ...(link.ariaLabel !== undefined ? { ariaLabel: link.ariaLabel } : {}),
              ...(link.imageAlt !== undefined ? { imageAlt: link.imageAlt } : {}),
            });
          } else {
            seedLinksComplete = false;
          }
          if (internal) {
            internalUrls.add(norm.href);
            if (maxDepth >= 1) seedLinks.push(norm.href);
          } else {
            externalLinks.add(norm.href);
          }
        }
      }

      pageEntries.push({
        seq: seedItem.seq,
        page: pageResult(seedItem, seedRes.status, seedFinalUrl, contentType, headers, 'fetched', undefined, {
          redirectChain: redirectChain(seedItem, seedRes.redirectHistory, seedFinalUrl),
          ...(docSignals ? { documentSignals: docSignals } : {}),
          links: seedPageLinks,
          linksComplete: seedLinksComplete,
          ...(seedRes.securityHeaders ? { securityHeaders: seedRes.securityHeaders } : {}),
          ...(seedRes.tls ? { tls: seedRes.tls } : {}),
          ...(contentSignals ? { contentSignals } : {}),
          ...(editorialSignals ? { editorialSignals } : {}),
          ...(structuredData ? { structuredData } : {}),
        }),
      });
    }

    // If the seed redirected to another authority, robots applies there too.
    const robotsResult: RobotsFetchResult =
      effectiveOrigin === startOrigin
        ? robotsStartResult
        : await fetchRobotsResult(client, effectiveOrigin, signal);
    const robots: RobotsPolicy = robotsResult.policy;
    if (robots.status === 'rateLimited') {
      const wait = Math.min(robots.retryAfterMs ?? 1000, Math.max(0, timeLeft()));
      await sleep(wait);
    }
    if (robots.crawlDelay !== undefined) {
      scheduler.setMinInterval(Math.max(minInterval, robots.crawlDelay * 1000));
    }
    // Evaluate only caller-supplied tokens in memory against the matching authority's policy.
    // Never apply one authority's robots.txt policy to a different cross-origin destination.
    const auditTokens = [
      ...new Set(
        (options.robotsAuditTokens ?? [])
          .map((t) => t.trim())
          .filter((t) => t !== '')
      ),
    ];
    const evaluationPath = effectiveOrigin === startOrigin ? startPath : seedFinalPath;
    const tokenPolicies =
      auditTokens.length > 0 && robotsResult.parsed !== undefined && evaluationPath !== null
        ? auditTokens.map((token) =>
            evaluateRobotsToken(robotsResult.parsed!, token, evaluationPath)
          )
        : undefined;
    const robotsInfo: RobotsInfo = {
      status: robots.status,
      allowed: robots.status !== 'failClosed',
      ...(robots.crawlDelay !== undefined ? { crawlDelayMs: Math.round(robots.crawlDelay * 1000) } : {}),
      sitemaps: robots.sitemaps,
      ...(tokenPolicies !== undefined ? { tokenPolicies } : {}),
    };
    void robotsStart;

    /* ---------------- sitemaps ---------------- */
    let sitemapInfo: SitemapInfo = { discoveredUrls: [], urlsFound: 0, truncated: false, errors: [] };
    const sitemapSeeds: string[] = [];

    if (followSitemaps && robots.status !== 'failClosed' && !isDone()) {
      const candidates = new Set<string>();
      for (const sm of robots.sitemaps) candidates.add(sm);
      candidates.add(new URL('/sitemap.xml', effectiveOrigin).href);

      const discovered = new Set<string>();
      const duplicates: SitemapDuplicate[] = [];
      let trunc = false;
      const errors: string[] = [];
      for (const candidate of candidates) {
        if (isDone()) break;
        try {
          const result = await fetchSitemaps(client, candidate, effectiveOrigin, {
            ...(signal !== undefined ? { signal } : {}),
          });
          for (const u of result.urls) discovered.add(u.url);
          for (const d of result.duplicates) {
            if (duplicates.length < 1000) duplicates.push(d);
          }
          if (result.truncated) trunc = true;
          for (const s of result.sitemaps) if (s.error) errors.push(`${s.url}: ${s.error}`);
        } catch (error) {
          if (signal?.aborted) break;
          errors.push(`${candidate}: ${(error as Error).message}`);
        }
      }
      const discoveredList = [...discovered];
      sitemapInfo = {
        discoveredUrls: discoveredList,
        urlsFound: discoveredList.length,
        truncated: trunc,
        errors,
        duplicates,
      };
      for (const u of discoveredList) sitemapSeeds.push(u);
    }

    /* ---------------- BFS ---------------- */
    let frontier: FrontierItem[] = [];
    for (const url of seedLinks) {
      if (!visited.has(url) && 1 <= maxDepth) {
        visited.add(url);
        frontier.push({ url, depth: 1, parent: seedFinalUrl, source: 'link', seq: seq++ });
      }
    }
    for (const smUrl of sitemapSeeds) {
      const norm = normalizeUrl(smUrl);
      if (norm && norm.origin === effectiveOrigin && !visited.has(norm.href) && maxDepth >= 1) {
        visited.add(norm.href);
        internalUrls.add(norm.href);
        frontier.push({ url: norm.href, depth: 1, parent: null, source: 'sitemap', seq: seq++ });
      }
    }

    let completion: CrawlCompletion = 'completed';

    while (frontier.length > 0) {
      if (signal?.aborted) { completion = 'cancelled'; break; }
      if (timeLeft() <= 0) { completion = 'timeout'; break; }
      if (fetched >= maxPages) { completion = 'maxPages'; break; }

      const nextFrontier: FrontierItem[] = [];

      const levelResults = await runBounded(frontier, maxConcurrency, async (item): Promise<FrontierItem[]> => {
        if (isDone()) return [];
        if (fetched >= maxPages) { completion = 'maxPages'; return []; }

        const path = (() => {
          try { const u = new URL(item.url); return u.pathname + u.search; } catch { return '/'; }
        })();

        if (!robots.isAllowed(path)) {
          blocked += 1;
          pageEntries.push({ seq: item.seq, page: pageResult(item, null, null, null, {}, 'blocked', 'disallowed by robots.txt') });
          return [];
        }

        fetched += 1;
        const res = await fetchWithRetry(item.url);

        if ('error' in res) {
          if (res.error === 'cancelled') {
            pageEntries.push({ seq: item.seq, page: pageResult(item, null, null, null, {}, 'cancelled') });
            return [];
          }
          failed += 1;
          pageEntries.push({ seq: item.seq, page: pageResult(item, null, item.url, null, {}, 'failed', res.error) });
          return [];
        }

        const contentType = contentBaseType(res.headers['content-type']);
        const finalNorm = normalizeUrl(res.finalUrl);
        const finalUrl = finalNorm?.href ?? res.finalUrl;
        const headers = flattenHeaders(res.headers);

        // Cross-origin redirect from a discovered page: out of scope.
        // Never expand the frontier through it.
        if (finalNorm && finalNorm.origin !== effectiveOrigin) {
          externalLinks.add(finalNorm.href);
          pageEntries.push({
            seq: item.seq,
            page: pageResult(item, res.status, finalUrl, contentType, headers, 'skipped', 'redirected out of scope'),
          });
          return [];
        }
        if (finalNorm) visited.add(finalNorm.href); // prevent redirect loops

        if (res.status < 200 || res.status >= 300) {
          failed += 1;
          pageEntries.push({ seq: item.seq, page: pageResult(item, res.status, finalUrl, contentType, headers, 'failed', `HTTP ${res.status}`) });
          return [];
        }

        if (contentType === null || !HTML_TYPES.has(contentType)) {
          skipped += 1;
          pageEntries.push({ seq: item.seq, page: pageResult(item, res.status, finalUrl, contentType, headers, 'skipped', 'unsupported content type') });
          return [];
        }

        const isHtml = contentType !== null && HTML_TYPES.has(contentType);
        const htmlText = isHtml ? res.body.toString('utf8') : null;
        const docSignals = htmlText !== null ? extractDocumentSignals(htmlText, finalUrl, new Date()) : undefined;
        const contentSignals = htmlText !== null ? extractContentSignals(htmlText, new Date()) : undefined;
        const editorialSignals = htmlText !== null ? extractEditorialSignals(htmlText, finalUrl, new Date()) : undefined;
        const structuredData = htmlText !== null ? extractStructuredData(htmlText, finalUrl, new Date()) : undefined;
        const extracted = htmlText !== null ? extractLinks(htmlText, finalUrl) : null;

        const pageLinks: PageLink[] = [];
        let linksComplete = true;
        const discovered: FrontierItem[] = [];

        if (extracted) {
          for (const link of extracted.links) {
            const norm = normalizeUrl(link.url);
            if (!norm) continue;
            const internal = norm.origin === effectiveOrigin;
            if (pageLinks.length < MAX_LINKS_PER_PAGE) {
              pageLinks.push({
                targetUrl: norm.href,
                href: link.raw,
                element: link.element,
                rel: link.rel,
                internal,
                anchorText: link.anchorText,
                ...(link.ariaLabel !== undefined ? { ariaLabel: link.ariaLabel } : {}),
                ...(link.imageAlt !== undefined ? { imageAlt: link.imageAlt } : {}),
              });
            } else {
              linksComplete = false;
            }
            if (internal) {
              internalUrls.add(norm.href);
              if (norm.href !== finalUrl && item.depth + 1 <= maxDepth && !visited.has(norm.href)) {
                visited.add(norm.href);
                discovered.push({ url: norm.href, depth: item.depth + 1, parent: finalUrl, source: 'link', seq: seq++ });
              }
            } else {
              externalLinks.add(norm.href);
            }
          }
        }

        pageEntries.push({
          seq: item.seq,
          page: pageResult(item, res.status, finalUrl, contentType, headers, 'fetched', undefined, {
            redirectChain: redirectChain(item, res.redirectHistory, finalUrl),
            ...(docSignals ? { documentSignals: docSignals } : {}),
            links: pageLinks,
            linksComplete,
            ...(res.securityHeaders ? { securityHeaders: res.securityHeaders } : {}),
            ...(res.tls ? { tls: res.tls } : {}),
            ...(contentSignals ? { contentSignals } : {}),
            ...(editorialSignals ? { editorialSignals } : {}),
            ...(structuredData ? { structuredData } : {}),
          }),
        });

        return discovered;
      });

      for (const discovered of levelResults) {
        for (const d of discovered) {
          if (fetched + nextFrontier.length >= maxPages) { completion = 'maxPages'; break; }
          nextFrontier.push(d);
        }
      }

      frontier = nextFrontier;
    }

    await scheduler.drain().catch(() => {});

    const finishedAt = new Date();
    const pages: CrawlPageResult[] = pageEntries
      .slice()
      .sort((a, b) => a.seq - b.seq)
      .map((e) => e.page);

    return {
      startUrl: target,
      seedRequestedUrl,
      seedFinalUrl,
      effectiveOrigin,
      pages,
      pagesVisited: fetched,
      pagesSkipped: skipped + blocked,
      pagesFailed: failed,
      internalUrls: [...internalUrls].sort(),
      externalLinks: [...externalLinks].sort(),
      sitemap: sitemapInfo,
      robots: robotsInfo,
      stats: {
        requestsMade,
        pagesFetched: fetched,
        pagesSucceeded: fetched - failed,
        pagesFailed: failed,
        pagesSkipped: skipped,
        pagesBlocked: blocked,
        externalLinks: externalLinks.size,
        durationMs: finishedAt.getTime() - startedAt.getTime(),
      },
      status: signal?.aborted ? 'cancelled' : completion,
      startedAt,
      finishedAt,
      durationMs: finishedAt.getTime() - startedAt.getTime(),
    };
  }
}

function pageResult(
  item: FrontierItem,
  httpStatus: number | null,
  finalUrl: string | null,
  contentType: string | null,
  headers: Record<string, string>,
  crawlStatus: CrawlPageStatus,
  error?: string,
  extra?: {
    redirectChain?: readonly string[];
    documentSignals?: DocumentSignals;
    links?: readonly PageLink[];
    linksComplete?: boolean;
    securityHeaders?: SecurityHeaders;
    tls?: TlsInfo;
    contentSignals?: ContentSignals;
    editorialSignals?: EditorialSignals;
    structuredData?: StructuredDataResult;
  }
): CrawlPageResult {
  return {
    requestedUrl: item.url,
    finalUrl: finalUrl ?? item.url,
    httpStatus,
    contentType,
    depth: item.depth,
    parentUrl: item.parent,
    discoverySource: item.source,
    headers,
    crawlStatus,
    ...(error !== undefined ? { error } : {}),
    ...(extra?.redirectChain && extra.redirectChain.length > 0
      ? { redirectChain: extra.redirectChain }
      : {}),
    ...(extra?.documentSignals ? { documentSignals: extra.documentSignals } : {}),
    ...(extra?.links ? { links: extra.links } : {}),
    ...(extra?.linksComplete !== undefined ? { linksComplete: extra.linksComplete } : {}),
    ...(extra?.securityHeaders ? { securityHeaders: extra.securityHeaders } : {}),
    ...(extra?.tls ? { tls: extra.tls } : {}),
    ...(extra?.contentSignals ? { contentSignals: extra.contentSignals } : {}),
    ...(extra?.editorialSignals ? { editorialSignals: extra.editorialSignals } : {}),
    ...(extra?.structuredData ? { structuredData: extra.structuredData } : {}),
  };
}

/** Build the redirect chain (requested → … → final) or empty when none. */
function redirectChain(item: FrontierItem, history: readonly string[], finalUrl: string): string[] {
  if (history.length === 0 && finalUrl === item.url) return [];
  return [item.url, ...history.filter((u) => u !== item.url), finalUrl].filter(
    (u, i, arr) => i === 0 || u !== arr[i - 1]
  );
}
