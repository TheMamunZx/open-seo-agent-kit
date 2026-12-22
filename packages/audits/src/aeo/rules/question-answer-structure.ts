/**
 * AEO rule: question-and-answer heading structure observations.
 *
 * Uses DOM-ordered ContentSignals.sections produced in the existing crawl pass.
 * - Explicit headings ending in '?' are measured directly.
 * - Explicit <summary> questions ending in '?' are measured as a disclosure Q&A
 *   format, with the associated bounded answer snippet used as evidence.
 * - Interrogative-prefix headings without '?' are heuristic (estimated) and
 *   applied only when the page language explicitly supports English.
 * - Definition-list terms are never classified as questions.
 * - Never claims these signals predict featured snippets, AI citations, or rankings.
 */

import type { Finding } from '@open-seo-agent-kit/core';
import type { ContentSectionSummary, DisclosureObservation } from '@open-seo-agent-kit/crawler';
import { isContentSignalComplete } from '../../content-completeness.js';
import { makeFinding } from '../../technical/finding.js';
import type { RuleContext, SiteRule } from '../../technical/rule-context.js';

const AEO_MODULE_ID = 'aeo';
const RULE_ID = 'aeo-question-answer-structure';

const ENGLISH_INTERROGATIVE_PREFIX =
  /^(how|what|why|when|where|who|whom|whose|which|can|could|do|does|did|is|are|was|were|will|would|should|may|might)\b/i;

function isExplicitQuestion(heading: string): boolean {
  return heading.trim().endsWith('?');
}

function isEnglishInterrogativePrefix(heading: string): boolean {
  const trimmed = heading.trim();
  return trimmed !== '' && !trimmed.endsWith('?') && ENGLISH_INTERROGATIVE_PREFIX.test(trimmed);
}

function summarizeSections(sections: readonly ContentSectionSummary[]): string {
  return sections
    .slice(0, 10)
    .map(
      (s) =>
        `H${s.headingLevel}:"${s.headingText.slice(0, 80)}"(content=${s.hasFollowingContent})`
    )
    .join(' | ');
}

/** Bounded evidence sample for explicit question-style <summary> elements. */
function summarizeDisclosures(disclosures: readonly DisclosureObservation[]): string {
  return disclosures
    .slice(0, 10)
    .map((d) => {
      const answer = d.answerSnippet === null ? '' : d.answerSnippet.slice(0, 80);
      return `S:"${(d.summaryText ?? '').slice(0, 80)}" A:"${answer}" open=${d.hasOpenAttribute}`;
    })
    .join(' | ');
}

