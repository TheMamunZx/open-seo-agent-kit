/**
 * People-first content diagnostics (Phase 4B.2).
 *
 * These report OBSERVABLE text/structure signals only. They never decide
 * whether content satisfies intent, shows first-hand experience, is accurate,
 * comprehensive, original, trustworthy, or human/AI-written. No content
 * quality, originality, AI-detection, people-first or E-E-A-T score is made.
 */

import type { Finding } from '@open-seo-agent-kit/core';
import type { ContentSignals, CrawlPageResult } from '@open-seo-agent-kit/crawler';
import { makeFinding } from '../technical/finding.js';
import type { RuleContext, SiteRule } from '../technical/rule-context.js';
import { syntheticPage } from '../technical/site-rules/util.js';

const MOD_INTEGRITY = 'onpage-content-integrity';
const MOD_REPETITION = 'onpage-content-repetition';
const MOD_STRUCTURE = 'onpage-content-structure';

const htmlPages = (ctx: RuleContext): CrawlPageResult[] =>
  ctx.crawl.pages.filter((p) => p.crawlStatus === 'fetched' && p.contentSignals !== undefined);

const content = (p: CrawlPageResult): ContentSignals => p.contentSignals as ContentSignals;

/** Minimum normalized characters for cross-page comparison. */
const MIN_REPEAT_CHARS = 80;
/** Long-paragraph threshold (words) — informational only. */
const LONG_PARAGRAPH_WORDS = 150;

interface PlaceholderPattern {
  readonly id: string;
  readonly test: RegExp;
  readonly label: string;
}

const PLACEHOLDER_PATTERNS: readonly PlaceholderPattern[] = [
  { id: 'placeholder-lorem-ipsum', test: /lorem ipsum/i, label: 'Lorem ipsum' },
  { id: 'placeholder-todo', test: /\btodo\b/i, label: 'TODO' },
  { id: 'placeholder-tbd', test: /\btbd\b/i, label: 'TBD' },
  { id: 'placeholder-insert-text', test: /insert (your )?text here/i, label: 'Insert text here' },
  { id: 'placeholder-replace-text', test: /replace this text/i, label: 'Replace this text' },
  { id: 'placeholder-sample', test: /sample placeholder text/i, label: 'Sample placeholder text' },
  { id: 'placeholder-template-instruction', test: /\[(your|insert) [^\]]*here\]/i, label: 'Template instruction' },
];

/* ------------------------------ integrity ------------------------------ */

export const contentIntegrityRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];

  for (const page of htmlPages(ctx)) {
    const c = content(page);

    const paras = c.paragraphs ?? [];
    // Effectively empty selected region (JS may render content later).
    if (c.wordCount === 0 && paras.every((p) => p.snippet === '')) {
      findings.push(
        makeFinding({
          module: MOD_INTEGRITY,
          rule: 'content-region-empty',
          title: 'Selected content region is empty',
          description:
            'No text was extractable from the selected region. This may be client-rendered content (not observed) rather than truly empty.',
          severity: 'low',
          impact: 'low',
          page,
          evidenceContent: `region=${c.contentRegion}; method=${c.regionSelectionMethod}; words=0`,
          recommendation: 'Ensure primary content is server-rendered if it should be crawlable.',
        })
      );
    }

    // Conservative placeholder detection over paragraph snippets and headings.
    const corpus: Array<{ text: string; where: string }> = [
      ...paras.map((p, i) => ({ text: p.snippet, where: `paragraph#${i}` })),
      ...c.headings.map((h, i) => ({ text: h.text, where: `heading#${i}` })),
    ];

    for (const pattern of PLACEHOLDER_PATTERNS) {
      const match = corpus.find((entry) => pattern.test.test(entry.text));
      if (!match) continue;
      const excerpt = match.text.slice(0, 160);
      findings.push(
        makeFinding({
          module: MOD_INTEGRITY,
          rule: pattern.id,
          title: `Placeholder text observed: ${pattern.label}`,
          description:
            'Explicit placeholder/template text was observed. This may be a legitimate tutorial example or quoted instruction; it is NOT AI-generation detection and does not prove the page is spam.',
          severity: pattern.id === 'placeholder-lorem-ipsum' ? 'info' : 'low',
          impact: 'low',
          page,
          measurementState: {
            kind: 'estimated',
            method: `explicit pattern match (${pattern.label}) at ${match.where}`,
          },
          evidenceContent: excerpt,
          recommendation: 'Replace placeholder text with final content if this is a production page.',
        })
      );
    }

    if (!c.extractionComplete) {
      findings.push(
        makeFinding({
          module: MOD_INTEGRITY,
          rule: 'paragraph-extraction-incomplete',
          title: 'Paragraph extraction incomplete',
          description: 'Limits were reached; paragraph observations may not cover the full content.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: { kind: 'notMeasured', reason: 'Paragraph/observation limits reached.' },
          recommendation: 'Raise limits if complete coverage is required.',
        })
      );
    }
  }

  return findings;
};

/* ----------------------------- repetition ----------------------------- */

