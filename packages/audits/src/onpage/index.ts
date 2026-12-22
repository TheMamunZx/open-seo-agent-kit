/**
 * On-page SEO & content analysis rules (Phase 4A).
 *
 * Each rule is a SiteRule that iterates the shared CrawlResult. No rule fetches
 * a page. Findings use distinct module identifiers (onpage-content,
 * onpage-images, onpage-links) and never duplicate Technical SEO rules.
 *
 * Word count is an observation, not a quality verdict. No universal minimum.
 * No AI-content, plagiarism, grammar, originality or keyword-density scoring.
 */

import type { Finding } from '@open-seo-agent-kit/core';
import type { ContentSignals, CrawlPageResult } from '@open-seo-agent-kit/crawler';
import { makeFinding } from '../technical/finding.js';
import type { RuleContext, SiteRule } from '../technical/rule-context.js';
import { syntheticPage } from '../technical/site-rules/util.js';
import { EDITORIAL_SITE_RULES } from './editorial.js';
import { CONTENT_QUALITY_SITE_RULES } from './content-quality.js';

const MODULE_CONTENT = 'onpage-content';
const MODULE_IMAGES = 'onpage-images';
const MODULE_LINKS = 'onpage-links';

const GENERIC_ANCHORS = new Set([
  'click here',
  'here',
  'read more',
  'more',
  'learn more',
  'this link',
  'link',
  'this',
  'details',
]);

function htmlPages(ctx: RuleContext): CrawlPageResult[] {
  return ctx.crawl.pages.filter((p) => p.crawlStatus === 'fetched' && p.contentSignals !== undefined);
}

/* ------------------------- content structure ------------------------- */

export const contentStructureRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];
  for (const page of htmlPages(ctx)) {
    const c = page.contentSignals as ContentSignals;

    // Region observation (never claim body fallback is confirmed main content).
    if (c.regionSelectionMethod === 'body-fallback') {
      findings.push(
        makeFinding({
          module: MODULE_CONTENT,
          rule: 'content-region-body-fallback',
          title: 'No semantic main content region; body used as fallback',
          description:
            'No <main>, <article>, or role="main" was found. <body> was used as a fallback region — this is NOT confirmed main content.',
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: `region=body; candidates=${c.regionCount}`,
          recommendation: 'Wrap primary content in a <main> element.',
        })
      );
    } else {
      findings.push(
        makeFinding({
          module: MODULE_CONTENT,
          rule: 'content-region-semantic',
          title: `Semantic content region selected (<${c.contentRegion}>)`,
          description: `Main content region selected via ${c.regionSelectionMethod}.`,
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: `region=${c.contentRegion}; method=${c.regionSelectionMethod}; candidates=${c.regionCount}`,
          recommendation: 'No action required.',
        })
      );
      if (c.regionCount > 1) {
        findings.push(
          makeFinding({
            module: MODULE_CONTENT,
            rule: 'content-region-ambiguous',
            title: 'Multiple semantic content regions',
            description: `${c.regionCount} candidate regions were found; a deterministic selection was applied (${c.regionSelectionMethod}).`,
            severity: 'info',
            impact: 'low',
            page,
            evidenceContent: `candidates=${c.regionCount}`,
            recommendation: 'Ensure the selected region is the intended primary content.',
          })
        );
      }
    }

    // Word count: observation only, not a quality verdict.
    findings.push(
      makeFinding({
        module: MODULE_CONTENT,
        rule: 'content-word-count',
        title: `Word count: ${c.wordCount}`,
        description:
          'Observed word count in the selected region. This is not a quality verdict; different page types need different lengths.',
        severity: 'info',
        impact: 'low',
        page,
        evidenceContent: `words=${c.wordCount}; paragraphs=${c.paragraphCount}; lists=${c.listCount}; listItems=${c.listItemCount}; tables=${c.tableCount}`,
        recommendation: 'No universal minimum word count applies.',
      })
    );

    if (!c.extractionComplete) {
      findings.push(
        makeFinding({
          module: MODULE_CONTENT,
          rule: 'content-extraction-incomplete',
          title: 'Content extraction incomplete',
          description: 'An extraction limit was reached; counts may be lower bounds.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: 'Content extraction limits were reached (headings/images/text).',
          },
          recommendation: 'Raise limits if complete analysis is required.',
        })
      );
    }
  }
  return findings;
};

/* --------------------------- heading quality ------------------------- */

export const headingQualityRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];
  for (const page of htmlPages(ctx)) {
    const headings = (page.contentSignals as ContentSignals).headings;

    const empty = headings.filter((h) => h.text === '');
    const h1Count = headings.filter((h) => h.level === 1).length;

    // Informational level jumps.
    const jumps: string[] = [];
    for (let i = 1; i < headings.length; i++) {
      if (headings[i]!.level - headings[i - 1]!.level > 1) {
        jumps.push(`H${headings[i - 1]!.level}→H${headings[i]!.level}`);
      }
    }

    if (empty.length > 0) {
      findings.push(
        makeFinding({
          module: MODULE_CONTENT,
          rule: 'heading-empty',
          title: `${empty.length} empty heading(s)`,
          description: 'One or more headings have no text content.',
          severity: 'low',
          impact: 'low',
          page,
          evidenceContent: `levels=${empty.map((h) => `H${h.level}`).join(',')}`,
          recommendation: 'Give each heading meaningful text or remove it.',
        })
      );
    }

    if (jumps.length > 0) {
      findings.push(
        makeFinding({
          module: MODULE_CONTENT,
          rule: 'heading-level-jump',
          title: 'Heading level jumps (informational)',
          description: 'Heading levels skip a level. This is a structural observation, not a confirmed error.',
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: jumps.join(', '),
          recommendation: 'Use a logical heading order for readability; no fixed count is required.',
        })
      );
    }

    if (h1Count > 1) {
      findings.push(
        makeFinding({
          module: MODULE_CONTENT,
          rule: 'heading-multiple-h1',
          title: `${h1Count} H1 elements (informational)`,
          description: 'Multiple H1 elements are valid in HTML5 and are NOT treated as an SEO violation.',
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: `h1Count=${h1Count}`,
          recommendation: 'No action required.',
        })
      );
    }
  }
  return findings;
};

