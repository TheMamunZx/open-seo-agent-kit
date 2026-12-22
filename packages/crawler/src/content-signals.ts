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

/** Bounded summary of a heading and the content blocks before the next heading. */
export interface ContentSectionSummary {
  readonly order: number;
  readonly headingLevel: number;
  readonly headingText: string;
  readonly paragraphCount: number;
  readonly listCount: number;
  readonly tableCount: number;
  readonly wordCount: number;
  /** First non-empty paragraph following the heading (<= 512 chars), or null. */
  readonly leadParagraphSnippet: string | null;
  readonly leadParagraphWordCount: number;
  readonly hasFollowingContent: boolean;
}

/**
 * A bounded <details>/<summary> disclosure observation.
 *
 * Static HTML only: `hasOpenAttribute` reports the raw `open` attribute and is
 * NOT a claim that collapsed content is initially visible.
 */
export interface DisclosureObservation {
  /** Normalized <summary> text (<= 256 chars), or null when absent/empty. */
  readonly summaryText: string | null;
  /** Bounded normalized text of the answer content excluding <summary> and nested <details> (<= 512 chars). */
  readonly answerSnippet: string | null;
  /** Whether the static HTML <details> element carries an `open` attribute. */
  readonly hasOpenAttribute: boolean;
  /** 0-based DOM order among disclosure/definition observations in the region. */
  readonly order: number;
  /** True when the disclosure DOM grouping was ambiguous or malformed. */
  readonly ambiguous: boolean;
}

/**
 * A bounded <dl> definition group observation.
 *
 * Terms and definitions are retained as DOM-ordered arrays; the extractor never
 * independently pairs a term with a definition when grouping is ambiguous.
 */
export interface DefinitionGroupObservation {
  /** Normalized <dt> texts in DOM order (<= 256 chars each). */
  readonly terms: readonly string[];
  /** Normalized <dd> texts in DOM order (<= 512 chars each). */
  readonly definitions: readonly string[];
  /** 0-based DOM order among disclosure/definition observations in the region. */
  readonly order: number;
  /** True when the <dl> DOM grouping was ambiguous or malformed. */
  readonly ambiguous: boolean;
}

/**
 * Per-signal extraction completeness.
 *
 * Each flag describes only the evidence collection it names: `true` means that
 * collection was extracted without hitting its own limits; `false` means its
 * observations may be partial. `text` covers the shared text stream used for
 * `wordCount` and section word counts. This is independent of the aggregate
 * `ContentSignals.extractionComplete` flag, which remains unchanged: an
 * unrelated limit (for example, images) does not invalidate other signals.
 */