export const contentRepetitionRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];

  const clusters = new Map<string, { pages: Set<string>; snippet: string; words: number }>();
  for (const page of htmlPages(ctx)) {
    for (const p of content(page).paragraphs ?? []) {
      if (p.snippet.length < MIN_REPEAT_CHARS) continue; // ignore short boilerplate
      const existing = clusters.get(p.fingerprint);
      if (existing) {
        existing.pages.add(page.finalUrl);
      } else {
        clusters.set(p.fingerprint, { pages: new Set([page.finalUrl]), snippet: p.snippet, words: p.wordCount });
      }
    }
  }

  // Deterministic ordering.
  for (const fp of [...clusters.keys()].sort()) {
    const cluster = clusters.get(fp)!;
    if (cluster.pages.size < 3) continue; // require >= 3 distinct pages
    const pages = [...cluster.pages].sort();
    // Use the versioned SHA-256 fingerprint directly (no second weak hash).
    const clusterId = `repeated-paragraph:${fp}`;
    findings.push(
      makeFinding({
        module: MOD_REPETITION,
        rule: 'repeated-paragraph-cluster',
        title: 'Repeated paragraph across multiple pages',
        description:
          'The same substantial paragraph appears on 3+ pages. This is a repeated-content OBSERVATION, not a duplicate-content penalty. It does not prove plagiarism or scaled content abuse; legal disclaimers or standard instructions may legitimately repeat. Originality is NOT verified.',
        severity: 'info',
        impact: 'low',
        page: syntheticPage(pages[0]!),
        url: pages[0]!,
        evidenceContent: `snippet: "${cluster.snippet.slice(0, 160)}"; words=${cluster.words}; pages(${pages.length}): ${pages.slice(0, 10).join(', ')}`,
        recommendation: 'Review whether the repeated paragraph is intentional boilerplate.',
        suffix: clusterId,
      })
    );
  }

  const incomplete = htmlPages(ctx).some((p) => !content(p).extractionComplete);
  if (incomplete) {
    findings.push(
      makeFinding({
        module: MOD_REPETITION,
        rule: 'repetition-incomplete',
        title: 'Repeated-content analysis may be incomplete',
        description: 'At least one page had truncated paragraph extraction, so some repetition may be missed.',
        severity: 'info',
        impact: 'low',
        page: syntheticPage(ctx.crawl.startUrl),
        measurementState: { kind: 'notMeasured', reason: 'Paragraph extraction was truncated on at least one page.' },
        recommendation: 'Raise extraction limits for complete coverage.',
      })
    );
  }

  return findings;
};

/* ------------------------------ structure ------------------------------ */

/** Very conservative sentence estimate from bounded snippets. */
function estimateSentences(text: string): number {
  const matches = text.match(/[.!?](\s|$)/g);
  return matches ? matches.length : 0;
}

export const contentParagraphStructureRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];

  for (const page of htmlPages(ctx)) {
    const c = content(page);
    const paras = c.paragraphs ?? [];
    const paragraphWords = paras.map((p) => p.wordCount);
    const total = paragraphWords.reduce((a, b) => a + b, 0);
    const avg = paras.length > 0 ? Math.round(total / paras.length) : 0;
    const longParagraphs = paras.filter((p) => p.wordCount >= LONG_PARAGRAPH_WORDS);

    findings.push(
      makeFinding({
        module: MOD_STRUCTURE,
        rule: 'content-paragraph-stats',
        title: `Paragraph statistics (${paras.length} paragraphs)`,
        description: 'Observable paragraph distribution. Word count is an observation, not a quality verdict.',
        severity: 'info',
        impact: 'low',
        page,
        evidenceContent: `paragraphs=${paras.length}; avgWords=${avg}; longParagraphs=${longParagraphs.length}`,
        recommendation: 'No universal structure is required.',
      })
    );

    if (longParagraphs.length > 0) {
      findings.push(
        makeFinding({
          module: MOD_STRUCTURE,
          rule: 'content-long-paragraph',
          title: `${longParagraphs.length} long paragraph(s)`,
          description: `Paragraphs with >= ${LONG_PARAGRAPH_WORDS} words were observed. This is not a ranking violation; readability is contextual.`,
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: longParagraphs.slice(0, 3).map((p) => p.snippet.slice(0, 80)).join(' | '),
          recommendation: 'Consider breaking very long paragraphs for readability where appropriate.',
        })
      );
    }

    // Sentence counting is language-dependent and conservative.
    const lang = page.documentSignals?.lang ?? null;
    const languageSupported = lang !== null && lang.toLowerCase().startsWith('en');
    if (!languageSupported) {
      findings.push(
        makeFinding({
          module: MOD_STRUCTURE,
          rule: 'content-sentence-count',
          title: 'Sentence count not measured',
          description: `Sentence boundary detection is only attempted for English (detected lang: ${lang ?? 'unknown'}). It is not attempted for other languages.`,
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: 'Sentence segmentation is language-dependent; only English is supported.',
          },
          recommendation: 'No action; this is a language limitation.',
        })
      );
    } else if (!c.extractionComplete) {
      findings.push(
        makeFinding({
          module: MOD_STRUCTURE,
          rule: 'content-sentence-count',
          title: 'Sentence count not measured',
          description: 'Content extraction was truncated, so a sentence count would be incomplete.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: { kind: 'notMeasured', reason: 'Truncated extraction.' },
          recommendation: 'Raise limits for a complete count.',
        })
      );
    } else {
      const sentences = paras.reduce((sum, p) => sum + estimateSentences(p.snippet), 0);
      findings.push(
        makeFinding({
          module: MOD_STRUCTURE,
          rule: 'content-sentence-count',
          title: `Estimated sentence count: ${sentences}`,
          description: 'Conservative estimate from bounded paragraph snippets (English punctuation heuristic).',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: { kind: 'estimated', method: 'English punctuation-based sentence estimate' },
          recommendation: 'No action; informational.',
        })
      );
    }
  }

  return findings;
};

/** All content-quality rules in deterministic order. */
export const CONTENT_QUALITY_SITE_RULES: readonly SiteRule[] = [
  contentIntegrityRule,
  contentRepetitionRule,
  contentParagraphStructureRule,
];
