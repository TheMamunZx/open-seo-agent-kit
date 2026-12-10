/**
 * Open SEO Crawler — secure XML sitemap parsing.
 *
 * Reference: https://www.sitemaps.org/protocol.html
 *
 * Uses saxes for streaming XML. DTDs and entity declarations are rejected;
 * external entities are never resolved. Depth, element, URL, and string
 * lengths are bounded. Same-origin by default.
 */

import { SaxesParser } from 'saxes';
import { gunzipSync } from 'node:zlib';
import { SafeHttpClient } from './http.js';
import { RequestCancelledError } from './errors.js';
import { normalizeUrl } from './url.js';

/** Sitemap parsing limits (safety policy; stricter than the protocol where noted). */
export interface SitemapLimits {
  readonly maxUrls?: number;
  readonly maxIndexEntries?: number;
  readonly maxElements?: number;
  readonly maxDepth?: number;
  readonly maxUrlLength?: number;
  /** Max decompressed .gz sitemap size in bytes. */
  readonly maxDecompressedBytes?: number;
  /** Max sitemap index recursion depth. */
  readonly maxIndexDepth?: number;
}

/** Default sitemap limits. */
export const SITEMAP_DEFAULTS: Required<SitemapLimits> = {
  maxUrls: 50_000, // Sitemaps protocol maximum per file
  maxIndexEntries: 1_000,
  maxElements: 500_000,
  maxDepth: 100,
  maxUrlLength: 2_048,
  maxDecompressedBytes: 50 * 1024 * 1024, // protocol max 50 MB uncompressed
  maxIndexDepth: 4,
};

/** Maximum duplicate-entry observations recorded (bounded). */
export const MAX_DUPLICATE_OBSERVATIONS = 1000;

/** Hard maximums; requested limits are clamped to these. */
export const SITEMAP_HARD_LIMITS: Required<SitemapLimits> = {
  maxUrls: 50_000,
  maxIndexEntries: 50_000,
  maxElements: 2_000_000,
  maxDepth: 256,
  maxUrlLength: 8_192,
  maxDecompressedBytes: 50 * 1024 * 1024,
  maxIndexDepth: 10,
};

/** Clamp requested limits into [1, hardMax]; unset values use defaults. */
function resolveSitemapLimits(limits: SitemapLimits = {}): Required<SitemapLimits> {
  const out = { ...SITEMAP_DEFAULTS };
  for (const key of Object.keys(SITEMAP_DEFAULTS) as Array<keyof SitemapLimits>) {
    const requested = limits[key];
    if (requested === undefined || !Number.isFinite(requested)) continue;
    const hard = SITEMAP_HARD_LIMITS[key];
    out[key] = Math.max(1, Math.min(requested, hard));
  }
  return out;
}

/** A parsed sitemap. */
export interface ParsedSitemap {
  readonly kind: 'urlset' | 'index';
  readonly urls: ReadonlyArray<{ url: string; lastmod?: string }>;
  readonly sitemaps: ReadonlyArray<{ url: string; lastmod?: string }>;
  /** True if Open SEO's own limits stopped full processing. */
  readonly truncated: boolean;
  readonly truncationReason?: string;
}

/** Error raised for malformed or forbidden XML. */
export class SitemapParseError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'SitemapParseError';
  }
}

function localName(name: string): string {
  const idx = name.indexOf(':');
  return (idx >= 0 ? name.slice(idx + 1) : name).toLowerCase();
}

