/**
 * Open SEO Crawler — bounded editorial observations (parse5).
 *
 * Observes authorship, publisher metadata and publication/modification dates.
 * Heuristic selectors are never treated as confirmed authorship. No identity
 * matching, credential validation or reputation claims are made.
 */

import { parse } from 'parse5';

/** How an author observation was extracted. */
export type AuthorMethod =
  | 'explicit-metadata'
  | 'rel-author'
  | 'semantic-attribute'
  | 'heuristic-selector';

/** A bounded author observation. */
export interface AuthorObservation {
  readonly text: string;
  readonly profileUrl: string | null;
  readonly method: AuthorMethod;
  /** 'explicit' for metadata/rel/semantic, 'heuristic' for class/id guesses. */
  readonly confidence: 'explicit' | 'heuristic';
}

/** Publisher-related observations. */
export interface PublisherObservation {
  readonly publisher: string | null;
  readonly siteName: string | null;
  readonly applicationName: string | null;
}

/** A date observation. */
export interface DateObservation {
  readonly source: string;
  readonly raw: string;
  /** Parsed epoch ms if valid, else null (never silently corrected). */
  readonly parsedMs: number | null;
  /**
   * Semantic classification:
   * - published/modified: explicit publication/update semantics.
   * - contextual: a date tied to an event/product/deadline, not publication.
   * - ambiguous: insufficient context to decide.
   */
  readonly kind: 'published' | 'modified' | 'contextual' | 'ambiguous';
}

/** Bounded editorial observations for a page. */
export interface EditorialSignals {
  readonly authors: readonly AuthorObservation[];
  readonly publisher: PublisherObservation;
  readonly dates: readonly DateObservation[];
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
  authors: 10,
  authorText: 200,
  dates: 20,
  maxDepth: 10_000,
} as const;

function attr(node: P5Node, name: string): string | undefined {
  return node.attrs?.find((a) => a.name === name)?.value;
}

