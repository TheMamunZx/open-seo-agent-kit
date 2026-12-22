/**
 * AEO rule: objective direct-answer section structure observations.
 *
 * Measures DOM-ordered heading-to-content structure (sections, lead paragraphs,
 * lists, tables, and heading-only sections) inside the selected content region.
 * - No arbitrary universal word-count minimum or score.
 * - Never claims structural signals predict featured snippets, AI citations,
 *   answer rankings, or answer quality.
 */

import type { Finding } from '@open-seo-agent-kit/core';
import { isContentSignalComplete } from '../../content-completeness.js';
import { makeFinding } from '../../technical/finding.js';
import type { RuleContext, SiteRule } from '../../technical/rule-context.js';

const AEO_MODULE_ID = 'aeo';
const RULE_ID = 'aeo-direct-answer-structure';

export const directAnswerStructureRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];

  for (const page of ctx.crawl.pages) {
    if (page.crawlStatus !== 'fetched') {
      findings.push(
        makeFinding({
          module: AEO_MODULE_ID,
          rule: RULE_ID,
          title: 'Direct-answer structure not measured (page not fetched)',
          description:
            `This page has crawlStatus="${page.crawlStatus}", so section-level direct-answer structure could not be observed.`,
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: `Page was not fetched (crawlStatus: ${page.crawlStatus}).`,
          },
          recommendation: 'Ensure the page is crawlable HTML if section structure inspection is required.',
          suffix: 'unfetched',
        })
      );
      continue;
    }

    const c = page.contentSignals;
    if (c === undefined) {
      findings.push(
        makeFinding({
          module: AEO_MODULE_ID,
          rule: RULE_ID,
          title: 'Direct-answer structure not measured (missing content signals)',
          description:
            'No ContentSignals were available for this fetched page, so direct-answer structure could not be evaluated.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: 'Content signals were not extracted for this fetched page.',
          },
          recommendation: 'Ensure the page is served as HTML if section structure inspection is required.',
          suffix: 'signals-missing',
        })
      );
      continue;
    }

    const sectionsAvailable = c.sections !== undefined;
    if (!sectionsAvailable) {
      findings.push(
        makeFinding({
          module: AEO_MODULE_ID,
          rule: RULE_ID,
          title: 'Direct-answer structure not measured (missing section order)',
          description:
            'DOM-ordered section summaries (ContentSignals.sections) were not present, so section-level answer structure could not be evaluated.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: 'DOM-ordered ContentSignals.sections were not collected.',
          },
          recommendation: 'Enable section extraction to inspect direct-answer structure.',
          suffix: 'sections-missing',
        })
      );
    }

    const sections = c.sections ?? [];
    const disclosures = c.disclosures ?? [];
    const definitionGroups = c.definitionGroups ?? [];
    // Section structure and disclosure/definition formats are measured independently.
    const sectionEvidenceComplete =
      sectionsAvailable &&
      isContentSignalComplete(c, 'sections') &&
      isContentSignalComplete(c, 'headings');
    const formatsEvidenceComplete =
      isContentSignalComplete(c, 'disclosures') &&
      isContentSignalComplete(c, 'definitionGroups');

    if (sectionsAvailable && !sectionEvidenceComplete) {
      findings.push(
        makeFinding({
          module: AEO_MODULE_ID,
          rule: RULE_ID,
          title: 'Direct-answer structure not fully measured (extraction incomplete)',
          description:
            'Heading or section extraction limits were reached, so section, lead-paragraph, list, and table counts may be lower bounds. ' +
            `Partial observations: sections=${sections.length}, paragraphs=${c.paragraphCount}, lists=${c.listCount}, tables=${c.tableCount}.`,
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: 'Heading or section extraction limits were reached; structural counts may be lower bounds.',
          },
          recommendation: 'Raise heading/section extraction limits if complete structural inspection is required.',
          suffix: 'incomplete',
        })
      );
    }

    if (
      !formatsEvidenceComplete &&
      (disclosures.length > 0 ||
        definitionGroups.length > 0 ||
        c.extractionCompleteness?.disclosures === false ||
        c.extractionCompleteness?.definitionGroups === false)
    ) {
      findings.push(
        makeFinding({
          module: AEO_MODULE_ID,
          rule: RULE_ID,
          title: 'Disclosure and definition answer formats not fully measured (extraction incomplete)',
          description:
            'Disclosure or definition-group extraction limits were reached, so disclosure and definition counts may be lower bounds. ' +
            'No section-structure claim is made by this finding.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: 'Disclosure or definition-group extraction limits were reached; format counts may be partial.',
          },
          recommendation: 'Raise disclosure/definition limits if complete answer-format inspection is required.',
          suffix: 'formats-incomplete',
        })
      );
    }

    const collapsedDisclosures = disclosures.filter((d) => !d.hasOpenAttribute).length;
    const disclosuresWithAnswer = disclosures.filter((d) => d.answerSnippet !== null).length;
    const sectionsWithContent = sections.filter((s) => s.hasFollowingContent).length;
    const headingOnly = sections.filter((s) => !s.hasFollowingContent);
    const withLeadParagraph = sections.filter((s) => s.leadParagraphSnippet !== null).length;
    const withLists = sections.filter((s) => s.listCount > 0).length;
    const withTables = sections.filter((s) => s.tableCount > 0).length;
    const formatsNote = formatsEvidenceComplete
      ? `Additional answer formats: ${disclosures.length} <details>/<summary> disclosure(s) (${collapsedDisclosures} without an \`open\` attribute, ${disclosuresWithAnswer} with a bounded answer snippet), ` +
        `${definitionGroups.length} <dl> definition group(s). `
      : 'Additional answer formats were not measured (disclosure or definition extraction incomplete). ';
    const formatsEvidence = formatsEvidenceComplete
      ? `disclosures=${disclosures.length}; collapsedDisclosures=${collapsedDisclosures}; ` +
        `disclosuresWithAnswer=${disclosuresWithAnswer}; definitionGroups=${definitionGroups.length}; `
      : 'formats=notMeasured; ';

    const regionNote =
      c.regionSelectionMethod === 'body-fallback'
        ? ' <body> was used as a fallback and is NOT confirmed semantic main content.'
        : ` Selected semantic region: <${c.contentRegion}> (${c.regionSelectionMethod}).`;

    const perSectionSummary = sections
      .slice(0, 10)
      .map(
        (s) =>
          `H${s.headingLevel}(p=${s.paragraphCount},l=${s.listCount},t=${s.tableCount},lead=${s.leadParagraphSnippet !== null})`
      )
      .join(' | ');

    if (sectionEvidenceComplete) {
      findings.push(
        makeFinding({
          module: AEO_MODULE_ID,
          rule: RULE_ID,
          title: `Direct-answer section structure observed (${sections.length} section(s))`,
          description:
            `Observed ${sections.length} heading section(s): ${sectionsWithContent} with following content, ` +
            `${withLeadParagraph} with a non-empty lead paragraph, ${withLists} containing list(s), ${withTables} containing table(s), ` +
            `and ${headingOnly.length} heading-only section(s). ` +
            formatsNote +
            `Region totals: ${c.paragraphCount} paragraph(s), ${c.listCount} list(s), ${c.tableCount} table(s).` +
            regionNote +
            ' No universal word-count threshold applies. These structural signals do NOT predict featured snippets, AI citations, answer rankings, or answer quality.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'measured',
            evidence: {
              content:
                `sections=${sections.length}; withFollowingContent=${sectionsWithContent}; ` +
                `headingOnly=${headingOnly.length}; withLeadParagraph=${withLeadParagraph}; ` +
                `sectionsWithLists=${withLists}; sectionsWithTables=${withTables}; ` +
                formatsEvidence +
                `totalParagraphs=${c.paragraphCount}; totalLists=${c.listCount}; totalTables=${c.tableCount}` +
                (perSectionSummary !== '' ? `; sample=${perSectionSummary}` : ''),
              sourceUrl: page.finalUrl,
              retrievedAt: c.retrievedAt,
            },
          },
          recommendation: 'No universal section layout is required; ensure key answers are clearly structured in HTML where helpful.',
          suffix: 'summary',
        })
      );
    }

    if (formatsEvidenceComplete && (disclosures.length > 0 || definitionGroups.length > 0)) {
      const sample = [
        ...disclosures.slice(0, 5).map((d) =>
          `details(summary="${(d.summaryText ?? '').slice(0, 60)}",open=${d.hasOpenAttribute})`
        ),
        ...definitionGroups.slice(0, 5).map((g) =>
          `dl(terms=${g.terms.length},defs=${g.definitions.length},ambiguous=${g.ambiguous})`
        ),
      ].join(' | ');
      findings.push(
        makeFinding({
          module: AEO_MODULE_ID,
          rule: RULE_ID,
          title: `Disclosure and definition answer formats observed (${disclosures.length} disclosure(s), ${definitionGroups.length} group(s))`,
          description:
            `Observed ${disclosures.length} <details>/<summary> disclosure(s) and ${definitionGroups.length} <dl> definition group(s) as additional answer formats. ` +
            `${collapsedDisclosures} disclosure(s) had no \`open\` attribute in static HTML and are NOT represented as initially visible content. ` +
            'These are objective structural counts only; no subjective answer-quality scores, visibility claims, or ranking predictions are assigned.' +
            regionNote,
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'measured',
            evidence: {
              content:
                `disclosures=${disclosures.length}; collapsed=${collapsedDisclosures}; ` +
                `definitionGroups=${definitionGroups.length}; sample=${sample}`,
              sourceUrl: page.finalUrl,
              retrievedAt: c.retrievedAt,
            },
          },
          recommendation: 'No action required; use disclosure and definition markup where it clarifies answers.',
          suffix: 'disclosure-definition-formats',
        })
      );
    }

    if (sectionEvidenceComplete && headingOnly.length > 0) {
      const sample = headingOnly
        .slice(0, 10)
        .map((s) => `H${s.headingLevel}:"${s.headingText.slice(0, 80)}"`)
        .join(' | ');
      findings.push(
        makeFinding({
          module: AEO_MODULE_ID,
          rule: RULE_ID,
          title: `${headingOnly.length} heading-only section(s) observed (informational)`,
          description:
            `${headingOnly.length} section heading(s) had no following paragraph, list, or table before the next heading. ` +
            'This is an informational structural observation (for example, parent headings introducing subheadings), NOT a confirmed content defect.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'measured',
            evidence: {
              content: `headingOnlyCount=${headingOnly.length}; headings=${sample}`,
              sourceUrl: page.finalUrl,
              retrievedAt: c.retrievedAt,
            },
          },
          recommendation: 'No action required unless a heading was intended to introduce body content directly.',
          suffix: 'heading-only-sections',
        })
      );
    }
  }

  return findings;
};