/** Parse sitemap XML securely. */
export function parseSitemapXml(xml: string, limits: SitemapLimits = {}): ParsedSitemap {
  const l = resolveSitemapLimits(limits);

  const urls: Array<{ url: string; lastmod?: string }> = [];
  const sitemaps: Array<{ url: string; lastmod?: string }> = [];

  let kind: 'urlset' | 'index' | null = null;
  let depth = 0;
  let elements = 0;
  let truncated = false;
  let truncationReason: string | undefined;

  // Capture state
  let inEntry: 'url' | 'sitemap' | null = null;
  let capturing: 'loc' | 'lastmod' | null = null;
  let text = '';
  let pendingLoc: string | null = null;
  let pendingLastmod: string | undefined;

  const parser = new SaxesParser();

  parser.on('opentag', (tag) => {
    const name = localName(tag.name);
    depth += 1;
    elements += 1;

    if (depth > l.maxDepth) {
      throw new SitemapParseError(`XML depth exceeded limit (${l.maxDepth}).`);
    }
    if (elements > l.maxElements) {
      throw new SitemapParseError(`XML element count exceeded limit (${l.maxElements}).`);
    }

    if (name === 'urlset' && kind === null) kind = 'urlset';
    else if (name === 'sitemapindex' && kind === null) kind = 'index';
    else if (name === 'url' && kind === 'urlset') {
      inEntry = 'url';
      pendingLoc = null;
      pendingLastmod = undefined;
    } else if (name === 'sitemap' && kind === 'index') {
      inEntry = 'sitemap';
      pendingLoc = null;
      pendingLastmod = undefined;
    } else if (inEntry !== null && (name === 'loc' || name === 'lastmod')) {
      capturing = name;
      text = '';
    }
  });

  parser.on('text', (t) => {
    if (capturing !== null) text += t;
  });

  parser.on('cdata', (t) => {
    if (capturing !== null) text += t;
  });

  parser.on('closetag', (tag) => {
    const name = localName(tag.name);
    depth -= 1;

    if (capturing === name) {
      const value = text.trim();
      if (name === 'loc') pendingLoc = value;
      else pendingLastmod = value || undefined;
      capturing = null;
      text = '';
    }

    if (inEntry === 'url' && name === 'url') {
      if (pendingLoc !== null) {
        if (pendingLoc.length > l.maxUrlLength) {
          throw new SitemapParseError(`URL exceeds max length (${l.maxUrlLength}).`);
        }
        // Reject relative / malformed / non-http(s) / credentialed URLs.
        const normalized = normalizeUrl(pendingLoc);
        if (normalized !== null) {
          if (urls.length >= l.maxUrls) {
            truncated = true;
            truncationReason = `URL count exceeded limit (${l.maxUrls}).`;
          } else {
            urls.push({
              url: normalized.href,
              ...(pendingLastmod !== undefined ? { lastmod: pendingLastmod } : {}),
            });
          }
        }
      }
      inEntry = null;
      pendingLoc = null;
    }

    if (inEntry === 'sitemap' && name === 'sitemap') {
      if (pendingLoc !== null) {
        if (pendingLoc.length > l.maxUrlLength) {
          throw new SitemapParseError(`Sitemap URL exceeds max length (${l.maxUrlLength}).`);
        }
        const normalized = normalizeUrl(pendingLoc);
        if (normalized !== null) {
          if (sitemaps.length >= l.maxIndexEntries) {
            truncated = true;
            truncationReason = `Sitemap index entries exceeded limit (${l.maxIndexEntries}).`;
          } else {
            sitemaps.push({
              url: normalized.href,
              ...(pendingLastmod !== undefined ? { lastmod: pendingLastmod } : {}),
            });
          }
        }
      }
      inEntry = null;
      pendingLoc = null;
    }
  });

  // Reject DTD / DOCTYPE declarations entirely.
  parser.on('doctype', () => {
    throw new SitemapParseError('DOCTYPE / DTD declarations are not allowed in sitemaps.');
  });

  parser.on('error', (error) => {
    throw new SitemapParseError(`Invalid sitemap XML: ${error.message}`, { cause: error });
  });

  try {
    parser.write(xml).close();
  } catch (error) {
    if (error instanceof SitemapParseError) throw error;
    throw new SitemapParseError('Invalid sitemap XML.', { cause: error });
  }

  if (kind === null) {
    throw new SitemapParseError('Not a sitemap: missing <urlset> or <sitemapindex>.');
  }

  return {
    kind,
    urls,
    sitemaps,
    truncated,
    ...(truncationReason !== undefined ? { truncationReason } : {}),
  };
}

/** Result of fetching one sitemap. */
export interface SitemapFetchResult {
  readonly url: string;
  readonly parsed: ParsedSitemap | null;
  readonly error?: string;
  readonly httpStatus?: number;
}

/** Options for sitemap discovery/fetching. */
export interface FetchSitemapsOptions extends SitemapLimits {
  /** Explicitly permitted cross-origin sitemap URLs. */
  readonly allowedCrossOrigin?: ReadonlySet<string>;
  readonly signal?: AbortSignal;
}

function isGzip(body: Buffer): boolean {
  return body.length >= 2 && body[0] === 0x1f && body[1] === 0x8b;
}

