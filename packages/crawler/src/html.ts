/**
 * Open SEO Crawler — HTML link discovery using parse5.
 *
 * Extracts navigable page URLs from a[href] and area[href], plus canonical
 * and alternate link relations. Resolves relative URLs against the final
 * response URL, normalizes via the URL utility, strips fragments, preserves
 * query strings, deduplicates, and rejects non-HTTP(S) and credentialed URLs.
 *
 * No JavaScript execution: dynamically generated links are not discovered.
 */

import { parse } from 'parse5';
import { normalizeUrl } from './url.js';

/** A resolved link with its normalized URL. */
export interface DiscoveredLink {
  readonly url: string;
  readonly raw: string;
  /** Element that produced the link. */
  readonly element: 'a' | 'area';
  /** Space-split rel attribute tokens (lowercase). */
  readonly rel: readonly string[];
  /** Bounded normalized anchor text. */
  readonly anchorText: string;
  /** aria-label attribute, if present. */
  readonly ariaLabel?: string;
  /** alt text of the first descendant image, if any. */
  readonly imageAlt?: string;
}

/** Maximum anchor text characters retained. */
export const MAX_ANCHOR_TEXT = 500;

function textOf(node: P5Node, budget: { n: number }): string {
  if (budget.n >= MAX_ANCHOR_TEXT) return '';
  if (node.nodeName === '#text' && node.value) {
    budget.n += node.value.length;
    return node.value;
  }
  if (!node.childNodes) return '';
  let out = '';
  for (const child of node.childNodes) out += textOf(child, budget);
  return out;
}

function firstImageAlt(node: P5Node): string | undefined {
  if (node.tagName === 'img') return attr(node, 'alt');
  if (!node.childNodes) return undefined;
  for (const child of node.childNodes) {
    const found = firstImageAlt(child);
    if (found !== undefined) return found;
  }
  return undefined;
}

/** An alternate link (e.g. hreflang). */
export interface AlternateLink {
  readonly url: string;
  readonly hreflang?: string;
}

/** Result of HTML link extraction. */
export interface HtmlLinks {
  /** Navigable page URLs (a/area href), normalized and deduplicated. */
  readonly links: readonly DiscoveredLink[];
  /** Canonical URL if declared. */
  readonly canonical: string | null;
  /** Alternate links (hreflang / feed). */
  readonly alternates: readonly AlternateLink[];
  /** Links that were rejected, with reasons. */
  readonly rejected: ReadonlyArray<{ raw: string; reason: string }>;
}

interface P5Node {
  nodeName: string;
  tagName?: string;
  attrs?: Array<{ name: string; value: string }>;
  childNodes?: P5Node[];
  value?: string;
}

const MAX_WALK_DEPTH = 10_000;

function attr(node: P5Node, name: string): string | undefined {
  return node.attrs?.find((a) => a.name === name)?.value;
}

function resolve(raw: string, base: string): { url: string } | { reason: string } {
  const absolute = (() => {
    try {
      return new URL(raw, base).href;
    } catch {
      return null;
    }
  })();
  if (absolute === null) return { reason: 'malformed' };
  const normalized = normalizeUrl(absolute);
  if (normalized === null) {
    // Distinguish likely cause for the report.
    try {
      const u = new URL(absolute);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return { reason: `unsupported protocol ${u.protocol}` };
      if (u.username !== '' || u.password !== '') return { reason: 'credentials' };
    } catch {
      /* ignore */
    }
    return { reason: 'invalid' };
  }
  return { url: normalized.href };
}

/**
 * Extract links from HTML. `baseUrl` must be the final response URL.
 */
export function extractLinks(html: string, baseUrl: string): HtmlLinks {
  const document = parse(html) as unknown as P5Node;

  const links = new Map<string, DiscoveredLink>(); // url -> first observation
  const alternates: AlternateLink[] = [];
  const rejected: Array<{ raw: string; reason: string }> = [];
  let canonical: string | null = null;

  const walk = (node: P5Node, depth: number): void => {
    if (depth > MAX_WALK_DEPTH) return;

    const tag = node.tagName;
    if (tag === 'a' || tag === 'area') {
      const href = attr(node, 'href');
      if (href !== undefined && href.trim() !== '') {
        const resolved = resolve(href.trim(), baseUrl);
        if ('url' in resolved) {
          if (!links.has(resolved.url)) {
            const rel = (attr(node, 'rel') ?? '')
              .toLowerCase()
              .split(/\s+/)
              .filter((r) => r !== '');
            const anchorText = textOf(node, { n: 0 }).replace(/\s+/g, ' ').trim().slice(0, MAX_ANCHOR_TEXT);
            const ariaLabel = attr(node, 'aria-label');
            const imageAlt = firstImageAlt(node);
            links.set(resolved.url, {
              url: resolved.url,
              raw: href,
              element: tag,
              rel,
              anchorText,
              ...(ariaLabel !== undefined ? { ariaLabel } : {}),
              ...(imageAlt !== undefined ? { imageAlt } : {}),
            });
          }
        } else {
          rejected.push({ raw: href, reason: resolved.reason });
        }
      }
    } else if (tag === 'link') {
      const href = attr(node, 'href');
      const rel = (attr(node, 'rel') ?? '').toLowerCase();
      if (href !== undefined && href.trim() !== '') {
        if (rel.split(/\s+/).includes('canonical')) {
          const resolved = resolve(href.trim(), baseUrl);
          if ('url' in resolved && canonical === null) canonical = resolved.url;
        } else if (rel.split(/\s+/).includes('alternate')) {
          const resolved = resolve(href.trim(), baseUrl);
          if ('url' in resolved) {
            const hreflang = attr(node, 'hreflang');
            alternates.push({
              url: resolved.url,
              ...(hreflang !== undefined ? { hreflang } : {}),
            });
          }
        }
      }
    }

    if (node.childNodes) {
      for (const child of node.childNodes) walk(child, depth + 1);
    }
  };

  walk(document, 0);

  return {
    links: [...links.values()],
    canonical,
    alternates,
    rejected,
  };
}
