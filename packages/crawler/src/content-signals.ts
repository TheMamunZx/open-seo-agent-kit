/**
 * Open SEO Crawler — bounded content signal extraction (parse5).
 *
 * Selects a main content region, computes bounded structural statistics, and
 * collects headings and images. Never stores full page text or raw HTML.
 * Static HTML only: CSS/rendered visibility is never claimed.
 */

import { parse } from 'parse5';
import { createHash } from 'node:crypto';

/** A heading observation (H1–H6). */
export interface HeadingObservation {
  readonly level: number;
  readonly text: string;
}

/** An image observation. */
export interface ImageObservation {
  readonly src: string | null;
  /** Whether an alt attribute is present at all. */
  readonly altPresent: boolean;
  /** Normalized alt text (empty string if alt=""). */
  readonly alt: string;
  readonly width: string | null;
  readonly height: string | null;
  readonly loading: string | null;
  readonly decoding: string | null;
}

/** A bounded paragraph observation from the selected content region. */
export interface ParagraphObservation {
  /** Stable fingerprint of normalized (lowercased, whitespace-collapsed) text. */
  readonly fingerprint: string;
  /** Normalized evidence snippet (whitespace collapsed, not lowercased), truncated. */
  readonly snippet: string;
  readonly wordCount: number;
  /** 0-based order within the content region. */
  readonly order: number;
  readonly extractionMethod: 'content-region';
}

/** How the main content region was selected. */
export type RegionSelectionMethod = 'main' | 'article' | 'role-main' | 'body-fallback';

/** Bounded content observations for a page. */
export interface ContentSignals {
  /** Tag name of the selected region. */
  readonly contentRegion: string;
  readonly regionSelectionMethod: RegionSelectionMethod;
  /** Number of semantic candidate regions found (main/article/role=main). */
  readonly regionCount: number;
  readonly wordCount: number;
  readonly paragraphCount: number;
  readonly listCount: number;
  readonly listItemCount: number;
  readonly tableCount: number;
  readonly headings: readonly HeadingObservation[];
  readonly images: readonly ImageObservation[];
  /** Bounded paragraph observations for cross-page repetition analysis. */
  readonly paragraphs: readonly ParagraphObservation[];
  /** False when any extraction limit was reached. */
  readonly extractionComplete: boolean;
  readonly retrievedAt: Date;
}

interface P5Node {
  nodeName: string;
  tagName?: string;
  attrs?: Array<{ name: string; value: string }>;
  childNodes?: P5Node[];
  value?: string;
}

const LIMITS = {
  headings: 100,
  images: 200,
  textBytes: 250 * 1024,
  paragraphs: 100,
  paragraphSnippet: 512,
  maxDepth: 10_000,
} as const;

/**
 * Versioned SHA-256 fingerprint of normalized paragraph text.
 * Format: sha256:v1:<hex-digest>. Deterministic across runs.
 */
function fingerprint(text: string): string {
  const digest = createHash('sha256').update(text, 'utf8').digest('hex');
  return `sha256:v1:${digest}`;
}

const SKIP_TAGS = new Set(['script', 'style', 'template', 'noscript']);

function attr(node: P5Node, name: string): string | undefined {
  return node.attrs?.find((a) => a.name === name)?.value;
}