/**
 * Fetch and parse a sitemap (or index), recursing through child sitemaps.
 * Same-origin by default; cycle-protected.
 */
export async function fetchSitemaps(
  client: SafeHttpClient,
  startSitemapUrl: string,
  startOrigin: string,
  options: FetchSitemapsOptions = {}
): Promise<{
  sitemaps: SitemapFetchResult[];
  urls: Array<{ url: string; lastmod?: string }>;
  duplicates: Array<{ url: string; count: number; sourceSitemapUrl: string }>;
  truncated: boolean;
}> {
  const l = resolveSitemapLimits(options);
  const results: SitemapFetchResult[] = [];
  const allUrls: Array<{ url: string; lastmod?: string; source: string }> = [];
  const visited = new Set<string>();
  let truncated = false;

  const sameOrigin = (u: string): boolean => {
    try {
      const target = new URL(u);
      const origin = new URL(startOrigin);
      if (target.origin === origin.origin) return true;
      return options.allowedCrossOrigin?.has(target.origin) ?? false;
    } catch {
      return false;
    }
  };

  interface QueueItem { url: string; depth: number; }
  const queue: QueueItem[] = [{ url: startSitemapUrl, depth: 0 }];

  while (queue.length > 0) {
    const item = queue.shift()!;
    if (options.signal?.aborted) {
      throw new RequestCancelledError('Sitemap retrieval cancelled.');
    }
    if (visited.has(item.url)) continue; // recursion / cycle protection
    visited.add(item.url);

    if (!sameOrigin(item.url)) {
      results.push({ url: item.url, parsed: null, error: 'cross-origin sitemap rejected' });
      continue;
    }
    if (item.depth > l.maxIndexDepth) {
      truncated = true;
      results.push({ url: item.url, parsed: null, error: 'max index depth exceeded' });
      continue;
    }

    let response;
    try {
      response = await client.get(item.url, options.signal ? { signal: options.signal } : {});
    } catch (error) {
      if (options.signal?.aborted) {
        throw new RequestCancelledError('Sitemap fetch cancelled.', { cause: error });
      }
      results.push({ url: item.url, parsed: null, error: (error as Error).message });
      continue;
    }

    if (response.status < 200 || response.status >= 300) {
      results.push({ url: item.url, parsed: null, httpStatus: response.status, error: `HTTP ${response.status}` });
      continue;
    }

    let xmlBody: Buffer = response.body;
    if (isGzip(xmlBody)) {
      try {
        xmlBody = gunzipSync(xmlBody, { maxOutputLength: l.maxDecompressedBytes });
      } catch (error) {
        results.push({ url: item.url, parsed: null, error: `gzip decompression failed or exceeded limit: ${(error as Error).message}` });
        continue;
      }
    }

    let parsed: ParsedSitemap;
    try {
      parsed = parseSitemapXml(xmlBody.toString('utf8'), l);
    } catch (error) {
      results.push({ url: item.url, parsed: null, error: (error as Error).message });
      continue;
    }

    results.push({ url: item.url, parsed });
    if (parsed.truncated) truncated = true;

    if (parsed.kind === 'urlset') {
      for (const u of parsed.urls) allUrls.push({ ...u, source: item.url });
    } else {
      for (const child of parsed.sitemaps) {
        // Same-origin check happens on dequeue; enqueue for recursion.
        queue.push({ url: child.url, depth: item.depth + 1 });
      }
    }
  }

  // Preserve unique URLs for crawling (never schedule duplicates) while
  // separately recording bounded duplicate-entry observations as evidence.
  const unique = new Map<string, { lastmod?: string; source: string; count: number }>();
  for (const u of allUrls) {
    const existing = unique.get(u.url);
    if (existing) {
      existing.count += 1;
    } else {
      unique.set(u.url, { lastmod: u.lastmod, source: u.source, count: 1 });
    }
  }

  const urls: Array<{ url: string; lastmod?: string }> = [];
  const duplicates: Array<{ url: string; count: number; sourceSitemapUrl: string }> = [];
  for (const [url, info] of unique) {
    urls.push({ url, ...(info.lastmod !== undefined ? { lastmod: info.lastmod } : {}) });
    if (info.count > 1 && duplicates.length < MAX_DUPLICATE_OBSERVATIONS) {
      duplicates.push({ url, count: info.count, sourceSitemapUrl: info.source });
    }
  }

  return { sitemaps: results, urls, duplicates, truncated };
}
