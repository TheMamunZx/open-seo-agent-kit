/**
 * Open SEO Crawler — robots.txt parser and policy (RFC 9309).
 *
 * Reference: RFC 9309 "Robots Exclusion Protocol".
 * https://www.rfc-editor.org/rfc/rfc9309.html
 *
 * Open SEO identifies itself with its own product token and never
 * impersonates Googlebot or another search engine.
 */

import { SafeHttpClient } from './http.js';
import { RequestCancelledError } from './errors.js';

/** Open SEO's product token used for robots matching. */
export const OPEN_SEO_USER_AGENT = 'OpenSEO';

/** Maximum robots.txt bytes parsed (RFC 9309 requires >= 500 KiB). */
export const ROBOTS_MAX_BYTES = 500 * 1024;

/** Cache TTL for robots policy (never reused beyond 24h). */
export const ROBOTS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export interface RobotsRule {
  readonly type: 'allow' | 'disallow';
  readonly pattern: string;
}

interface RobotsGroup {
  readonly agents: string[];
  readonly rules: RobotsRule[];
  crawlDelay?: number;
}

/** Parsed robots.txt. */
export interface ParsedRobots {
  readonly groups: readonly RobotsGroup[];
  readonly sitemaps: readonly string[];
}

/**
 * Parse robots.txt content. Tolerant of malformed lines; comments and blank
 * lines ignored; UTF-8 input.
 */
export function parseRobots(content: string): ParsedRobots {
  const groups: RobotsGroup[] = [];
  const sitemaps: string[] = [];

  let current: { agents: string[]; rules: RobotsRule[]; crawlDelay?: number } | null = null;
  let inRules = false;

  const lines = content.split(/\r\n|\r|\n/);
  for (const rawLine of lines) {
    // Strip comments (# to end of line).
    const hashIndex = rawLine.indexOf('#');
    const line = (hashIndex >= 0 ? rawLine.slice(0, hashIndex) : rawLine).trim();
    if (line === '') continue;

    const colon = line.indexOf(':');
    if (colon < 0) continue; // malformed line → ignore

    const field = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();

    switch (field) {
      case 'user-agent': {
        if (value === '') break;
        // A new user-agent after rules begins a new group.
        if (current === null || inRules) {
          current = { agents: [], rules: [] };
          groups.push(current);
          inRules = false;
        }
        current.agents.push(value.toLowerCase());
        break;
      }
      case 'allow':
      case 'disallow': {
        if (current === null) break; // rule without a group → ignore
        inRules = true;
        // An empty disallow means "allow everything" → no rule.
        if (field === 'disallow' && value === '') break;
        current.rules.push({ type: field, pattern: value });
        break;
      }
      case 'crawl-delay': {
        if (current === null) break;
        inRules = true;
        const seconds = Number(value);
        if (Number.isFinite(seconds) && seconds >= 0) current.crawlDelay = seconds;
        break;
      }
      case 'sitemap': {
        // Sitemap is not group-scoped.
        if (value !== '') sitemaps.push(value);
        break;
      }
      default:
        // Unknown field → ignore (forward-compatible).
        break;
    }
  }

  return { groups, sitemaps };
}