export interface ContentExtractionCompleteness {
  readonly headings: boolean;
  readonly paragraphs: boolean;
  readonly sections: boolean;
  readonly disclosures: boolean;
  readonly definitionGroups: boolean;
  readonly images: boolean;
  readonly text: boolean;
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
  /** Optional DOM-ordered heading-to-content section summaries (bounded). */
  readonly sections?: readonly ContentSectionSummary[];
  /** Optional DOM-ordered <details>/<summary> disclosure observations (bounded). */
  readonly disclosures?: readonly DisclosureObservation[];
  /** Optional DOM-ordered <dl> definition groups (bounded). */
  readonly definitionGroups?: readonly DefinitionGroupObservation[];
  /** False when any extraction limit was reached (unchanged aggregate flag). */
  readonly extractionComplete: boolean;
  /** Optional per-signal completeness; older signals fall back to extractionComplete. */
  readonly extractionCompleteness?: ContentExtractionCompleteness;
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
  sections: 100,
  sectionHeading: 256,
  disclosures: 100,
  disclosureSummary: 256,
  disclosureAnswer: 512,
  definitionGroups: 100,
  definitionTerm: 256,
  definitionText: 512,
  termsPerGroup: 20,
  definitionsPerGroup: 20,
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

/** Elements whose text is never reused in disclosure/definition observations. */
const NESTED_TEXT_SKIP = new Set([
  'script', 'style', 'template', 'noscript',
  'nav', 'header', 'footer',
  'details', 'dl',
]);

/** Collect text for the new bounded observations, skipping excluded/nested regions. */
function collectObservedText(node: P5Node): string {
  if (node.tagName && NESTED_TEXT_SKIP.has(node.tagName)) return '';
  if (node.nodeName === '#text' && node.value) return node.value;
  if (!node.childNodes) return '';
  let out = '';
  for (const child of node.childNodes) out += collectObservedText(child);
  return out;
}

function truncate(text: string, limit: number): { text: string; truncated: boolean } {
  return text.length <= limit ? { text, truncated: false } : { text: text.slice(0, limit), truncated: true };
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
      sections: [],
      disclosures: [],
      definitionGroups: [],
      extractionComplete: false,
      extractionCompleteness: {
        headings: false,
        paragraphs: false,
        sections: false,
        disclosures: false,
        definitionGroups: false,
        images: false,
        text: false,
      },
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
  const completeness = {
    headings: true,
    paragraphs: true,
    sections: true,
    disclosures: true,
    definitionGroups: true,
    images: true,
    text: true,
  };
  /** Keep the aggregate flag and only the named signal's scoped flag in sync. */
  const markIncomplete = (...signals: Array<keyof ContentExtractionCompleteness>): void => {
    extractionComplete = false;
    for (const signal of signals) completeness[signal] = false;
  };
  let textBudget = 0;
  const textParts: string[] = [];
  let paragraphCount = 0;
  let listCount = 0;
  let listItemCount = 0;
  let tableCount = 0;
  const headings: HeadingObservation[] = [];
  const paragraphs: ParagraphObservation[] = [];
  interface MutableSection {
    order: number;
    headingLevel: number;
    headingText: string;
    paragraphCount: number;
    listCount: number;
    tableCount: number;
    leadParagraphSnippet: string | null;
    leadParagraphWordCount: number;
    textParts: string[];
  }
  const mutableSections: MutableSection[] = [];
  let currentSection: MutableSection | null = null;
  const NON_CONTENT = new Set(['nav', 'header', 'footer']);

  const disclosures: DisclosureObservation[] = [];
  const definitionGroups: DefinitionGroupObservation[] = [];
  /** Shared counter keeps disclosure and definition observations in DOM order. */
  let observationOrder = 0;

  interface MutableDefinitionGroup {
    terms: string[];
    definitions: string[];
    ambiguous: boolean;
  }

  /** Extract one bounded <details>/<summary> observation (no second parse). */
  const addDisclosure = (node: P5Node): void => {
    if (disclosures.length >= LIMITS.disclosures) {
      markIncomplete('disclosures');
      return;
    }

    const summaries = (node.childNodes ?? []).filter((child) => child.tagName === 'summary');
    const summaryRaw = summaries.length === 0
      ? ''
      : normalize(summaries.map((s) => collectObservedText(s)).join(' '));
    const summary = truncate(summaryRaw, LIMITS.disclosureSummary);
    if (summary.truncated) markIncomplete('disclosures');

    const answerParts: string[] = [];
    for (const child of node.childNodes ?? []) {
      // Nested disclosures/definition lists are separate observations; never fold
      // their text into the parent disclosure's answer summary.
      if (child.tagName === 'summary' || child.tagName === 'details' || child.tagName === 'dl') continue;
      if (child.tagName && NESTED_TEXT_SKIP.has(child.tagName)) continue;
      answerParts.push(collectObservedText(child));
    }
    const answerRaw = answerParts.join(' ');
    const answer = truncate(normalize(answerRaw), LIMITS.disclosureAnswer);
    if (answer.truncated) markIncomplete('disclosures');

    disclosures.push({
      summaryText: summaryRaw === '' ? null : summary.text,
      answerSnippet: answerRaw.trim() === '' ? null : answer.text,
      // Raw static attribute only: absence does not prove initial visibility.
      hasOpenAttribute: attr(node, 'open') !== undefined,
      order: observationOrder++,
      ambiguous: summaries.length > 1,
    });
  };

  /** Extract DOM-faithful <dl> groups; terms and definitions are never auto-paired. */
  const addDefinitionGroups = (node: P5Node): void => {
    const groups: MutableDefinitionGroup[] = [];
    let current: MutableDefinitionGroup | null = null;

    const markStrayText = (text: string): void => {
      if (text === '') return;
      if (current === null) {
        current = { terms: [], definitions: [], ambiguous: true };
        groups.push(current);
      } else {
        current.ambiguous = true;
      }
    };

    const consume = (child: P5Node): void => {
      if (child.nodeName === '#text') {
        markStrayText(normalize(child.value ?? ''));
        return;
      }
      const tag = child.tagName;
      if (!tag || NESTED_TEXT_SKIP.has(tag)) return; // excluded/nested regions handled elsewhere

      if (tag === 'dt') {
        // A new group starts only after definitions; consecutive <dt> share a group.
        if (current === null || current.definitions.length > 0) {
          current = { terms: [], definitions: [], ambiguous: false };
          groups.push(current);
        }
        const bounded = truncate(normalize(collectObservedText(child)), LIMITS.definitionTerm);
        if (bounded.truncated) markIncomplete('definitionGroups');
        if (bounded.text === '') current.ambiguous = true;
        else if (current.terms.length < LIMITS.termsPerGroup) current.terms.push(bounded.text);
        else markIncomplete('definitionGroups');
        return;
      }

      if (tag === 'dd') {
        // A definition with no preceding term cannot be paired reliably.
        if (current === null || current.terms.length === 0) {
          current = { terms: [], definitions: [], ambiguous: true };
          groups.push(current);
        }
        const bounded = truncate(normalize(collectObservedText(child)), LIMITS.definitionText);
        if (bounded.truncated) markIncomplete('definitionGroups');
        if (bounded.text === '') current.ambiguous = true;
        else if (current.definitions.length < LIMITS.definitionsPerGroup) {
          current.definitions.push(bounded.text);
        } else {
          markIncomplete('definitionGroups');
        }
        return;
      }

      if (tag === 'div') {
        // HTML5 <div> wrappers delimit their own group; never pair a definition
        // in one wrapper with a term from another wrapper.
        current = null;
        for (const grandchild of child.childNodes ?? []) consume(grandchild);
        return;
      }

      markStrayText(normalize(collectObservedText(child)));
    };

    for (const child of node.childNodes ?? []) consume(child);

    for (const group of groups) {
      if (group.terms.length === 0 && group.definitions.length === 0) continue;
      if (definitionGroups.length >= LIMITS.definitionGroups) {
        markIncomplete('definitionGroups');
        continue;
      }
      definitionGroups.push({
        terms: group.terms,
        definitions: group.definitions,
        order: observationOrder++,
        ambiguous: group.ambiguous,
      });
    }
  };

  // Walk the selected region for structural stats, text, and DOM-ordered sections.
  const walkRegion = (
    node: P5Node,
    depth: number,
    insideList: boolean,
    insideTable: boolean,
    insideParagraph: boolean,
    insideHeading: boolean
  ): void => {
    if (depth > LIMITS.maxDepth) {
      markIncomplete('headings', 'paragraphs', 'sections', 'disclosures', 'definitionGroups', 'text');
      return;
    }
    if (node.tagName && (SKIP_TAGS.has(node.tagName) || NON_CONTENT.has(node.tagName))) return;

    let nextInsideList = insideList;
    let nextInsideTable = insideTable;
    let nextInsideParagraph = insideParagraph;
    let nextInsideHeading = insideHeading;

    if (node.tagName === 'p') {
      paragraphCount += 1;
      const rawText = normalize(collectText(node));
      const pWords = rawText === '' ? 0 : rawText.split(' ').filter(Boolean).length;
      if (paragraphs.length < LIMITS.paragraphs) {
        paragraphs.push({
          fingerprint: fingerprint(rawText.toLowerCase()),
          snippet: rawText.slice(0, LIMITS.paragraphSnippet),
          wordCount: pWords,
          order: paragraphs.length,
          extractionMethod: 'content-region',
        });
      } else {
        markIncomplete('paragraphs');
      }
      if (currentSection !== null && !insideHeading && !insideParagraph) {
        currentSection.paragraphCount += 1;
        if (currentSection.leadParagraphSnippet === null && rawText !== '') {
          currentSection.leadParagraphSnippet = rawText.slice(0, LIMITS.paragraphSnippet);
          currentSection.leadParagraphWordCount = pWords;
        }
      }
      nextInsideParagraph = true;
    } else if (node.tagName === 'ul' || node.tagName === 'ol') {
      listCount += 1;
      if (currentSection !== null && !insideHeading && !insideList) {
        currentSection.listCount += 1;
      }
      nextInsideList = true;
    } else if (node.tagName === 'li') {
      listItemCount += 1;
    } else if (node.tagName === 'table') {
      tableCount += 1;
      if (currentSection !== null && !insideHeading && !insideTable) {
        currentSection.tableCount += 1;
      }
      nextInsideTable = true;
    } else if (node.tagName && /^h[1-6]$/.test(node.tagName)) {
      const level = Number(node.tagName[1]);
      const headingText = normalize(collectText(node));
      if (headings.length < LIMITS.headings) {
        headings.push({ level, text: headingText });
      } else {
        markIncomplete('headings');
      }
      if (mutableSections.length < LIMITS.sections) {
        currentSection = {
          order: mutableSections.length,
          headingLevel: level,
          headingText: headingText.slice(0, LIMITS.sectionHeading),
          paragraphCount: 0,
          listCount: 0,
          tableCount: 0,
          leadParagraphSnippet: null,
          leadParagraphWordCount: 0,
          textParts: [],
        };
        mutableSections.push(currentSection);
      } else {
        markIncomplete('sections');
        currentSection = null;
      }
      nextInsideHeading = true;
    } else if (node.tagName === 'details') {
      addDisclosure(node);
    } else if (node.tagName === 'dl') {
      addDefinitionGroups(node);
    }

    if (node.nodeName === '#text' && node.value) {
      const value = node.value;
      if (textBudget + value.length <= LIMITS.textBytes) {
        textParts.push(value);
        textBudget += value.length;
        if (currentSection !== null && !insideHeading) {
          currentSection.textParts.push(value);
        }
      } else {
        // Only the shared text stream is affected here; section word counts are
        // derived from it and are reconciled after the walk below.
        markIncomplete('text');
      }
    }

    if (node.childNodes) {
      for (const child of node.childNodes) {
        walkRegion(
          child,
          depth + 1,
          nextInsideList,
          nextInsideTable,
          nextInsideParagraph,
          nextInsideHeading
        );
      }
    }
  };
  if (region) walkRegion(region, 0, false, false, false, false);

  // Section word counts come from the shared text stream, so exhausted text
  // can undercount sections even though their headings/blocks were captured.
  // With no sections there is nothing to undercount.
  if (!completeness.text && mutableSections.length > 0) completeness.sections = false;

  const sections: ContentSectionSummary[] = mutableSections.map((s) => ({
    order: s.order,
    headingLevel: s.headingLevel,
    headingText: s.headingText,
    paragraphCount: s.paragraphCount,
    listCount: s.listCount,
    tableCount: s.tableCount,
    wordCount: normalize(s.textParts.join(' ')).split(' ').filter((w) => w !== '').length,
    leadParagraphSnippet: s.leadParagraphSnippet,
    leadParagraphWordCount: s.leadParagraphWordCount,
    hasFollowingContent: s.paragraphCount > 0 || s.listCount > 0 || s.tableCount > 0,
  }));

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
        markIncomplete('images');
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
    sections,
    disclosures,
    definitionGroups,
    extractionComplete,
    extractionCompleteness: completeness,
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
