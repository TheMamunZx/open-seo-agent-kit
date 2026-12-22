/**
 * GEO rule: structural content extractability observations.
 *
 * Uses only actual ContentSignals extracted from static HTML during the crawl.
 * - Treats body-fallback as body extraction, NOT confirmed semantic main content.
 * - Does not claim these signals predict AI citations, rankings, or model extraction.
 */

import type { Finding } from '@open-seo-agent-kit/core';
import { incompleteContentSignals } from '../../content-completeness.js';
import { makeFinding } from '../../technical/finding.js';
import type { RuleContext, SiteRule } from '../../technical/rule-context.js';

const GEO_MODULE_ID = 'geo';
const RULE_ID = 'geo-content-extractability';

export const contentExtractabilityRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];

  for (const page of ctx.crawl.pages) {
    if (page.crawlStatus !== 'fetched') {
      findings.push(
        makeFinding({
          module: GEO_MODULE_ID,
          rule: RULE_ID,
          title: 'Content extractability not measured (page not fetched)',
          description:
            `This page has crawlStatus="${page.crawlStatus}", so static HTML content signals could not be extracted. ` +
            'These observations do not predict AI citations, rankings, or model extraction behavior.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: `Page was not fetched (crawlStatus: ${page.crawlStatus}).`,
          },
          recommendation: 'Ensure the page is crawlable and returns HTTP 2xx HTML if extractability inspection is needed.',
          suffix: 'unfetched',
        })
      );
      continue;
    }

    const c = page.contentSignals;
    if (c === undefined) {
      findings.push(
        makeFinding({
          module: GEO_MODULE_ID,
          rule: RULE_ID,
          title: 'Content extractability not measured (missing signals)',
          description:
            'No ContentSignals were available for this fetched page (for example, a non-HTML response or skipped content extraction). ' +
            'These observations do not predict AI citations, rankings, or model extraction behavior.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: 'Content signals were not extracted for this fetched page.',
          },
          recommendation: 'Ensure the page is served as HTML if structural extraction inspection is needed.',
          suffix: 'signals-missing',
        })
      );
      continue;
    }

    const headingCount = c.headings.length;
    const h1Count = c.headings.filter((h) => h.level === 1).length;
    const isBodyFallback = c.regionSelectionMethod === 'body-fallback';

    const regionNote = isBodyFallback
      ? 'No <main>, <article>, or role="main" region was found; <body> was used as a fallback and is NOT confirmed semantic main content.'
      : `Selected semantic region <${c.contentRegion}> via "${c.regionSelectionMethod}" (candidate regions: ${c.regionCount}).`;

    // Only the evidence this rule consumes can invalidate its measurement.
    // An unrelated image cap must not suppress heading/paragraph/text evidence.
    const incomplete = incompleteContentSignals(c, ['headings', 'paragraphs', 'text']);
    if (incomplete.length > 0) {
      findings.push(
        makeFinding({
          module: GEO_MODULE_ID,
          rule: RULE_ID,
          title: 'Content extractability not fully measured (extraction incomplete)',
          description:
            `Extraction of the heading, paragraph, or text evidence used here was incomplete ` +
            `(${incomplete.join(', ')}); counts may be lower bounds. Partial observations: ` +
            `contentRegion=${c.contentRegion}, regionSelectionMethod=${c.regionSelectionMethod}, regionCount=${c.regionCount}, ` +
            `headings=${headingCount}, h1Count=${h1Count}, wordCount=${c.wordCount}, paragraphCount=${c.paragraphCount}. ` +
            `${regionNote} Static HTML only; these signals do not predict AI citations, rankings, or model extraction.`,
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: 'Content extraction limits were reached; counts may be lower bounds.',
          },
          recommendation: 'Raise extraction limits if complete structural counts are required.',
          suffix: 'incomplete',
        })
      );
      continue;
    }

    const evidenceContent =
      `contentRegion=${c.contentRegion}; regionSelectionMethod=${c.regionSelectionMethod}; ` +
      `regionCount=${c.regionCount}; headings=${headingCount}; h1Count=${h1Count}; ` +
      `wordCount=${c.wordCount}; paragraphCount=${c.paragraphCount}`;

    findings.push(
      makeFinding({
        module: GEO_MODULE_ID,
        rule: RULE_ID,
        title: isBodyFallback
          ? 'Content extracted via body fallback (not confirmed semantic main content)'
          : `Content extracted from semantic region (<${c.contentRegion}>)`,
        description:
          `${regionNote} Observed static HTML counts: ${headingCount} heading(s) (${h1Count} H1), ${c.wordCount} word(s), and ${c.paragraphCount} paragraph(s). ` +
          'Client-side rendered content is not observed. These structural signals do NOT predict AI citations, rankings, or actual model extraction.',
        severity: 'info',
        impact: 'low',
        page,
        measurementState: {
          kind: 'measured',
          evidence: {
            content: evidenceContent,
            sourceUrl: page.finalUrl,
            retrievedAt: c.retrievedAt,
          },
        },
        recommendation: isBodyFallback
          ? 'Consider wrapping primary content in a semantic <main> or <article> element.'
          : 'No action required for region selection.',
        suffix: isBodyFallback ? 'body-fallback' : 'semantic-region',
      })
    );
  }

  return findings;
};