export const questionAnswerStructureRule: SiteRule = (ctx: RuleContext): Finding[] => {
  const findings: Finding[] = [];

  for (const page of ctx.crawl.pages) {
    if (page.crawlStatus !== 'fetched') {
      findings.push(
        makeFinding({
          module: AEO_MODULE_ID,
          rule: RULE_ID,
          title: 'Question-answer structure not measured (page not fetched)',
          description:
            `This page has crawlStatus="${page.crawlStatus}", so heading-to-content sections were not extracted. ` +
            'No featured-snippet, AI-citation, or answer-ranking predictions are made.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: `Page was not fetched (crawlStatus: ${page.crawlStatus}).`,
          },
          recommendation: 'Ensure the page is crawlable HTML if Q&A structure inspection is required.',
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
          title: 'Question-answer structure not measured (missing content signals)',
          description:
            'No ContentSignals were available for this fetched page, so question-answer heading structure could not be evaluated.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: 'Content signals were not extracted for this fetched page.',
          },
          recommendation: 'Ensure the page is served as HTML if Q&A structure inspection is required.',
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
          title: 'Question-answer structure not measured (missing section order)',
          description:
            'DOM-ordered section summaries (ContentSignals.sections) were not present, so headings cannot be reliably paired with following content.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: 'DOM-ordered ContentSignals.sections were not collected.',
          },
          recommendation: 'Enable section extraction to inspect heading-to-answer associations safely.',
          suffix: 'sections-missing',
        })
      );
    }

    // Section and disclosure evidence are measured independently.
    const sectionEvidenceComplete =
      sectionsAvailable &&
      isContentSignalComplete(c, 'sections') &&
      isContentSignalComplete(c, 'headings');
    const disclosureEvidenceComplete = isContentSignalComplete(c, 'disclosures');
    const disclosures = c.disclosures ?? [];
    const sections = c.sections ?? [];

    if (sectionsAvailable && !sectionEvidenceComplete) {
      findings.push(
        makeFinding({
          module: AEO_MODULE_ID,
          rule: RULE_ID,
          title: 'Question-answer structure not fully measured (extraction incomplete)',
          description:
            'Heading or section extraction limits were reached, so question heading and section-association counts may be incomplete. ' +
            `Partial sections captured: ${sections.length}.`,
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: 'Heading or section extraction limits were reached; section observations may be partial.',
          },
          recommendation: 'Raise extraction limits if complete Q&A heading structure inspection is required.',
          suffix: 'incomplete',
        })
      );
    }

    if (!disclosureEvidenceComplete && (disclosures.length > 0 || c.extractionCompleteness?.disclosures === false)) {
      findings.push(
        makeFinding({
          module: AEO_MODULE_ID,
          rule: RULE_ID,
          title: 'Question-answer structure not fully measured (disclosure extraction incomplete)',
          description:
            'Disclosure extraction limits were reached, so question summaries and answer snippets may be partial. ' +
            'No heading-structure claim is made by this finding.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: 'Disclosure extraction limits were reached; <details>/<summary> observations may be partial.',
          },
          recommendation: 'Raise disclosure extraction limits if complete Q&A disclosure inspection is required.',
          suffix: 'disclosure-incomplete',
        })
      );
    }

    const ambiguousDisclosures = disclosureEvidenceComplete
      ? disclosures.filter((d) => d.ambiguous)
      : [];
    if (ambiguousDisclosures.length > 0) {
      findings.push(
        makeFinding({
          module: AEO_MODULE_ID,
          rule: RULE_ID,
          title: 'Question-answer structure not fully measured (ambiguous disclosure grouping)',
          description:
            `${ambiguousDisclosures.length} <details> element(s) had ambiguous or malformed summary grouping, ` +
            'so their question-style summaries were not counted. No answer-quality or ranking claims are made.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'notMeasured',
            reason: 'Ambiguous or malformed <details>/<summary> grouping was excluded from Q&A counts.',
          },
          recommendation: 'Ensure each <details> has a single unambiguous <summary> child if Q&A inspection is required.',
          suffix: 'ambiguous-disclosure',
        })
      );
    }

    const lang = page.documentSignals?.lang ?? null;
    const supportsEnglishPrefix = lang !== null && lang.toLowerCase().startsWith('en');
    const regionNote =
      c.regionSelectionMethod === 'body-fallback'
        ? ' <body> was used as a fallback and is NOT confirmed semantic main content.'
        : ` Evaluated inside <${c.contentRegion}> (${c.regionSelectionMethod}).`;

    const explicitQuestions = sectionEvidenceComplete
      ? sections.filter((s) => isExplicitQuestion(s.headingText))
      : [];
    const heuristicQuestions = sectionEvidenceComplete && supportsEnglishPrefix
      ? sections.filter((s) => isEnglishInterrogativePrefix(s.headingText))
      : [];
    // Only explicit "?" summaries count; definition terms are never questions.
    const disclosureQuestions = disclosureEvidenceComplete
      ? disclosures.filter(
          (d) => !d.ambiguous && d.summaryText !== null && isExplicitQuestion(d.summaryText)
        )
      : [];

    if (explicitQuestions.length > 0) {
      const withContent = explicitQuestions.filter((s) => s.hasFollowingContent).length;
      const withoutContent = explicitQuestions.length - withContent;
      findings.push(
        makeFinding({
          module: AEO_MODULE_ID,
          rule: RULE_ID,
          title: `${explicitQuestions.length} explicit question heading(s) observed`,
          description:
            `Observed ${explicitQuestions.length} heading(s) ending in "?" (${withContent} with immediately following content, ${withoutContent} without following content before the next heading).` +
            regionNote +
            ' Static HTML only; these observations do not guarantee featured snippets, AI citations, or answer rankings.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'measured',
            evidence: {
              content:
                `explicitQuestions=${explicitQuestions.length}; withFollowingContent=${withContent}; ` +
                `withoutFollowingContent=${withoutContent}; sections=${summarizeSections(explicitQuestions)}`,
              sourceUrl: page.finalUrl,
              retrievedAt: c.retrievedAt,
            },
          },
          recommendation:
            withoutContent > 0
              ? 'Review question headings that have no following content before the next heading.'
              : 'No action required.',
          suffix: 'explicit-questions',
        })
      );
    }

    if (heuristicQuestions.length > 0) {
      const withContent = heuristicQuestions.filter((s) => s.hasFollowingContent).length;
      const withoutContent = heuristicQuestions.length - withContent;
      findings.push(
        makeFinding({
          module: AEO_MODULE_ID,
          rule: RULE_ID,
          title: `${heuristicQuestions.length} possible interrogative heading(s) (heuristic only)`,
          description:
            `Detected ${heuristicQuestions.length} heading(s) starting with an English interrogative word without a trailing "?" ` +
            `(${withContent} with following content, ${withoutContent} without): ${summarizeSections(heuristicQuestions)}. ` +
            'This is a HEURISTIC observation, NOT confirmed question intent.' +
            regionNote,
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'estimated',
            method: 'English interrogative heading-prefix heuristic (no trailing question mark)',
          },
          recommendation:
            'If these headings represent user questions, consider phrasing them clearly with direct following answers.',
          suffix: 'heuristic-questions',
        })
      );
    }

    if (disclosureQuestions.length > 0) {
      const withAnswer = disclosureQuestions.filter((d) => d.answerSnippet !== null).length;
      const collapsed = disclosureQuestions.filter((d) => !d.hasOpenAttribute).length;
      findings.push(
        makeFinding({
          module: AEO_MODULE_ID,
          rule: RULE_ID,
          title: `${disclosureQuestions.length} explicit question summary/summaries observed in <details>`,
          description:
            `Observed ${disclosureQuestions.length} <summary> element(s) ending in "?" ` +
            `(${withAnswer} with a bounded answer snippet, ${collapsed} without an \`open\` attribute in static HTML). ` +
            'The associated bounded answer snippet is used as evidence when present; ' +
            'collapsed disclosures are NOT represented as initially visible content.' +
            regionNote +
            ' Static HTML only; no featured-snippet, AI-citation, or answer-quality claims are made.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'measured',
            evidence: {
              content:
                `disclosureQuestions=${disclosureQuestions.length}; withAnswerSnippet=${withAnswer}; ` +
                `withoutOpenAttribute=${collapsed}; samples=${summarizeDisclosures(disclosureQuestions)}`,
              sourceUrl: page.finalUrl,
              retrievedAt: c.retrievedAt,
            },
          },
          recommendation: 'No action required unless disclosure Q&A formatting should be made more explicit.',
          suffix: 'disclosure-questions',
        })
      );
    }

    if (
      sectionsAvailable &&
      sectionEvidenceComplete &&
      disclosureEvidenceComplete &&
      explicitQuestions.length === 0 &&
      heuristicQuestions.length === 0 &&
      disclosureQuestions.length === 0
    ) {
      const prefixNote = supportsEnglishPrefix
        ? 'Checked both trailing "?" and English interrogative prefixes.'
        : `Checked trailing "?" only (English prefix heuristic skipped for lang="${lang ?? 'unknown'}").`;
      findings.push(
        makeFinding({
          module: AEO_MODULE_ID,
          rule: RULE_ID,
          title: 'No question-oriented headings or question summaries observed',
          description:
            `No question-oriented headings were observed across ${sections.length} inspected section(s). ${prefixNote}` +
            regionNote +
            ' Not every page type requires question headings; this does not predict featured snippets or AI citations.',
          severity: 'info',
          impact: 'low',
          page,
          measurementState: {
            kind: 'measured',
            evidence: {
              content: `sectionsInspected=${sections.length}; explicitQuestions=0; disclosureQuestions=0; englishPrefixChecked=${supportsEnglishPrefix}`,
              sourceUrl: page.finalUrl,
              retrievedAt: c.retrievedAt,
            },
          },
          recommendation: 'No action required unless Q&A headings suit the page topic.',
          suffix: 'none',
        })
      );
    }
  }

  return findings;
};