function normalize(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

function textOf(node: P5Node, budget = { n: 0 }): string {
  if (budget.n >= LIMITS.authorText) return '';
  if (node.nodeName === '#text' && node.value) {
    budget.n += node.value.length;
    return node.value;
  }
  if (!node.childNodes) return '';
  let out = '';
  for (const child of node.childNodes) out += textOf(child, budget);
  return out;
}

/**
 * Classify a date by nearby label/context. Only clearly labeled publication or
 * update dates are classified as such; event/product/deadline context is
 * 'contextual'; anything else is 'ambiguous'.
 */
export function classifyDateLabel(context: string): 'published' | 'modified' | 'contextual' | 'ambiguous' {
  const c = context.toLowerCase();
  const hasPublished = /\b(published|posted|publication)\b/.test(c);
  const hasModified = /\b(last\s+modified|last\s+updated|updated|modified)\b/.test(c);
  const hasContextual =
    /\b(event|deadline|appointment|upcoming|launch|starts?|ends?|expires?|due|conference|webinar|sale|release|meeting)\b/.test(c);

  // Coexisting, unrelated contexts without a clear relationship → ambiguous.
  if (hasPublished && hasModified) return 'ambiguous';
  if (hasPublished && hasContextual) return 'ambiguous';
  if (hasModified && hasContextual) return 'ambiguous';
  if (hasModified) return 'modified';
  if (hasPublished) return 'published';
  if (hasContextual) return 'contextual';
  return 'ambiguous';
}

/**
 * Structurally adjacent label text: immediate preceding and following siblings
 * only (bounded). Never the whole parent container, which may mix unrelated
 * labels.
 */
function siblingContext(parent: P5Node | undefined, node: P5Node): string {
  if (!parent?.childNodes) return '';
  const idx = parent.childNodes.indexOf(node);
  if (idx < 0) return '';

  // Nearest preceding non-empty label only. Taking further siblings (or the
  // next date's label) would mix unrelated meanings.
  for (let i = idx - 1; i >= 0; i--) {
    const text = textOf(parent.childNodes[i]!).replace(/\s+/g, ' ').trim();
    if (text !== '') return text.slice(0, 120);
  }
  return '';
}

function resolveProfile(raw: string, baseUrl: string): string | null {
  try {
    const u = new URL(raw, baseUrl);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * Extract bounded editorial signals from HTML.
 */
export function extractEditorialSignals(
  html: string,
  baseUrl: string,
  retrievedAt: Date = new Date()
): EditorialSignals {
  let document: P5Node;
  try {
    document = parse(html) as unknown as P5Node;
  } catch {
    return {
      authors: [],
      publisher: { publisher: null, siteName: null, applicationName: null },
      dates: [],
      extractionComplete: false,
      retrievedAt,
    };
  }

  const authors: AuthorObservation[] = [];
  const dates: DateObservation[] = [];
  let publisher: string | null = null;
  let siteName: string | null = null;
  let applicationName: string | null = null;
  let complete = true;

  const addAuthor = (a: AuthorObservation): void => {
    if (authors.length >= LIMITS.authors) { complete = false; return; }
    const text = a.text.slice(0, LIMITS.authorText);
    if (text === '' && a.profileUrl === null) return;
    authors.push({ ...a, text });
  };

  const addDate = (d: DateObservation): void => {
    if (dates.length >= LIMITS.dates) { complete = false; return; }
    dates.push(d);
  };

  const parseDate = (raw: string): number | null => {
    const ms = Date.parse(raw);
    return Number.isNaN(ms) ? null : ms;
  };

  const walk = (node: P5Node, depth: number, parent?: P5Node): void => {
    if (depth > LIMITS.maxDepth) { complete = false; return; }

    const tag = node.tagName;
    if (tag === 'meta') {
      const name = (attr(node, 'name') ?? '').toLowerCase();
      const property = (attr(node, 'property') ?? '').toLowerCase();
      const content = attr(node, 'content');
      if (content !== undefined) {
        if (name === 'author') {
          addAuthor({ text: normalize(content), profileUrl: null, method: 'explicit-metadata', confidence: 'explicit' });
        } else if (property === 'article:author') {
          const profile = resolveProfile(content, baseUrl);
          addAuthor({ text: normalize(content), profileUrl: profile, method: 'explicit-metadata', confidence: 'explicit' });
        } else if (name === 'publisher') {
          publisher = normalize(content);
        } else if (property === 'og:site_name') {
          siteName = normalize(content);
        } else if (name === 'application-name') {
          applicationName = normalize(content);
        } else if (property === 'article:published_time' || name === 'article:published_time' || name === 'pubdate') {
          addDate({ source: property || name, raw: content, parsedMs: parseDate(content), kind: 'published' });
        } else if (name === 'date') {
          // Generic "date" has no publication semantics by itself.
          addDate({ source: name, raw: content, parsedMs: parseDate(content), kind: 'ambiguous' });
        } else if (property === 'article:modified_time' || name === 'article:modified_time' || name === 'last-modified') {
          addDate({ source: property || name, raw: content, parsedMs: parseDate(content), kind: 'modified' });
        }
      }
    } else if (tag === 'link') {
      const rel = (attr(node, 'rel') ?? '').toLowerCase();
      const href = attr(node, 'href');
      if (rel.split(/\s+/).includes('author') && href) {
        addAuthor({ text: '', profileUrl: resolveProfile(href, baseUrl), method: 'rel-author', confidence: 'explicit' });
      }
    } else if (tag === 'a') {
      const rel = (attr(node, 'rel') ?? '').toLowerCase();
      const href = attr(node, 'href');
      if (rel.split(/\s+/).includes('author') && href) {
        addAuthor({ text: normalize(textOf(node)), profileUrl: resolveProfile(href, baseUrl), method: 'rel-author', confidence: 'explicit' });
      }
    } else if (tag === 'time') {
      const datetime = attr(node, 'datetime');
      if (datetime) {
        // Structurally adjacent context only (own text + immediate siblings).
        const ownText = normalize(textOf(node));
        const context = `${ownText} ${siblingContext(parent, node)}`;
        addDate({
          source: 'time[datetime]',
          raw: datetime,
          parsedMs: parseDate(datetime),
          kind: classifyDateLabel(context),
        });
      }
    } else if (tag !== undefined && (attr(node, 'itemprop') ?? '') === 'author') {
      addAuthor({ text: normalize(textOf(node)), profileUrl: null, method: 'semantic-attribute', confidence: 'explicit' });
    } else if (tag !== undefined) {
      const cls = `${attr(node, 'class') ?? ''} ${attr(node, 'id') ?? ''}`.toLowerCase();
      if (/\b(author|byline|writer)\b/.test(cls)) {
        const text = normalize(textOf(node));
        if (text !== '') {
          addAuthor({ text, profileUrl: null, method: 'heuristic-selector', confidence: 'heuristic' });
        }
      }
    }

    if (node.childNodes) for (const child of node.childNodes) walk(child, depth + 1, node);
  };
  walk(document, 0);

  return {
    authors,
    publisher: { publisher, siteName, applicationName },
    dates,
    extractionComplete: complete,
    retrievedAt,
  };
}