/* ----------------------------- image alt ----------------------------- */

export const imageAltRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];
  for (const page of htmlPages(ctx)) {
    const images = (page.contentSignals as ContentSignals).images;

    const missing = images.filter((i) => !i.altPresent);
    const empty = images.filter((i) => i.altPresent && i.alt === '');

    if (missing.length > 0) {
      findings.push(
        makeFinding({
          module: MODULE_IMAGES,
          rule: 'image-missing-alt',
          title: `${missing.length} image(s) missing alt attribute`,
          description:
            'Images without an alt attribute. For potentially meaningful images add descriptive alt text; decorative images may use alt="".',
          severity: 'low',
          impact: 'low',
          page,
          evidenceContent: missing
            .slice(0, 5)
            .map((i) => i.src ?? '(no src)')
            .join(', '),
          recommendation: 'Add an alt attribute: meaningful text for content images, alt="" for decorative ones.',
        })
      );
    }

    if (empty.length > 0) {
      // Empty alt is commonly intentional for decorative images → info only.
      findings.push(
        makeFinding({
          module: MODULE_IMAGES,
          rule: 'image-empty-alt',
          title: `${empty.length} image(s) with empty alt (decorative)`,
          description:
            'alt="" is valid and often intentional for decorative images. It is NOT flagged as missing.',
          severity: 'info',
          impact: 'low',
          page,
          evidenceContent: empty
            .slice(0, 5)
            .map((i) => i.src ?? '(no src)')
            .join(', '),
          recommendation: 'No action if truly decorative.',
        })
      );
    }
  }
  return findings;
};

/* ----------------------------- link text ----------------------------- */

export const linkTextRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];
  for (const page of ctx.crawl.pages.filter((p) => p.crawlStatus === 'fetched')) {
    const links = page.links ?? [];

    const accessibleName = (l: { anchorText?: string; ariaLabel?: string; imageAlt?: string }): string =>
      (l.ariaLabel ?? '').trim() || (l.anchorText ?? '').trim() || (l.imageAlt ?? '').trim();

    const empty = links.filter((l) => accessibleName(l) === '');
    const generic = links.filter((l) => {
      const name = accessibleName(l).toLowerCase();
      return name !== '' && GENERIC_ANCHORS.has(name);
    });

    if (empty.length > 0) {
      findings.push(
        makeFinding({
          module: MODULE_LINKS,
          rule: 'link-empty-text',
          title: `${empty.length} link(s) with no accessible name`,
          description: 'Links have no anchor text, aria-label, or image alt to name them.',
          severity: 'low',
          impact: 'low',
          page,
          evidenceContent: empty
            .slice(0, 5)
            .map((l) => l.targetUrl)
            .join(', '),
          recommendation: 'Provide visible link text, aria-label, or meaningful image alt.',
        })
      );
    }

    if (generic.length > 0) {
      findings.push(
        makeFinding({
          module: MODULE_LINKS,
          rule: 'link-generic-text',
          title: `${generic.length} link(s) with generic anchor text`,
          description:
            'Generic anchors like "click here" or "read more" reduce link context. This is not a confirmed ranking penalty.',
          severity: 'low',
          impact: 'low',
          page,
          evidenceContent: generic
            .slice(0, 5)
            .map((l) => `"${accessibleName(l)}" → ${l.targetUrl}`)
            .join(', '),
          recommendation: 'Use descriptive anchor text that reflects the destination.',
        })
      );
    }

    if (page.linksComplete === false) {
      findings.push(
        makeFinding({
          module: MODULE_LINKS,
          rule: 'link-text-incomplete',
          title: 'Link text analysis truncated',
          description: 'Link extraction hit the per-page limit; link text findings may be incomplete.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: 'Per-page link extraction limit reached.',
          },
          recommendation: 'Raise the link limit if complete coverage is required.',
        })
      );
    }
  }
  return findings;
};

/** All on-page rules in deterministic order. */
export const ONPAGE_SITE_RULES: readonly SiteRule[] = [
  contentStructureRule,
  headingQualityRule,
  imageAltRule,
  linkTextRule,
  ...EDITORIAL_SITE_RULES,
  ...CONTENT_QUALITY_SITE_RULES,
];

export {
  authorshipRule,
  publisherTransparencyRule,
  sourceAttributionRule,
  publicationDatesRule,
  EDITORIAL_SITE_RULES,
} from './editorial.js';

export {
  contentIntegrityRule,
  contentRepetitionRule,
  contentParagraphStructureRule,
  CONTENT_QUALITY_SITE_RULES,
} from './content-quality.js';