/** Compile a robots path pattern (with * and $) to a RegExp. */
function patternToRegExp(pattern: string): RegExp {
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const escaped = body
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${escaped}${anchored ? '$' : ''}`);
}

/** Effective robots policy for a specific user agent. */
export class RobotsPolicy {
  readonly rules: readonly RobotsRule[];
  readonly crawlDelay?: number;
  readonly sitemaps: readonly string[];
  /** Source status that produced this policy. */
  readonly status: 'parsed' | 'unavailable' | 'failClosed' | 'rateLimited';
  /** For rateLimited, a suggested wait in ms. */
  readonly retryAfterMs?: number;

  constructor(init: {
    rules?: readonly RobotsRule[];
    crawlDelay?: number;
    sitemaps?: readonly string[];
    status?: 'parsed' | 'unavailable' | 'failClosed' | 'rateLimited';
    retryAfterMs?: number;
  }) {
    this.rules = init.rules ?? [];
    this.crawlDelay = init.crawlDelay;
    this.sitemaps = init.sitemaps ?? [];
    this.status = init.status ?? 'parsed';
    this.retryAfterMs = init.retryAfterMs;
  }

  /** Whether a path (pathname + search) may be fetched. */
  isAllowed(path: string): boolean {
    if (this.status === 'failClosed') return false;

    let best: { type: 'allow' | 'disallow'; length: number } | null = null;
    for (const rule of this.rules) {
      const re = patternToRegExp(rule.pattern);
      if (re.test(path)) {
        const length = rule.pattern.length;
        // Longest match wins; on a tie, allow wins.
        if (
          best === null ||
          length > best.length ||
          (length === best.length && rule.type === 'allow')
        ) {
          best = { type: rule.type, length };
        }
      }
    }
    return best === null ? true : best.type === 'allow';
  }
}

/** Select matching groups and build a policy for Open SEO's token. */
export function policyFor(
  parsed: ParsedRobots,
  userAgent: string = OPEN_SEO_USER_AGENT
): RobotsPolicy {
  const token = userAgent.toLowerCase();

  let matching = parsed.groups.filter((g) => g.agents.some((a) => token.startsWith(a)));
  if (matching.length === 0) {
    matching = parsed.groups.filter((g) => g.agents.includes('*'));
  }

  const rules = matching.flatMap((g) => g.rules);
  const delays = matching
    .map((g) => g.crawlDelay)
    .filter((d): d is number => d !== undefined);
  const crawlDelay = delays.length > 0 ? Math.max(...delays) : undefined;

  return new RobotsPolicy({
    rules,
    sitemaps: parsed.sitemaps,
    status: 'parsed',
    ...(crawlDelay !== undefined ? { crawlDelay } : {}),
  });
}

function parseRetryAfter(header: string | string[] | undefined): number | undefined {
  if (typeof header !== 'string') return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const date = Date.parse(header);
  if (!Number.isNaN(date)) return Math.max(0, date - Date.now());
  return undefined;
}

/**
 * Fetch robots.txt for an origin and derive the policy.
 *
 * Status handling (RFC 9309 §2.3.1):
 * - 2xx: parse
 * - 4xx (not 429): unavailable → allow all
 * - 429: rate-limited → caller must back off
 * - 5xx: fail closed → disallow all
 * - network failure: fail closed
 * - cancellation: propagate
 */
export async function fetchRobots(
  client: SafeHttpClient,
  origin: string,
  signal?: AbortSignal
): Promise<RobotsPolicy> {
  const robotsUrl = new URL('/robots.txt', origin).href;

  let response;
  try {
    response = await client.get(robotsUrl, signal ? { signal } : {});
  } catch (error) {
    if (signal?.aborted) throw new RequestCancelledError('robots.txt fetch cancelled.', { cause: error });
    // DNS / network failure → fail closed.
    return new RobotsPolicy({ status: 'failClosed' });
  }

  const status = response.status;

  if (status >= 200 && status < 300) {
    const text = response.body.subarray(0, ROBOTS_MAX_BYTES).toString('utf8');
    const parsed = parseRobots(text);
    const policy = policyFor(parsed);
    return new RobotsPolicy({
      rules: policy.rules,
      sitemaps: parsed.sitemaps,
      status: 'parsed',
      ...(policy.crawlDelay !== undefined ? { crawlDelay: policy.crawlDelay } : {}),
    });
  }

  if (status === 429) {
    return new RobotsPolicy({
      status: 'rateLimited',
      retryAfterMs: parseRetryAfter(response.headers['retry-after']) ?? 1000,
    });
  }

  if (status >= 400 && status < 500) {
    // Unavailable → allow all, but keep sitemap discovery impossible here.
    return new RobotsPolicy({ status: 'unavailable' });
  }

  // 5xx or anything else → fail closed.
  return new RobotsPolicy({ status: 'failClosed' });
}
