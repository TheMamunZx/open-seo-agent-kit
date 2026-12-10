/**
 * Open SEO Crawler — bounded HTML document signal extraction (parse5).
 *
 * Extracts normalized, bounded observations for later audits. Never stores
 * raw HTML. No JavaScript execution: dynamically generated metadata is not
 * represented as measured.
 */

import { parse } from 'parse5';
import { normalizeUrl } from './url.js';

/** A canonical link reference. */
export interface CanonicalRef {
  readonly raw: string;
  /** Absolute normalized URL, or null if unresolvable/invalid. */
  readonly resolved: string | null;
}

/** A viewport meta declaration. */
export interface ViewportDeclaration {
  /** Raw meta content value (bounded). */
  readonly content: string | null;
  /** Parsed key=value properties (lowercased keys). */
  readonly properties: Readonly<Record<string, string>>;
}

/** Bounded, normalized document observations. */
export interface DocumentSignals {
  readonly title: string | null;
  readonly metaDescription: string | null;
  readonly metaRobots: readonly string[];
  readonly metaGooglebot: readonly string[];
  readonly canonical: readonly CanonicalRef[];
  readonly h1Count: number;
  readonly h1Texts: readonly string[];
  readonly lang: string | null;
  /** All viewport meta declarations (bounded). */
  readonly viewport: readonly ViewportDeclaration[];
  readonly retrievedAt: Date;
  readonly parseError: string | null;
  /** True when extraction was complete (no bounds were hit). */
  readonly complete: boolean;
}

interface P5Node {
  nodeName: string;
  tagName?: string;
  attrs?: Array<{ name: string; value: string }>;
  childNodes?: P5Node[];
  value?: string;
}

const LIMITS = {
  text: 2_048,
  canonical: 50,
  metaRobots: 20,
  h1Texts: 20,
  viewport: 10,
  maxDepth: 10_000,
} as const;

/** Parse a viewport content string into key=value properties. */
function parseViewport(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of content.split(',')) {
    const [rawKey, ...rest] = part.split('=');
    const key = rawKey?.trim().toLowerCase();
    if (!key) continue;
    out[key] = rest.join('=').trim();
  }
  return out;
}

function attr(node: P5Node, name: string): string | undefined {
  return node.attrs?.find((a) => a.name === name)?.value;
}

function normalizeText(input: string): string {
  return input.replace(/\s+/g, ' ').trim().slice(0, LIMITS.text);
}

function textContent(node: P5Node, budget: { depth: number }): string {
  if (budget.depth > LIMITS.maxDepth) return '';
  budget.depth += 1;
  let out = '';
  if (node.nodeName === '#text' && node.value) out += node.value;
  if (node.childNodes) {
    for (const child of node.childNodes) out += textContent(child, budget);
  }
  return out;
}

/**
 * Extract bounded document signals from HTML.
 * @param html - Raw HTML.
 * @param baseUrl - Final response URL (for canonical resolution).
 * @param retrievedAt - When the document was retrieved.
 */
export function extractDocumentSignals(
  html: string,
  baseUrl: string,
  retrievedAt: Date = new Date()
): DocumentSignals {
  let document: P5Node;
  try {
    document = parse(html) as unknown as P5Node;
  } catch (error) {
    return {
      title: null,
      metaDescription: null,
      metaRobots: [],
      metaGooglebot: [],
      canonical: [],
      h1Count: 0,
      h1Texts: [],
      lang: null,
      viewport: [],
      retrievedAt,
      parseError: (error as Error).message,
      complete: false,
    };
  }

  let title: string | null = null;
  let metaDescription: string | null = null;
  const metaRobots: string[] = [];
  const metaGooglebot: string[] = [];
  const canonical: CanonicalRef[] = [];
  let h1Count = 0;
  const h1Texts: string[] = [];
  let lang: string | null = null;
  const viewport: ViewportDeclaration[] = [];
  let complete = true;

  const walk = (node: P5Node, depth: number): void => {
    if (depth > LIMITS.maxDepth) {
      complete = false;
      return;
    }

    const tag = node.tagName;
    if (tag === 'html' && lang === null) {
      lang = attr(node, 'lang') ?? null;
    } else if (tag === 'title' && title === null) {
      title = normalizeText(textContent(node, { depth: 0 }));
    } else if (tag === 'meta') {
      const name = (attr(node, 'name') ?? '').toLowerCase();
      const content = attr(node, 'content');
      if (name === 'description' && metaDescription === null && content !== undefined) {
        metaDescription = normalizeText(content);
      } else if (name === 'robots' && content !== undefined) {
        if (metaRobots.length < LIMITS.metaRobots) metaRobots.push(normalizeText(content));
        else complete = false;
      } else if (name === 'googlebot' && content !== undefined) {
        if (metaGooglebot.length < LIMITS.metaRobots) metaGooglebot.push(normalizeText(content));
        else complete = false;
      } else if (name === 'viewport' && content !== undefined) {
        if (viewport.length < LIMITS.viewport) {
          viewport.push({ content: normalizeText(content), properties: parseViewport(content) });
        } else {
          complete = false;
        }
      }
    } else if (tag === 'link') {
      const rel = (attr(node, 'rel') ?? '').toLowerCase();
      if (rel.split(/\s+/).includes('canonical')) {
        const href = attr(node, 'href');
        if (href !== undefined && href.trim() !== '') {
          if (canonical.length < LIMITS.canonical) {
            let resolved: string | null = null;
            try {
              resolved = normalizeUrl(new URL(href.trim(), baseUrl).href)?.href ?? null;
            } catch {
              resolved = null;
            }
            canonical.push({ raw: href.trim().slice(0, LIMITS.text), resolved });
          } else {
            complete = false;
          }
        }
      }
    } else if (tag === 'h1') {
      h1Count += 1;
      if (h1Texts.length < LIMITS.h1Texts) {
        h1Texts.push(normalizeText(textContent(node, { depth: 0 })));
      } else {
        complete = false;
      }
      return; // do not descend into h1 for further structural tags
    }

    if (node.childNodes) {
      for (const child of node.childNodes) walk(child, depth + 1);
    }
  };

  walk(document, 0);

  return {
    title,
    metaDescription,
    metaRobots,
    metaGooglebot,
    canonical,
    h1Count,
    h1Texts,
    lang,
    viewport,
    retrievedAt,
    parseError: null,
    complete,
  };
}