function normalize(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

/**
 * Extract bounded content signals from HTML.
 */
export function extractContentSignals(html: string, retrievedAt: Date = new Date()): ContentSignals {
  let document: P5Node;
  try {
    document = parse(html) as unknown as P5Node;
  } catch {
    return {
      contentRegion: 'body',
      regionSelectionMethod: 'body-fallback',
      regionCount: 0,
      wordCount: 0,
      paragraphCount: 0,
      listCount: 0,
      listItemCount: 0,
      tableCount: 0,
      headings: [],
      images: [],
      paragraphs: [],
      extractionComplete: false,
      retrievedAt,
    };
  }

  // Collect candidate regions and body in document order.
  const mains: P5Node[] = [];
  const articles: P5Node[] = [];
  const roleMains: P5Node[] = [];
  let body: P5Node | null = null;

  const findRegions = (node: P5Node, depth: number): void => {
    if (depth > LIMITS.maxDepth) return;
    if (node.tagName === 'body' && body === null) body = node;
    if (node.tagName === 'main') mains.push(node);
    else if (node.tagName === 'article') articles.push(node);
    else if ((attr(node, 'role') ?? '').toLowerCase() === 'main') roleMains.push(node);
    if (node.childNodes) for (const child of node.childNodes) findRegions(child, depth + 1);
  };
  findRegions(document, 0);

  const regionCount = mains.length + articles.length + roleMains.length;
  let region: P5Node | null = null;
  let method: RegionSelectionMethod = 'body-fallback';
  if (mains.length > 0) { region = mains[0]!; method = 'main'; }
  else if (articles.length > 0) { region = articles[0]!; method = 'article'; }
  else if (roleMains.length > 0) { region = roleMains[0]!; method = 'role-main'; }
  else if (body) { region = body; method = 'body-fallback'; }

  let extractionComplete = true;
  let textBudget = 0;
  const textParts: string[] = [];
  let paragraphCount = 0;
  let listCount = 0;
  let listItemCount = 0;
  let tableCount = 0;
  const headings: HeadingObservation[] = [];
  const paragraphs: ParagraphObservation[] = [];
  const NON_CONTENT = new Set(['nav', 'header', 'footer']);

  // Walk the selected region for structural stats + text.
  const walkRegion = (node: P5Node, depth: number): void => {
    if (depth > LIMITS.maxDepth) { extractionComplete = false; return; }
    if (node.tagName && (SKIP_TAGS.has(node.tagName) || NON_CONTENT.has(node.tagName))) return;

    if (node.tagName === 'p') {
      paragraphCount += 1;
      const rawText = normalize(collectText(node));
      if (paragraphs.length < LIMITS.paragraphs) {
        paragraphs.push({
          fingerprint: fingerprint(rawText.toLowerCase()),
          snippet: rawText.slice(0, LIMITS.paragraphSnippet),
          wordCount: rawText === '' ? 0 : rawText.split(' ').filter(Boolean).length,
          order: paragraphs.length,
          extractionMethod: 'content-region',
        });
      } else {
        extractionComplete = false;
      }
    } else if (node.tagName === 'ul' || node.tagName === 'ol') listCount += 1;
    else if (node.tagName === 'li') listItemCount += 1;
    else if (node.tagName === 'table') tableCount += 1;
    else if (node.tagName && /^h[1-6]$/.test(node.tagName)) {
      const level = Number(node.tagName[1]);
      if (headings.length < LIMITS.headings) {
        headings.push({ level, text: normalize(collectText(node)) });
      } else {
        extractionComplete = false;
      }
    }

    if (node.nodeName === '#text' && node.value) {
      const value = node.value;
      if (textBudget + value.length <= LIMITS.textBytes) {
        textParts.push(value);
        textBudget += value.length;
      } else {
        extractionComplete = false;
      }
    }

    if (node.childNodes) for (const child of node.childNodes) walkRegion(child, depth + 1);
  };
  if (region) walkRegion(region, 0);

  const wordCount = normalize(textParts.join(' ')).split(' ').filter((w) => w !== '').length;

  // Images across the whole document (bounded).
  const images: ImageObservation[] = [];
  const walkImages = (node: P5Node, depth: number): void => {
    if (depth > LIMITS.maxDepth) return;
    if (node.tagName === 'img') {
      if (images.length < LIMITS.images) {
        const alt = attr(node, 'alt');
        images.push({
          src: attr(node, 'src') ?? null,
          altPresent: alt !== undefined,
          alt: normalize(alt ?? ''),
          width: attr(node, 'width') ?? null,
          height: attr(node, 'height') ?? null,
          loading: attr(node, 'loading') ?? null,
          decoding: attr(node, 'decoding') ?? null,
        });
      } else {
        extractionComplete = false;
      }
    }
    if (node.childNodes) for (const child of node.childNodes) walkImages(child, depth + 1);
  };
  walkImages(document, 0);

  return {
    contentRegion: region?.tagName ?? 'body',
    regionSelectionMethod: method,
    regionCount,
    wordCount,
    paragraphCount,
    listCount,
    listItemCount,
    tableCount,
    headings,
    images,
    paragraphs,
    extractionComplete,
    retrievedAt,
  };
}

/** Collect text from a node, excluding non-content elements (bounded by caller). */
function collectText(node: P5Node): string {
  if (node.tagName && SKIP_TAGS.has(node.tagName)) return '';
  if (node.nodeName === '#text' && node.value) return node.value;
  if (!node.childNodes) return '';
  let out = '';
  for (const child of node.childNodes) out += collectText(child);
  return out;
}
